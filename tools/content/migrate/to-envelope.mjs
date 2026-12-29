#!/usr/bin/env node
// One-off migration: wrap every content file in data/json in the Mimir-style envelope
//
//   { "_meta": { "$schema", "lineage": { "author", "createdAt" }, "status" },
//     "data":  { "id": "<file basename>", ...object fields } }       object files
//     "data":  { "id": "<file basename>", "items": [ ... ] }          array files (transitional, see README)
//
// data.id is the file basename, which is the name the client already resolves files by, so every
// existing reference by file name is now a reference by data.id.
//
// The schema comes from the old data/schemas/bindings.json, or urn:skrot:shared:Untyped when no binding
// matched. lineage is the author and date of the commit that added the file.
//
// The original text is re-indented into the envelope instead of re-serialized, so hand formatting
// (one point per line, aligned columns, ...) survives. Every result is parsed back and compared with
// the expected structure; a mismatch falls back to plain JSON.stringify for that file.
//
//   node tools/content/migrate/to-envelope.mjs            dry run: report what would change
//   node tools/content/migrate/to-envelope.mjs --apply    write the files

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { matchesGlob } from '../glob.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CONTENT_ROOT = path.join(REPO_ROOT, 'data', 'json');
const BINDINGS_FILE = path.join(REPO_ROOT, 'data', 'schemas', 'bindings.json');
const UNTYPED = 'urn:skrot:shared:Untyped';
const EXCLUDE = ['index.json'];
const apply = process.argv.includes('--apply');

const toPosix = (p) => p.replace(/\\/g, '/');
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

function listJsonFiles(dir) {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) out.push(...listJsonFiles(full));
		else if (ent.name.toLowerCase().endsWith('.json')) out.push(full);
	}
	return out.sort();
}

/** repo-relative path -> { author, createdAt } of the commit that added it (one git call for all files). */
function creationInfo() {
	const info = new Map();
	let current = null;
	for (const line of git('log', '--diff-filter=A', '--format=@@%an|%aI', '--name-only', '--', 'data/json').split('\n')) {
		if (line.startsWith('@@')) {
			const [author, createdAt] = line.slice(2).split('|');
			current = { author, createdAt: new Date(createdAt).toISOString() };
		} else if (line.trim() && current) {
			info.set(line.trim(), current); // log is newest first, so the oldest add wins
		}
	}
	return info;
}

function fallbackInfo(repoRel) {
	// Files added under another name (renamed later): follow the history to the first commit.
	const out = git('log', '--follow', '--format=%an|%aI', '--', repoRel).trim().split('\n').filter(Boolean);
	if (out.length) {
		const [author, createdAt] = out.at(-1).split('|');
		return { author, createdAt: new Date(createdAt).toISOString() };
	}
	return { author: git('config', 'user.name').trim() || 'unknown', createdAt: new Date().toISOString() };
}

const indent = (text, pad) => text.split('\n').map((l, i) => (i === 0 || l === '' ? l : pad + l)).join('\n');

/** Build the envelope text, keeping the original formatting of the payload. */
function wrapText(original, parsed, meta, id) {
	const metaText = JSON.stringify(meta, null, 2);
	const body = original.replace(/^﻿/, '').replace(/\r\n/g, '\n').trim();
	let dataText;
	if (Array.isArray(parsed)) {
		dataText = `{\n  "id": ${JSON.stringify(id)},\n  "items": ${indent(body, '  ')}\n}`;
	} else {
		const inner = body.slice(1, -1).replace(/^\s*\n/, '').replace(/\s+$/, '');
		dataText = inner.trim()
			? `{\n  "id": ${JSON.stringify(id)},\n${inner.split('\n').map((l) => (/^\s/.test(l) || l === '' ? l : '  ' + l)).join('\n')}\n}`
			: `{\n  "id": ${JSON.stringify(id)}\n}`;
	}
	return `{\n  "_meta": ${indent(metaText, '  ')},\n  "data": ${indent(dataText, '  ')}\n}\n`;
}

function expected(parsed, meta, id) {
	return { _meta: meta, data: Array.isArray(parsed) ? { id, items: parsed } : { id, ...parsed } };
}

const bindings = fs.existsSync(BINDINGS_FILE) ? JSON.parse(fs.readFileSync(BINDINGS_FILE, 'utf8')).bindings || [] : [];
const created = creationInfo();
const stats = { files: 0, wrapped: 0, already: 0, typed: 0, untyped: 0, reformatted: [], failed: [] };

for (const abs of listJsonFiles(CONTENT_ROOT)) {
	const rel = toPosix(path.relative(CONTENT_ROOT, abs));
	if (EXCLUDE.some((g) => matchesGlob(rel, g))) continue;
	stats.files++;
	const repoRel = toPosix(path.relative(REPO_ROOT, abs));
	const original = fs.readFileSync(abs, 'utf8');
	let parsed;
	try {
		parsed = JSON.parse(original.replace(/^﻿/, ''));
	} catch (e) {
		stats.failed.push(`${rel}: ${e.message}`);
		continue;
	}
	if (parsed && !Array.isArray(parsed) && parsed._meta && parsed.data) {
		stats.already++;
		continue;
	}
	if (!Array.isArray(parsed) && 'id' in parsed) {
		stats.failed.push(`${rel}: object already has a top-level "id"`);
		continue;
	}

	const id = path.posix.basename(rel).replace(/\.json$/i, '');
	const schema = bindings.find((b) => matchesGlob(rel, b.files))?.schema || UNTYPED;
	const lineage = created.get(repoRel) || fallbackInfo(repoRel);
	const meta = { $schema: schema, lineage, status: 'DRAFT' };

	let text = wrapText(original, parsed, meta, id);
	let ok = false;
	try {
		ok = isDeepStrictEqual(JSON.parse(text), expected(parsed, meta, id));
	} catch {}
	if (!ok) {
		text = JSON.stringify(expected(parsed, meta, id), null, 2) + '\n';
		stats.reformatted.push(rel);
	}
	if (original.includes('\r\n')) text = text.replace(/\n/g, '\r\n');

	stats.wrapped++;
	if (schema === UNTYPED) stats.untyped++;
	else stats.typed++;
	if (apply) fs.writeFileSync(abs, text);
}

console.log(`${apply ? 'Migrated' : 'Would migrate'} ${stats.wrapped} of ${stats.files} files (${stats.typed} typed, ${stats.untyped} untyped); ${stats.already} already enveloped.`);
if (stats.reformatted.length) console.log(`Re-serialized (formatting not preserved): ${stats.reformatted.length}\n  ${stats.reformatted.join('\n  ')}`);
if (stats.failed.length) {
	console.log(`Skipped: ${stats.failed.length}\n  ${stats.failed.join('\n  ')}`);
	process.exitCode = 1;
}
if (!apply) console.log('Dry run. Re-run with --apply to write the files.');
