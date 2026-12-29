#!/usr/bin/env node
// One-off migration: split list entries into atomic documents.
//
// A list whose elements are all objects with a string "id" is split: every entry becomes its own document
// and the list holds the entry ids. Entries are split recursively, so lists inside entries are split too.
//
//   entry data.id   <parent data.id>__<list name>_<entry id>      (list name omitted for a document's own "items")
//                   lower-cased, every run of other characters as "_"; a clash inside one parent gets _2, _3, ...
//   entry file      <parent dir>/<parent data.id>/<entry data.id>.json
//   entry data      { "id": <entry data.id>, ...the entry, with its "id" renamed to "entry_id" in place }
//   entry _meta     the parent's lineage, status DRAFT, $schema urn:skrot:shared:Untyped (schemas come later)
//
// Before anything is written, every document is reassembled with the client's assemblePayload() and compared
// with what the client loads today; any difference aborts the run.
//
//   node tools/content/migrate/split-entries.mjs            dry run
//   node tools/content/migrate/split-entries.mjs --apply    write the files

import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { assemblePayload, isContentEnvelope, ENTRY_SEPARATOR } from '../../../client/js/data_pipeline/ContentEnvelope.js';
import { formatJson } from '../jsonFormat.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CONTENT_ROOT = path.join(REPO_ROOT, 'data', 'json');
const UNTYPED = 'urn:skrot:shared:Untyped';
const apply = process.argv.includes('--apply');

function listJsonFiles(dir) {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) out.push(...listJsonFiles(full));
		else if (ent.name.toLowerCase().endsWith('.json')) out.push(full);
	}
	return out.sort();
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'entry';

const isSplittable = (arr) => Array.isArray(arr) && arr.length > 0
	&& arr.every((e) => e && typeof e === 'object' && !Array.isArray(e) && typeof e.id === 'string' && e.id !== '');

/**
 * Split one document. Returns the rewritten document and the entry documents (recursively), each with the
 * absolute path to write it to.
 */
function splitDocument(envelope, absPath) {
	const docId = envelope.data.id;
	const entryDir = path.join(path.dirname(absPath), docId);
	const used = new Set();
	const entries = [];

	const nameFor = (listName, entryId) => {
		const base = `${docId}${ENTRY_SEPARATOR}${listName ? `${slug(listName)}_` : ''}${slug(entryId)}`;
		let id = base;
		for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
		used.add(id);
		return id;
	};

	const visit = (node, key, pointer) => {
		if (isSplittable(node)) {
			const listName = pointer === '/items' ? '' : key;
			return node.map((entry) => {
				const id = nameFor(listName, entry.id);
				const data = { id };
				for (const [k, v] of Object.entries(entry)) data[k === 'id' ? 'entry_id' : k] = v;
				const child = { _meta: { $schema: UNTYPED, lineage: envelope._meta.lineage, status: 'DRAFT' }, data };
				const split = splitDocument(child, path.join(entryDir, `${id}.json`));
				entries.push({ path: path.join(entryDir, `${id}.json`), doc: split.doc }, ...split.entries);
				return id;
			});
		}
		if (Array.isArray(node)) return node.map((v, i) => visit(v, key, `${pointer}/${i}`));
		if (node && typeof node === 'object') {
			const out = {};
			for (const [k, v] of Object.entries(node)) out[k] = k === 'id' && pointer === '' ? v : visit(v, k, `${pointer}/${k}`);
			return out;
		}
		return node;
	};

	const data = visit(envelope.data, '', '');
	return { doc: { _meta: envelope._meta, data }, entries };
}

const stats = { documents: 0, split: 0, entries: 0, maxPath: 0, longest: '' };
const writes = [];
for (const abs of listJsonFiles(CONTENT_ROOT)) {
	const rel = path.relative(CONTENT_ROOT, abs).split(path.sep).join('/');
	if (rel === 'index.json') continue;
	const doc = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^﻿/, ''));
	if (!isContentEnvelope(doc)) throw new Error(`${rel}: not a document`);
	if (doc.data.id.includes(ENTRY_SEPARATOR)) continue; // already an entry document
	stats.documents++;

	const { doc: rewritten, entries } = splitDocument(doc, abs);
	if (entries.length === 0) continue;

	// The client must get exactly the same payload back.
	const byId = new Map(entries.map((e) => [e.doc.data.id, e.doc]));
	const before = assemblePayload(doc);
	const after = assemblePayload(rewritten, (id) => byId.get(id));
	if (!isDeepStrictEqual(before, after)) throw new Error(`${rel}: reassembled payload differs from the original`);

	stats.split++;
	stats.entries += entries.length;
	writes.push({ path: abs, doc: rewritten }, ...entries);
	for (const e of entries) {
		if (e.path.length > stats.maxPath) {
			stats.maxPath = e.path.length;
			stats.longest = e.path;
		}
	}
}

console.log(`${apply ? 'Split' : 'Would split'} ${stats.split} of ${stats.documents} documents into ${stats.entries} entry documents.`);
console.log(`All ${stats.split} reassemble to their original payload.`);
console.log(`Longest path (${stats.maxPath} chars): ${stats.longest}`);
if (apply) {
	for (const w of writes) {
		fs.mkdirSync(path.dirname(w.path), { recursive: true });
		fs.writeFileSync(w.path, formatJson(w.doc));
	}
	console.log(`Wrote ${writes.length} files.`);
} else {
	console.log('Dry run. Re-run with --apply to write the files.');
}
