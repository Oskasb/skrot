// Reads and writes the models of the structure batch, for the makers of its proxies (proxyModels.mjs, farModels.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatJson } from '../jsonFormat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MODELS = path.join(ROOT, 'data/assets/models/shapes');
const TREE_MODELS = path.join(ROOT, 'data/assets/models/trees/components');
const DOCS = path.join(ROOT, 'data/json/assets/world/buildings/batched');
const BATCHES = path.join(ROOT, 'data/json/assets/models/batches');

function readGlb(name) {
	const file = fs.readFileSync(path.join(MODELS, `${name}.glb`));
	const jsonLength = file.readUInt32LE(12);
	const json = JSON.parse(file.subarray(20, 20 + jsonLength));
	const bin = file.subarray(28 + jsonLength);
	const read = (index) => {
		const a = json.accessors[index];
		const view = json.bufferViews[a.bufferView];
		const offset = (view.byteOffset || 0) + (a.byteOffset || 0);
		const size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
		const Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
		const bytes = bin.subarray(offset, offset + a.count * size * Type.BYTES_PER_ELEMENT);
		const values = new Type(new Uint8Array(bytes).buffer);
		return (i) => values.subarray(i * size, i * size + size);
	};
	const primitive = json.meshes[0].primitives[0];
	const index = read(primitive.indices);
	const position = read(primitive.attributes.POSITION);
	const uv = read(primitive.attributes.TEXCOORD_0);
	const triangles = [];
	for (let t = 0; t < json.accessors[primitive.indices].count; t += 3) {
		const corners = [0, 1, 2].map((k) => index(t + k)[0]);
		const [a, b, c] = corners.map(position);
		const e = b.map((v, k) => v - a[k]), f = c.map((v, k) => v - a[k]);
		const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
		triangles.push({ area: Math.hypot(...n) / 2, up: n[1] / Math.hypot(...n), uvs: corners.map((i) => [...uv(i)]) });
	}
	return triangles;
}

/** The part of the atlas that the largest triangle fitting a test shows: [u0, v0, u1, v1], v0 at the bottom. */
function tile(triangles, test) {
	const { uvs } = triangles.filter(test).sort((a, b) => b.area - a.area)[0];
	const u = uvs.map((c) => c[0]), v = uvs.map((c) => c[1]);
	return [Math.min(...u), Math.max(...v), Math.max(...u), Math.min(...v)];
}

const SIDES = [ // outward normal and the direction to the right, seen from outside
	{ n: [0, 0, 1], right: [1, 0, 0] }, { n: [0, 0, -1], right: [-1, 0, 0] },
	{ n: [1, 0, 0], right: [0, 0, -1] }, { n: [-1, 0, 0], right: [0, 0, 1] },
];
const CAPS = [{ n: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] }, { n: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }];

class Mesh {
	constructor() {
		this.position = [];
		this.normal = [];
		this.uv = [];
		this.index = [];
	}

	/** A quad over the width of a side (or from x0 to x1), from height y0 to y1 (-0.5 .. 0.5), showing a tile. */
	quad({ n, right, up = [0, 1, 0] }, y0, y1, [u0, v0, u1, v1], x0 = -0.5, x1 = 0.5) {
		const first = this.position.length / 3;
		for (const [x, y, u, v] of [[x0, y0, u0, v0], [x1, y0, u1, v0], [x1, y1, u1, v1], [x0, y1, u0, v1]]) {
			for (let k = 0; k < 3; k++) this.position.push(n[k] * 0.5 + right[k] * x + up[k] * y);
			this.normal.push(...n);
			this.uv.push(u, v);
		}
		this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
	}

	/** A flat face of 3 or 4 corners, counter-clockwise from outside, its texture a tile's. */
	face(corners, normal, [u0, v0, u1, v1]) {
		const first = this.position.length / 3;
		corners.forEach((corner, i) => {
			this.position.push(...corner);
			this.normal.push(...normal);
			this.uv.push(i === 1 || i === 2 ? u1 : u0, i > 1 ? v1 : v0);
		});
		for (let i = 2; i < corners.length; i++) this.index.push(first, first + i - 1, first + i);
	}
}

/** The least and greatest of each coordinate, as glTF wants them. */
function boundsOf(position) {
	const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
	new Float32Array(position).forEach((v, i) => { min[i % 3] = Math.min(min[i % 3], v); max[i % 3] = Math.max(max[i % 3], v); });
	return { min, max };
}

function writeGlb(name, mesh, folder = MODELS) {
	const parts = [new Uint16Array(mesh.index), new Float32Array(mesh.position), new Float32Array(mesh.normal), new Float32Array(mesh.uv)];
	const buffers = parts.map((p) => { const b = Buffer.from(p.buffer); return Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]); });
	let offset = 0;
	const bufferViews = buffers.map((b, i) => {
		const view = { buffer: 0, byteOffset: offset, byteLength: b.length, target: i ? 34962 : 34963 };
		offset += b.length;
		return view;
	});
	const count = mesh.position.length / 3;
	const json = {
		asset: { version: '2.0', generator: 'tools/content/props/proxyModels.mjs' },
		scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }],
		meshes: [{ name, primitives: [{ attributes: { POSITION: 1, NORMAL: 2, TEXCOORD_0: 3 }, indices: 0 }] }],
		accessors: [
			{ bufferView: 0, componentType: 5123, count: mesh.index.length, type: 'SCALAR' },
			{ bufferView: 1, componentType: 5126, count, type: 'VEC3', ...boundsOf(mesh.position) },
			{ bufferView: 2, componentType: 5126, count, type: 'VEC3' },
			{ bufferView: 3, componentType: 5126, count, type: 'VEC2' },
		],
		bufferViews, buffers: [{ byteLength: offset }],
	};
	let text = JSON.stringify(json);
	text += ' '.repeat((4 - text.length % 4) % 4);
	const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.write(type, 4, 'latin1'); return [head, data]; };
	const body = Buffer.concat([...chunk('JSON', Buffer.from(text)), ...chunk('BIN\0', Buffer.concat(buffers))]);
	const header = Buffer.alloc(12);
	header.write('glTF', 0, 'latin1');
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(12 + body.length, 8);
	fs.writeFileSync(path.join(folder, `${name}.glb`), Buffer.concat([header, body]));
	return mesh.index.length / 3;
}

/** Writes models (name -> Mesh), the batched documents they lack, and adds them to the batch. */
function saveModels(models, batchId = 'batch_structure_shapes') {
	for (const [name, mesh] of models) {
		const triangles = writeGlb(name, mesh);
		const file = path.join(DOCS, `batched_${name}.json`);
		if (!fs.existsSync(file)) {
			fs.writeFileSync(file, formatJson({
				_meta: { $schema: 'urn:skrot:world:BatchedBuilding', lineage: { author: 'skrot', createdAt: new Date().toISOString() }, status: 'DRAFT' },
				data: { id: `batched_${name}`, size: [1, 1, 1], batch: batchId, model: name },
			}));
		}
		console.log(name, triangles, 'triangles');
	}

	addToBatch(batchId, [...models.keys()]);
}

function addToBatch(batchId, names) {
	const BATCH = path.join(BATCHES, `${batchId}.json`);
	const text = fs.readFileSync(BATCH, 'utf8');
	const batch = JSON.parse(text);
	const missing = names.filter((name) => !batch.data.geometries.includes(name));
	if (!missing.length) return;
	batch.data.geometries.push(...missing);
	const out = formatJson(batch);
	fs.writeFileSync(BATCH, text.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out);
}

/** Writes models of trees (name -> Mesh) and adds them to their batch. */
function saveTreeModels(models, batchId) {
	for (const [name, mesh] of models) console.log(name, writeGlb(name, mesh, TREE_MODELS), 'triangles');
	addToBatch(batchId, [...models.keys()]);
}

/** Writes the corners of convex colliders ([name, points]) as models: the physics read only their points, three at a time. */
function saveColliders(colliders) {
	for (const [name, points] of colliders) {
		const mesh = new Mesh();
		for (let i = 0; i < Math.ceil(points.length / 3) * 3; i++) {
			mesh.position.push(...points[Math.min(i, points.length - 1)]);
			mesh.normal.push(0, 1, 0);
			mesh.uv.push(0, 0);
			mesh.index.push(i);
		}
		writeGlb(name, mesh);
	}
}

export { CAPS, Mesh, SIDES, readGlb, writeGlb, saveColliders, saveModels, saveTreeModels, tile };
