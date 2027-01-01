// Gives the buildings and structures that have no simpler versions yet generated ones (tools/props/lodGenerate.js), to
// be refined in the props tool.
//
//   node tools/content/props/buildingLods.mjs [--force] [--dry] [id ...]     --force: replace those they have

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Euler } from '../../../libs/three/math/Euler.js';
import { Quaternion } from '../../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { generateLod, SCREEN_SIZE } from '../../props/lodGenerate.js';
import { writeContent } from '../contentWrite.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const force = args.includes('--force'), dry = args.includes('--dry');
const only = args.filter((a) => !a.startsWith('--'));

const files = new Map();
for (const entry of fs.readdirSync(path.join(ROOT, 'data/json/assets/world/buildings'), { recursive: true })) {
	if (entry.endsWith('.json')) files.set(path.basename(entry, '.json'), path.posix.join('data/json/assets/world/buildings', entry.replace(/\\/g, '/')));
}
const docs = new Map();
function doc(id) {
	if (!docs.has(id)) docs.set(id, JSON.parse(fs.readFileSync(path.join(ROOT, files.get(id)), 'utf8')));
	return docs.get(id);
}
const data = (id) => doc(id).data;

const turnOf = (rot) => new Quaternion().setFromEuler(new Euler(...rot));

/** A shape of a structure as placed in the building. */
function placed(shape, parent) {
	const turn = turnOf(parent.rot);
	const pos = new Vector3(...shape.pos).multiply(new Vector3(...parent.scale)).applyQuaternion(turn).add(new Vector3(...parent.pos));
	const rot = new Euler().setFromQuaternion(turnOf(shape.rot).premultiply(turn));
	return { ...shape, pos: pos.toArray(), rot: [rot.x, rot.y, rot.z], scale: shape.scale.map((v, i) => v * parent.scale[i]) };
}

const withModel = (shape) => ({ ...shape, model: data(shape.batched).model });
const shapesOf = (structure) => structure.shapes.map((id) => {
	const { entry_id, pos, rot, scale } = data(id);
	return withModel({ batched: data(entry_id).batched, pos, rot, scale });
});

const writes = [];
function give(id, kind, full, shapes) {
	const d = data(id);
	if (only.length && !only.includes(id)) return;
	if (d.lods && !force) return;
	const lod = generateLod(shapes, kind);
	const simpler = kind === 'structure' || lod.length <= shapes.length * 0.7;
	console.log(`${id}: ${full} shapes -> ${lod.length}${simpler ? '' : ' (its structures\' own versions do)'}  ${lod.map((s) => `${s.batched.replace('batched_', '')} ${s.scale.map((v) => +v.toFixed(1)).join('x')}`).slice(0, 5).join(', ')}`);
	if (simpler) d.lods = [{ screen_size: SCREEN_SIZE[kind], shapes: lod }];
	else if (d.lods) delete d.lods;
	else return;
	writes.push({ path: files.get(id), doc: doc(id) });
}

for (const id of [...files.keys()].filter((f) => /^structure_/.test(f) && !f.includes('__'))) give(id, 'structure', data(id).shapes.length, shapesOf(data(id)));
for (const id of [...files.keys()].filter((f) => /^building_/.test(f) && !f.includes('__'))) {
	let full = 0;
	const shapes = data(id).structures.flatMap((entryId) => {
		const entry = data(entryId);
		const structure = data(entry.entry_id);
		full += structure.shapes.length;
		return (structure.lods ? structure.lods[0].shapes.map(withModel) : shapesOf(structure)).map((s) => placed(s, entry));
	});
	give(id, 'building', full, shapes);
}
if (writes.length && !dry) console.log(writeContent({ writes }).written.length, 'documents written');
