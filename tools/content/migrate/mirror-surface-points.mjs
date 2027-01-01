// Fold left/right surface point pairs into one owner document with a mirror flag.
//
// For every vehicles:Points list of surface points, each `_l` entry whose `_r` partner is its exact reflection
// (see client/js/3d/three/assets/PointMirror.js) becomes the pair's owner: it gets "mirror": "<partner id>", plus a
// per-sample mirror_factor wherever the partner's factor differs from the default reflection. The partner's
// document is deleted, dropped from the list, and its game:Piece surfaces entry removed (ControllablePiece adds
// the mirrored surface at load). A pair is only migrated when the derived partner reproduces the stored one
// exactly; anything else is reported and left alone.
//
//   node tools/content/migrate/mirror-surface-points.mjs [--dry]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatJson } from '../jsonFormat.js';
import { mirrorPointConfig, mirrorSample } from '../../../client/js/3d/three/assets/PointMirror.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const contentRoot = path.join(repo, 'data/json');
const dry = process.argv.includes('--dry');

const files = [];
(function walk(dir) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const f = path.join(dir, e.name);
		if (e.isDirectory()) walk(f);
		else if (e.name.endsWith('.json') && e.name !== 'index.json') files.push(f);
	}
})(contentRoot);

const docs = new Map(); // data.id -> { file, doc }
for (const file of files) {
	const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
	if (doc?.data?.id) docs.set(doc.data.id, { file, doc });
}
const rel = (f) => path.relative(repo, f).split(path.sep).join('/');
const schemaOf = (d) => d.doc._meta?.$schema;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const writes = new Map(); // file -> doc
const deletes = [];
const report = { migrated: [], skipped: [] };

/** Insert "mirror" right after "rot" (or at the end) to keep the documents' key order readable. */
function withMirror(data, mirrorId) {
	const out = {};
	for (const [k, v] of Object.entries(data)) {
		out[k] = v;
		if (k === 'rot') out.mirror = mirrorId;
	}
	if (!('mirror' in out)) out.mirror = mirrorId;
	return out;
}

const migratedByVehicleDir = new Map(); // vehicle dir -> Set of removed point ids

for (const list of [...docs.values()].filter((d) => schemaOf(d) === 'urn:skrot:vehicles:Points' && /_surfaces$/.test(d.doc.data.id))) {
	const items = list.doc.data.items || [];
	const keep = [...items];
	for (const leftId of items) {
		if (!/_l$/.test(leftId)) continue;
		const rightId = leftId.replace(/_l$/, '_r');
		if (!items.includes(rightId)) continue;
		const L = docs.get(leftId), R = docs.get(rightId);
		if (!L || !R) { report.skipped.push(`${leftId}: document missing`); continue; }
		const l = L.doc.data, r = R.doc.data;
		if (l.mirror) continue;

		// Per-sample overrides where the partner does not follow the default reflection.
		const lSamples = l.sample || [], rSamples = r.sample || [];
		if (lSamples.length !== rSamples.length) { report.skipped.push(`${leftId}: sample count differs`); continue; }
		const samples = lSamples.map((s, i) => {
			const derived = mirrorSample(s);
			if (derived.factor === rSamples[i].factor || s.factor === 0) return { ...s };
			return { ...s, mirror_factor: rSamples[i].factor / s.factor };
		});

		const owner = withMirror({ ...l, ...(l.sample ? { sample: samples } : {}) }, r.entry_id);
		const derived = mirrorPointConfig({ ...owner, id: owner.entry_id });
		const expect = { ...r, id: r.entry_id };
		const strip = (o) => { const c = { ...o }; delete c.mirror_of; return c; };
		if (!same(strip(derived), expect)) {
			report.skipped.push(`${leftId}: partner is not an exact mirror\n    derived ${JSON.stringify(strip(derived))}\n    stored  ${JSON.stringify(expect)}`);
			continue;
		}

		writes.set(L.file, { ...L.doc, data: owner });
		deletes.push(R.file);
		keep.splice(keep.indexOf(rightId), 1);
		const vehicleDir = path.dirname(path.dirname(path.dirname(L.file))); // .../<vehicle>/points/<list>/<entry>.json
		if (!migratedByVehicleDir.has(vehicleDir)) migratedByVehicleDir.set(vehicleDir, new Set());
		migratedByVehicleDir.get(vehicleDir).add(r.entry_id);
		report.migrated.push(`${l.entry_id} -> mirror ${r.entry_id}${samples.some((s) => 'mirror_factor' in s) ? ' (mirror_factor on ' + samples.filter((s) => 'mirror_factor' in s).map((s) => s.dynamic).join(', ') + ')' : ''}  [${rel(L.file)}]`);
	}
	if (keep.length !== items.length) writes.set(list.file, { ...list.doc, data: { ...list.doc.data, items: keep } });
}

// Pieces: drop the surfaces entries of removed partner points (the owner entry yields both surfaces at load).
for (const piece of [...docs.values()].filter((d) => schemaOf(d) === 'urn:skrot:game:Piece')) {
	const surfaces = piece.doc.data.surfaces;
	if (!Array.isArray(surfaces)) continue;
	const vehicle = docs.get(piece.doc.data.controllable);
	if (!vehicle) continue;
	const removed = migratedByVehicleDir.get(path.dirname(vehicle.file));
	if (!removed) continue;
	const kept = surfaces.filter((s) => {
		if (!removed.has(s.point)) return true;
		const owner = surfaces.find((o) => o.point === s.point.replace(/_R$/, '_L'));
		if (!owner || owner.file !== s.file) {
			report.skipped.push(`${piece.doc.data.id}: ${s.point} kept (owner entry missing or uses another surface file)`);
			return true;
		}
		return false;
	});
	if (kept.length !== surfaces.length) {
		writes.set(piece.file, { ...piece.doc, data: { ...piece.doc.data, surfaces: kept } });
		report.migrated.push(`${piece.doc.data.id}: surfaces ${surfaces.length} -> ${kept.length}`);
	}
}

console.log(`Migrated:\n  ${report.migrated.join('\n  ') || '(none)'}`);
if (report.skipped.length) console.log(`Skipped:\n  ${report.skipped.join('\n  ')}`);
console.log(`${writes.size} file(s) to write, ${deletes.length} to delete${dry ? ' (dry run)' : ''}`);
if (!dry) {
	for (const [file, doc] of writes) fs.writeFileSync(file, formatJson(doc)); // formatJson ends with a newline
	for (const file of deletes) fs.unlinkSync(file);
}
