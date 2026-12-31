// Validated writes to data/json for local authoring tools (the windtunnel surface editor).
//
// A batch of document writes and deletes is checked as a whole before anything touches the disk:
//   - every path is a .json file inside data/json (index.json excluded), given relative to the repository root
//   - every written document is a content envelope whose data.id equals the file basename
//   - every written document validates against its _meta.$schema (same AJV setup as the content audit)
// Documents are written with the content formatter (tools/content/jsonFormat.js), so untouched parts keep their
// layout and an existing file keeps its line endings. The editor server re-indexes data/json on its own when files change.

import fs from 'node:fs';
import path from 'node:path';
import { SchemaRegistry, SCHEMA_GROUPS, META_URN } from './schemaRegistry.js';
import { DEFAULTS, isEnvelope, formatAjvError } from './audit.js';
import { formatJson } from './jsonFormat.js';
import { exportChunksForHeightFile } from './terrainChunks.js';

const REPO_ROOT = path.resolve(DEFAULTS.contentRoot, '../..');

function loadRegistry() {
	const registry = new SchemaRegistry(DEFAULTS.schemaRoot);
	const urns = registry.listFiles().map((file) => registry.index(file).urn);
	for (const urn of urns) registry.classify(urn, new Set());
	for (const group of SCHEMA_GROUPS) {
		const members = urns.filter((urn) => registry.schemas.get(urn)?.group === group);
		for (const urn of members) registry.add(urn);
		for (const urn of members) registry.validate(urn);
	}
	return registry;
}

/** Absolute path for a repository-relative content path, or throws. */
function contentPath(relPath) {
	if (typeof relPath !== 'string' || !relPath.endsWith('.json')) throw new Error(`not a .json path: ${relPath}`);
	const abs = path.resolve(REPO_ROOT, relPath);
	const rel = path.relative(DEFAULTS.contentRoot, abs);
	if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`outside data/json: ${relPath}`);
	if (DEFAULTS.exclude.includes(path.basename(abs))) throw new Error(`generated file, not content: ${relPath}`);
	return abs;
}

/**
 * @param {{writes?: Array<{path: string, doc: object}>, deletes?: string[]}} batch
 * @returns {{written: string[], deleted: string[]}}
 */
export function writeContent(batch) {
	const writes = Array.isArray(batch?.writes) ? batch.writes : [];
	const deletes = Array.isArray(batch?.deletes) ? batch.deletes : [];
	if (!writes.length && !deletes.length) throw new Error('nothing to write');

	const registry = loadRegistry();
	const problems = [];
	const planned = writes.map(({ path: relPath, doc }) => {
		const abs = contentPath(relPath);
		if (!isEnvelope(doc)) {
			problems.push(`${relPath}: not a content envelope ({_meta, data})`);
			return null;
		}
		const id = path.basename(abs).split('.')[0];
		if (doc.data.id !== id) problems.push(`${relPath}: data.id "${doc.data.id}" does not match the file name "${id}"`);
		const meta = registry.validateDoc(META_URN, doc._meta);
		if (!meta.ok) problems.push(...meta.errors.map((e) => `${relPath}: _meta ${formatAjvError(e)}`));
		const urn = doc._meta.$schema;
		if (!registry.has(urn)) problems.push(`${relPath}: unknown schema ${urn}`);
		else {
			const result = registry.validateDoc(urn, doc);
			if (!result.ok) problems.push(...result.errors.map((e) => `${relPath}: ${formatAjvError(e)}`));
		}
		return { abs, relPath, doc };
	});
	const removals = deletes.map((relPath) => {
		const abs = contentPath(relPath);
		if (!fs.existsSync(abs)) problems.push(`${relPath}: does not exist`);
		return { abs, relPath };
	});
	if (problems.length) {
		const error = new Error(`content rejected:\n${problems.join('\n')}`);
		error.problems = problems;
		throw error;
	}

	for (const w of planned) {
		fs.mkdirSync(path.dirname(w.abs), { recursive: true });
		// Keep the line endings of an existing file (some documents are CRLF).
		let text = formatJson(w.doc);
		const crlf = fs.existsSync(w.abs) && fs.readFileSync(w.abs, 'utf8').includes('\r\n');
		if (crlf) text = text.replace(/\n/g, '\r\n');
		fs.writeFileSync(w.abs, text);
	}
	for (const d of removals) fs.unlinkSync(d.abs);
	return { written: planned.map((w) => w.relPath), deleted: removals.map((d) => d.relPath) };
}

// Runtime assets, and their editor-side sources (resources/assets mirrors data/assets: the terrain tool's base layers).
const ASSET_ROOTS = [path.join(REPO_ROOT, 'data', 'assets'), path.join(REPO_ROOT, 'resources', 'assets')];
const ASSET_TYPES = {
	'.r32': (buf) => (buf.length % 4 === 0 ? null : 'not a whole number of Float32 samples'),
	'.png': (buf) => (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47 ? null : 'not a PNG'),
};

/**
 * Write a binary asset (raw height grids, images) under data/assets or resources/assets.
 * @param {{path: string, base64: string}} body  repository-relative path and the file content, base64-encoded
 * @returns {{written: string, bytes: number}}
 */
export function writeAsset(body) {
	const relPath = body?.path;
	if (typeof relPath !== 'string') throw new Error('path missing');
	const abs = path.resolve(REPO_ROOT, relPath);
	const inside = ASSET_ROOTS.some((root) => { const rel = path.relative(root, abs); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); });
	if (!inside) throw new Error(`outside data/assets and resources/assets: ${relPath}`);
	const check = ASSET_TYPES[path.extname(abs).toLowerCase()];
	if (!check) throw new Error(`unsupported asset type: ${relPath} (${Object.keys(ASSET_TYPES).join(', ')})`);
	if (typeof body.base64 !== 'string' || !body.base64.length) throw new Error('content missing');
	const buf = Buffer.from(body.base64, 'base64');
	const problem = check(buf);
	if (problem) {
		const error = new Error(`asset rejected: ${relPath}: ${problem}`);
		error.problems = [`${relPath}: ${problem}`];
		throw error;
	}
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, buf);
	// A runtime height grid: regenerate the chunk files the game loads (only the chunks that changed are written).
	const inData = !path.relative(ASSET_ROOTS[0], abs).startsWith('..');
	const chunks = path.extname(abs).toLowerCase() === '.r32' && inData ? exportChunksForHeightFile(abs) : undefined;
	return { written: relPath, bytes: buf.length, chunks };
}
