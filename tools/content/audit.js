// The content audit loop: index every JSON document, bind each to a schema, validate it,
// then run the cross-file checks (unique keys, reference resolution) over the whole set.
//
// A document's key is its file basename without `.json` — the client resolves JSON assets by that
// name through data/json/index.json, so keys must be unique across the whole content tree.
//
// A document is bound to a schema by, in order:
//   1. its own envelope:  { "_meta": { "$schema": "urn:skrot:..." }, ... }
//   2. the first matching entry in schemas/bindings.json
// Unbound documents are not errors; they are reported as coverage so schemas can be adopted gradually.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SchemaRegistry } from './schemaRegistry.js';
import { matchesGlob } from './glob.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const DEFAULTS = {
	contentRoot: path.join(REPO_ROOT, 'data', 'json'),
	schemaRoot: path.join(REPO_ROOT, 'schemas'),
	bindingsFile: path.join(REPO_ROOT, 'schemas', 'bindings.json'),
};

const toPosix = (p) => p.replace(/\\/g, '/');

function listJsonFiles(dir) {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) out.push(...listJsonFiles(full));
		else if (ent.name.toLowerCase().endsWith('.json')) out.push(full);
	}
	return out.sort();
}

function readBindings(file) {
	if (!fs.existsSync(file)) return { exclude: [], bindings: [] };
	const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
	return { exclude: raw.exclude || [], bindings: raw.bindings || [] };
}

export function formatAjvError(err) {
	const at = err.instancePath || '/';
	const p = err.params || {};
	let detail = err.message;
	if (err.keyword === 'additionalProperties') detail = `unexpected property "${p.additionalProperty}"`;
	else if (err.keyword === 'enum') detail = `${err.message}: ${p.allowedValues.map((v) => JSON.stringify(v)).join(', ')}`;
	else if (err.keyword === 'required') detail = `missing required property "${p.missingProperty}"`;
	return `${at}: ${detail}`;
}

/**
 * Run the audit. All paths in the report are relative to contentRoot with forward slashes.
 * @param {object} [opts]
 * @param {string} [opts.contentRoot]
 * @param {string} [opts.schemaRoot]
 * @param {string} [opts.bindingsFile]
 */
export function runAudit(opts = {}) {
	const { contentRoot, schemaRoot, bindingsFile } = { ...DEFAULTS, ...opts };
	const issues = [];
	// Schema-side files are reported relative to the folder holding the schema root (e.g. schemas/vehicles/X.schema.json).
	const relToSchemaParent = (f) => toPosix(path.relative(path.dirname(schemaRoot), f));
	const issue = (severity, code, file, message, extra = {}) => issues.push({ severity, code, file, message, ...extra });

	// 1. Schemas
	const registry = new SchemaRegistry(schemaRoot).load();
	for (const si of registry.issues) {
		issue('error', si.code, relToSchemaParent(si.file), si.message, { scope: 'schema' });
	}

	// 2. Index documents and bind them to schemas
	const { exclude, bindings } = readBindings(bindingsFile);
	const bindingHits = new Map(bindings.map((b) => [b, 0]));
	const docs = [];
	for (const abs of listJsonFiles(contentRoot)) {
		const file = toPosix(path.relative(contentRoot, abs));
		if (exclude.some((g) => matchesGlob(file, g))) continue;
		const entry = { file, key: path.basename(file).replace(/\.json$/i, ''), schema: null, bindingSource: null, status: 'unbound', doc: undefined };
		docs.push(entry);

		try {
			entry.doc = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^﻿/, ''));
		} catch (e) {
			entry.status = 'invalid';
			issue('error', 'JSON_PARSE', file, `invalid JSON: ${e.message}`);
			continue;
		}

		const binding = bindings.find((b) => matchesGlob(file, b.files));
		if (binding) bindingHits.set(binding, bindingHits.get(binding) + 1);
		const envelopeSchema = entry.doc?._meta?.$schema;
		if (typeof envelopeSchema === 'string') {
			entry.schema = envelopeSchema;
			entry.bindingSource = '_meta';
			if (binding && binding.schema !== envelopeSchema) {
				issue('warning', 'BINDING_CONFLICT', file, `_meta.$schema "${envelopeSchema}" overrides binding "${binding.schema}" (${binding.files})`);
			}
		} else if (binding) {
			entry.schema = binding.schema;
			entry.bindingSource = 'bindings';
		}
	}

	for (const [b, hits] of bindingHits) {
		if (hits === 0) issue('warning', 'BINDING_UNUSED', relToSchemaParent(bindingsFile), `binding "${b.files}" -> ${b.schema} matches no files`);
	}

	// 3. Validate each bound document, collecting the references it declares
	const refs = [];
	for (const entry of docs) {
		if (!entry.schema || entry.status === 'invalid') continue;
		if (!registry.has(entry.schema)) {
			entry.status = 'invalid';
			issue('error', 'SCHEMA_UNKNOWN', entry.file, `bound to unknown or broken schema "${entry.schema}"`);
			continue;
		}
		const result = registry.validate(entry.schema, entry.doc);
		entry.status = result.ok ? 'valid' : 'invalid';
		for (const err of result.errors) {
			issue('error', 'VALIDATION', entry.file, formatAjvError(err), { path: err.instancePath || '/' });
		}
		for (const r of result.refs) refs.push({ ...r, file: entry.file });
	}

	// 4. Cross-file checks
	const byKey = new Map();
	for (const entry of docs) {
		if (!byKey.has(entry.key)) byKey.set(entry.key, []);
		byKey.get(entry.key).push(entry);
	}
	for (const [key, entries] of byKey) {
		if (entries.length < 2) continue;
		for (const e of entries) {
			const others = entries.filter((o) => o !== e).map((o) => o.file);
			issue('error', 'DUPLICATE_KEY', e.file, `key "${key}" is also used by ${others.join(', ')} — the client index can only resolve one of them`);
		}
	}
	for (const r of refs) {
		const targets = byKey.get(r.value) || [];
		if (targets.length === 0) {
			issue('error', 'REF_UNRESOLVED', r.file, `${r.instancePath}: "${r.value}" does not name any document${r.target === true ? '' : ` (expected ${r.target})`}`, { path: r.instancePath });
		} else if (r.target !== true && !targets.some((t) => t.schema === r.target)) {
			const actual = targets.map((t) => t.schema || 'unbound').join(', ');
			issue('error', 'REF_WRONG_TYPE', r.file, `${r.instancePath}: "${r.value}" is ${actual}, expected ${r.target}`, { path: r.instancePath });
		}
	}

	// 5. Report
	const count = (pred) => docs.filter(pred).length;
	const summary = {
		schemas: registry.schemas.size,
		files: docs.length,
		unparseable: issues.filter((i) => i.code === 'JSON_PARSE').length,
		bound: count((d) => d.schema),
		unbound: count((d) => !d.schema && d.doc !== undefined),
		valid: count((d) => d.schema && d.status === 'valid'),
		invalid: count((d) => d.schema && d.status === 'invalid'),
		refsChecked: refs.length,
		errors: issues.filter((i) => i.severity === 'error').length,
		warnings: issues.filter((i) => i.severity === 'warning').length,
	};
	return {
		ok: summary.errors === 0,
		summary,
		issues,
		files: docs.map(({ doc, ...rest }) => rest),
	};
}
