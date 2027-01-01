#!/usr/bin/env node
// Generate document schemas for content and point every document's _meta.$schema at its schema.
//
// 1. Top-level documents get a type from TYPES (folder globs, refined by shape where a folder holds two kinds).
//    Config files (top-level arrays of { "ROOT": {...} } read by the config pipeline) get urn:skrot:config:files:<Folder>.
// 2. Entry documents get the type of their list: derived from the parent's type and the list's place in it
//    (vehicles:Points items -> vehicles:Point, vehicles:Vehicle points -> vehicles:VehiclePoint,
//    config GAME.ITEMS -> config:game:Item, an entry's own list "data" -> <Entry>Data).
// 3. Each schema is inferred from all documents of its type: field types, required = present in every document,
//    closed objects, Vec3 for [x, y, z] number triples, and "$refSchema" for string fields whose every value is
//    the data.id of another document (that document's schema, or true when the targets have different schemas).
//
// Hand-written schemas in KEEP are left alone (their documents are still assigned). Existing generated or
// hand-written schemas keep their title and description.
//
//   node tools/content/migrate/generate-schemas.mjs            dry run: types, counts, files to write
//   node tools/content/migrate/generate-schemas.mjs --apply    write schemas and update _meta.$schema

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesGlob } from '../glob.js';
import { formatJson } from '../jsonFormat.js';
import { isEntryRef, ENTRY_SEPARATOR } from '../../../client/js/data_pipeline/ContentEnvelope.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CONTENT_ROOT = path.join(REPO_ROOT, 'data', 'json');
const SCHEMA_ROOT = path.join(REPO_ROOT, 'data', 'schemas');
const apply = process.argv.includes('--apply');
const P = 'urn:skrot:';

const KEEP = new Set([`${P}vehicles:Dynamic`, `${P}shared:Meta`, `${P}shared:DataId`, `${P}shared:Untyped`, `${P}shared:Vec3`]);

// Top-level document types. First match wins; `shape(data)` picks between kinds sharing a folder.
const TYPES = [
	['assets/controllable/vehicles/*/vehicle_*.json', 'vehicles:Vehicle'],
	['assets/controllable/vehicles/*/points/*.json', 'vehicles:Points'],
	['assets/controllable/vehicles/*/dynamics/*.json', 'vehicles:Dynamic'],
	['assets/controllable/vehicles/*/controls/*.json', 'vehicles:Controls'],
	['assets/controllable/vehicles/*/surfaces/*.json', 'vehicles:Surface'],
	['assets/controllable/vehicles/*/propulsion/*.json', 'vehicles:Propulsion'],
	['assets/controllable/vehicles/*/ui/*.json', 'vehicles:Ui'],
	['assets/controllable/vehicles/*/modules/*.json', 'config:files:VehicleModules'],
	['assets/effects/geometries/*.json', 'effects:ParticleGeometry'],
	['assets/effects/particles/*.json', 'effects:ParticleEffect'],
	['assets/effects/spawners/*.json', 'effects:ParticleSpawner'],
	['assets/game/pieces/*.json', 'game:Piece'],
	['assets/game/scenarios/*.json', 'game:Scenario'],
	['assets/story/concepts/*.json', 'story:Concept'],
	['assets/story/details/*.json', 'story:Details'],
	['assets/story/narratives/*.json', 'story:Narrative'],
	['assets/game/weapons/*.json', 'game:Weapon'],
	['assets/materials/**/*.json', 'materials:Material'],
	['assets/models/batches/*.json', 'models:ModelBatch'],
	['assets/models/*.json', 'models:Model'],
	['assets/physical/*.json', (d) => ('shapes' in d ? 'physics:PhysicalBody' : 'physics:PhysicalShape')],
	['assets/textures/*.json', 'textures:Texture'],
	['assets/world/buildings/batched/*.json', 'world:BatchedBuilding'],
	['assets/world/buildings/shapes/*.json', 'world:BuildingShape'],
	['assets/world/buildings/*.json', 'world:Building'],
	['assets/world/buildings/structures/**/*.json', (d) => ('structures' in d ? 'world:StructureGroup' : 'world:Structure')],
	['assets/world/environment/*.json', 'world:Environments'],
	['assets/world/forest/trees/*.json', 'world:Tree'],
	['assets/world/forest/*.json', 'world:Forest'],
	['assets/world/sites/*.json', 'world:Site'],
	['assets/world/vegetation/plants/*.json', 'world:Plant'],
	['assets/world/vegetation/*.json', 'world:Vegetation'],
	['grids/*.json', 'world:Grid'],
];

// Names that the derivation would get wrong or make awkward.
const ENTRY_NAME_OVERRIDES = {
	'vehicles:Ui': 'vehicles:UiElement',
};
const TITLES = {}; // urn -> title, filled from existing schema files

const pascal = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
function singular(word) {
	const w = String(word);
	if (/ies$/i.test(w)) return w.slice(0, -3) + (w === w.toUpperCase() ? 'Y' : 'y');
	if (/(ss|us|is)$/i.test(w)) return w;
	if (/(ch|sh|x)es$/i.test(w)) return w.slice(0, -2);
	if (/s$/i.test(w)) return w.slice(0, -1);
	return w;
}
const GENERIC = new Set(['data', 'list', 'items', 'entries']);

// --- Load every document ---------------------------------------------------------------------------

function listJsonFiles(dir) {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) out.push(...listJsonFiles(full));
		else if (ent.name.toLowerCase().endsWith('.json')) out.push(full);
	}
	return out.sort();
}

const docs = new Map(); // id -> { abs, rel, doc, urn }
for (const abs of listJsonFiles(CONTENT_ROOT)) {
	const rel = path.relative(CONTENT_ROOT, abs).split(path.sep).join('/');
	if (rel === 'index.json') continue;
	const doc = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^﻿/, ''));
	docs.set(doc.data.id, { abs, rel, doc, urn: null });
}

const isConfigFile = (data) => Array.isArray(data.items) && Object.keys(data).length === 2 && data.items.length > 0
	&& data.items.every((x) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every((k) => /^[A-Z_0-9]+$/.test(k)));

// --- 1. Top-level types ------------------------------------------------------------------------------

for (const d of docs.values()) {
	if (d.doc.data.id.includes(ENTRY_SEPARATOR)) continue;
	const rule = TYPES.find(([glob]) => matchesGlob(d.rel, glob));
	if (rule) d.urn = P + (typeof rule[1] === 'function' ? rule[1](d.doc.data) : rule[1]);
	else if (isConfigFile(d.doc.data)) d.urn = `${P}config:files:${pascal(path.posix.dirname(d.rel))}`;
	else throw new Error(`No type for ${d.rel}`);
}

// --- 2. Entry types ---------------------------------------------------------------------------------

function entryUrn(parentUrn, pattern) {
	const segs = pattern.split('/').filter((s) => s && s !== '[]');
	const parent = parentUrn.slice(P.length);
	const parentParts = parent.split(':');
	const parentName = parentParts.at(-1);
	const named = (list) => {
		const last = list.at(-1);
		if (GENERIC.has(last.toLowerCase()) && list.length > 1) return pascal(singular(list.at(-2))) + pascal(last);
		return pascal(singular(last));
	};
	let urn;
	if (parent.startsWith('config:files:') && segs[0] === 'items' && segs.length >= 3) {
		urn = `config:${segs[1].toLowerCase()}:${named(segs.slice(2))}`;
	} else if (pattern === '/items') {
		urn = ENTRY_NAME_OVERRIDES[parent] || [...parentParts.slice(0, -1), pascal(singular(parentName))].join(':');
	} else {
		urn = [...parentParts.slice(0, -1), parentName + named(segs)].join(':');
	}
	return P + urn;
}

const queue = [...docs.values()].filter((d) => d.urn);
const contexts = new Map(); // entry urn -> set of "parentUrn pattern"
while (queue.length) {
	const d = queue.shift();
	const docId = d.doc.data.id;
	const walk = (node, pointer) => {
		if (Array.isArray(node)) {
			node.forEach((v, i) => {
				if (isEntryRef(v, docId)) {
					const pattern = pointer.replace(/\/\d+/g, '/[]');
					const urn = entryUrn(d.urn, pattern);
					const child = docs.get(v);
					if (!child) throw new Error(`${d.rel}: missing entry ${v}`);
					if (child.urn && child.urn !== urn) throw new Error(`${v}: typed twice (${child.urn}, ${urn})`);
					child.urn = urn;
					if (!contexts.has(urn)) contexts.set(urn, new Set());
					contexts.get(urn).add(`${d.urn.slice(P.length)} ${pattern}`);
					queue.push(child);
				} else walk(v, `${pointer}/${i}`);
			});
		} else if (node && typeof node === 'object') {
			for (const [k, v] of Object.entries(node)) if (!(pointer === '' && k === 'id')) walk(v, `${pointer}/${k}`);
		}
	};
	walk(d.doc.data, '');
}
const untyped = [...docs.values()].filter((d) => !d.urn);
if (untyped.length) throw new Error(`Untyped documents: ${untyped.slice(0, 5).map((d) => d.rel).join(', ')}`);

// --- 3. Inference ------------------------------------------------------------------------------------

const urnById = new Map([...docs].map(([id, d]) => [id, d.urn]));
const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const MAP_KEYS = 60;

function inferStrings(values) {
	const schema = { type: 'string' };
	const targets = values.map((v) => urnById.get(v));
	if (values.length && targets.every(Boolean)) {
		const urns = new Set(targets);
		schema.$refSchema = urns.size === 1 ? [...urns][0] : true;
	}
	return schema;
}

function inferObjects(objects) {
	const keys = [];
	for (const o of objects) for (const k of Object.keys(o)) if (!keys.includes(k)) keys.push(k);
	if (keys.length > MAP_KEYS) {
		return { type: 'object', additionalProperties: infer(objects.flatMap((o) => Object.values(o))) };
	}
	const properties = {};
	for (const k of keys) properties[k] = infer(objects.filter((o) => k in o).map((o) => o[k]));
	const required = keys.filter((k) => objects.every((o) => k in o));
	const schema = { type: 'object', properties };
	if (required.length) schema.required = required;
	schema.additionalProperties = false;
	return schema;
}

function inferArrays(arrays) {
	if (arrays.length && arrays.every((a) => a.length === 3 && a.every((x) => typeof x === 'number'))) {
		return { $ref: `${P}shared:Vec3` };
	}
	const elements = arrays.flat(1);
	const schema = { type: 'array' };
	if (elements.length) schema.items = infer(elements);
	return schema;
}

function infer(values) {
	const groups = new Map();
	for (const v of values) {
		let k = kindOf(v);
		if (k === 'number') k = 'number';
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push(v);
	}
	if (groups.has('integer') && groups.has('number')) {
		groups.get('number').push(...groups.get('integer'));
		groups.delete('integer');
	}
	const schemas = [...groups].map(([k, vs]) => {
		if (k === 'string') return inferStrings(vs);
		if (k === 'object') return inferObjects(vs);
		if (k === 'array') return inferArrays(vs);
		return { type: k };
	});
	if (schemas.length === 0) return {};
	if (schemas.length === 1) return schemas[0];
	if (schemas.every((s) => Object.keys(s).length === 1 && typeof s.type === 'string')) return { type: schemas.map((s) => s.type) };
	return { anyOf: schemas };
}

function documentSchema(urn, members) {
	const datas = members.map((d) => d.doc.data);
	const isEntry = members.every((d) => d.doc.data.id.includes(ENTRY_SEPARATOR));
	const dataSchema = inferObjects(datas);
	dataSchema.properties.id = { $ref: `${P}shared:DataId` };
	if (isEntry) dataSchema.properties.entry_id = { description: "The entry's id in its list (its \"id\" before it became a document).", type: 'string' };
	const folders = [...new Set(members.map((d) => path.posix.dirname(d.rel)))];
	const from = folders.length > 3 ? `${folders.slice(0, 3).join(', ')} and ${folders.length - 3} more folders` : folders.join(', ');
	const name = urn.split(':').at(-1);
	const existing = TITLES[urn] || {};
	const ctx = contexts.get(urn);
	return {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		title: existing.title || name.replace(/([a-z0-9])([A-Z])/g, '$1 $2'),
		description: existing.description || (isEntry
			? `Entry document: one element of ${[...ctx].map((c) => c.replace(' ', ' at ')).join('; ')}.`
			: `Documents in ${from}.`),
		$comment: `Generated from ${members.length} document(s) by tools/content/migrate/generate-schemas.mjs; refine by hand.`,
		type: 'object',
		properties: { _meta: { $ref: `${P}shared:Meta` }, data: dataSchema },
		required: ['_meta', 'data'],
		additionalProperties: false,
	};
}

const schemaPath = (urn) => path.join(SCHEMA_ROOT, ...urn.slice(P.length).split(':').map((s, i, a) => (i === 0 && s === 'shared' ? '_shared' : s))) + '.schema.json';

const byUrn = new Map();
for (const d of docs.values()) {
	if (!byUrn.has(d.urn)) byUrn.set(d.urn, []);
	byUrn.get(d.urn).push(d);
}
for (const urn of byUrn.keys()) {
	const f = schemaPath(urn);
	if (fs.existsSync(f)) {
		const s = JSON.parse(fs.readFileSync(f, 'utf8'));
		TITLES[urn] = { title: s.title, description: s.description };
	}
}

const writes = [];
for (const [urn, members] of [...byUrn].sort()) {
	if (KEEP.has(urn)) continue;
	writes.push({ file: schemaPath(urn), text: formatJson(documentSchema(urn, members)) });
}

const metaUpdates = [];
for (const d of docs.values()) {
	if (d.doc._meta.$schema === d.urn) continue;
	const text = fs.readFileSync(d.abs, 'utf8');
	const from = `"$schema": ${JSON.stringify(d.doc._meta.$schema)}`;
	if (!text.includes(from)) throw new Error(`${d.rel}: cannot find ${from}`);
	metaUpdates.push({ file: d.abs, text: text.replace(from, `"$schema": ${JSON.stringify(d.urn)}`) });
}

const topTypes = new Set([...docs.values()].filter((d) => !d.doc.data.id.includes(ENTRY_SEPARATOR)).map((d) => d.urn));
console.log(`${docs.size} documents → ${byUrn.size} types (${topTypes.size} document types, ${byUrn.size - topTypes.size} entry types).`);
for (const [urn, members] of [...byUrn].sort()) console.log(`  ${String(members.length).padStart(5)}  ${urn.slice(P.length)}${KEEP.has(urn) ? '  (kept)' : ''}`);
console.log(`${writes.length} schema files to write, ${metaUpdates.length} documents to re-point.`);
if (apply) {
	for (const w of [...writes, ...metaUpdates]) {
		fs.mkdirSync(path.dirname(w.file), { recursive: true });
		fs.writeFileSync(w.file, w.text);
	}
	console.log('Written.');
} else console.log('Dry run. Re-run with --apply to write.');
