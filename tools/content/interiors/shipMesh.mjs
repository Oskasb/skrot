// The triangles of a vehicle's model in the vehicle's own axes, as the game draws them: +Z the bow, +X port, y 0 the
// waterline. What survey.mjs draws and interiorCheck.mjs compares the collision shapes with.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Matrix4 } from '../../../libs/three/math/Matrix4.js';
import { Quaternion } from '../../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const files = new Map(); // file name without extension -> path, for models and documents
function indexFiles(dir) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const file = path.join(dir, entry.name);
		if (entry.isDirectory()) indexFiles(file);
		else if (/\.(glb|json)$/.test(entry.name)) files.set(entry.name, file);
	}
}

/** The path of a model (name.glb) or document (id.json) anywhere under data/. */
export function findFile(name) {
	if (!files.size) for (const dir of ['data/assets/models', 'data/json']) indexFiles(path.join(ROOT, dir));
	const file = files.get(name);
	if (!file) throw new Error(`No ${name} under data/`);
	return file;
}

export const readDoc = (id) => JSON.parse(fs.readFileSync(findFile(`${id}.json`), 'utf8')).data;

/** Triangles of a glb as a flat array, 9 numbers each. transforms: false leaves out the nodes', as physics hulls do. */
export function readTriangles(name, transforms = true) {
	const file = fs.readFileSync(findFile(`${name}.glb`));
	const length = file.readUInt32LE(12);
	const json = JSON.parse(file.toString('utf8', 20, 20 + length));
	const bin = file.subarray(28 + length);
	const read = (index) => {
		const a = json.accessors[index], view = json.bufferViews[a.bufferView];
		const offset = (view.byteOffset || 0) + (a.byteOffset || 0);
		const Type = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
		const size = { SCALAR: 1, VEC3: 3 }[a.type];
		return new Type(new Uint8Array(bin.subarray(offset, offset + a.count * size * Type.BYTES_PER_ELEMENT)).buffer);
	};
	const out = [], v = new Vector3();
	const visit = (index, parent) => {
		const node = json.nodes[index];
		const local = new Matrix4().compose(new Vector3(...(node.translation || [0, 0, 0])), new Quaternion(...(node.rotation || [0, 0, 0, 1])), new Vector3(...(node.scale || [1, 1, 1])));
		const matrix = transforms ? parent.clone().multiply(local) : parent;
		for (const primitive of node.mesh === undefined ? [] : json.meshes[node.mesh].primitives) {
			const position = read(primitive.attributes.POSITION);
			for (const i of read(primitive.indices)) out.push(...v.set(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]).applyMatrix4(matrix));
		}
		for (const child of node.children || []) visit(child, matrix);
	};
	for (const index of json.scenes[json.scene || 0].nodes) visit(index, new Matrix4());
	return out;
}

/** [{ file, glass, triangles }] of a model document's parts. Parts on a skeleton (radars, catapults) are left out. */
export function readModel(modelId) {
	const model = readDoc(modelId);
	return model.assets.filter(({ file }) => file !== model.skeleton_file && !/light/.test(file))
		.map(({ file, material }) => ({ file, glass: /glass/.test(material), triangles: readTriangles(file) }));
}

/** Unit normal and area of the triangle at t of a flat array. */
export function triangleNormal(p, t) {
	const ax = p[t + 3] - p[t], ay = p[t + 4] - p[t + 1], az = p[t + 5] - p[t + 2];
	const bx = p[t + 6] - p[t], by = p[t + 7] - p[t + 1], bz = p[t + 8] - p[t + 2];
	const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
	const length = Math.hypot(x, y, z) || 1;
	return { x: x / length, y: y / length, z: z / length, area: length / 2 };
}
