// The documents of buildings and their structures, and the shapes they are made of (buildingLods.mjs, farModels.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Euler } from '../../../libs/three/math/Euler.js';
import { Quaternion } from '../../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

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

const idsOf = (kind) => [...files.keys()].filter((f) => f.startsWith(kind + '_') && !f.includes('__'));

/** The shapes of a building as its structures' own simpler versions have them; full: how many it has itself. */
function buildingShapes(id) {
	let full = 0;
	const shapes = data(id).structures.flatMap((entryId) => {
		const entry = data(entryId);
		const structure = data(entry.entry_id);
		full += structure.shapes.length;
		return (structure.lods ? structure.lods[0].shapes.map(withModel) : shapesOf(structure)).map((s) => placed(s, entry));
	});
	return { full, shapes };
}

export { buildingShapes, data, doc, files, idsOf, shapesOf, turnOf };
