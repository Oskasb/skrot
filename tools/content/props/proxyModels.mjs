// Makes the low poly models that the simpler versions of buildings (PropLod "lods") are put together from, and their
// batched documents. Run again after changing a source box or the lists below:
//
//   node tools/content/props/proxyModels.mjs
//
//   proxy_box_<material>          12 triangles: each side shows the source box's tile, without its bevels
//   proxy_windows_<material>_<n>  the same with n floors of windows around it: bands of the source's glass
//   proxy_panes_<material>_<n>    the same with separate windows: for nearer by, at about five times the triangles
//
// A model fills a 1 m cube around its origin, like the boxes it stands in for, so their scales mean the same.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatJson } from '../jsonFormat.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MODELS = path.join(ROOT, 'data/assets/models/shapes');
const DOCS = path.join(ROOT, 'data/json/assets/world/buildings/batched');
const BATCH = path.join(ROOT, 'data/json/assets/models/batches/batch_structure_shapes.json');

const BOXES = { metal: 'box_metal', stone: 'box_stone', wood: 'box_wood', wood_borders: 'box_wood_borders' };
const WINDOWS = { metal: 'box_window_metal', grey: 'box_window_grey', wood: 'box_window_wood' };
const FLOORS = [1, 2, 4, 8, 12];
const PANES = { materials: ['metal', 'grey'], floors: [1, 2, 4, 8, 12], x: 3, z: 5, width: 0.8, height: [0.24, 0.76] }; // x, z: windows on the sides that face along it
const GLASS = [0.3, 0.7]; // the part of a floor's height that is glass: less than in the source boxes, whose windows have frames

// ------------------------------------------------------------------------------------------------ source boxes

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

// ------------------------------------------------------------------------------------------------ proxies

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
}

function boxProxy(source) {
	const mesh = new Mesh();
	const face = tile(readGlb(source), () => true);
	for (const side of [...SIDES, ...CAPS]) mesh.quad(side, -0.5, 0.5, face);
	return mesh;
}

function windowProxy(source, floors, panes = null) {
	const mesh = new Mesh();
	const triangles = readGlb(source);
	const wall = tile(triangles, (t) => Math.abs(t.up) > 0.99); // its top: the glass is on the sides
	const glass = tile(triangles, (t) => Math.abs(t.up) < 0.5);
	for (const side of CAPS) mesh.quad(side, -0.5, 0.5, wall);
	for (const side of SIDES) {
		let y = -0.5;
		for (let i = 0; i < floors; i++) {
			const [low, high] = (panes ? panes.height : GLASS).map((g) => -0.5 + (i + g) / floors);
			mesh.quad(side, y, low, wall);
			if (!panes) {
				mesh.quad(side, low, high, glass);
			} else {
				const count = side.n[0] ? panes.x : panes.z, gap = (1 - panes.width) / count / 2;
				let x = -0.5;
				for (let k = 0; k < count; k++) {
					const left = -0.5 + k / count + gap, right = -0.5 + (k + 1) / count - gap;
					mesh.quad(side, low, high, wall, x, left);
					mesh.quad(side, low, high, glass, left, right);
					x = right;
				}
				mesh.quad(side, low, high, wall, x, 0.5);
			}
			y = high;
		}
		mesh.quad(side, y, 0.5, wall);
	}
	return mesh;
}

function writeGlb(name, mesh) {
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
			{ bufferView: 1, componentType: 5126, count, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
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
	fs.writeFileSync(path.join(MODELS, `${name}.glb`), Buffer.concat([header, body]));
	return mesh.index.length / 3;
}

// ------------------------------------------------------------------------------------------------ documents

const proxies = new Map();
for (const [material, source] of Object.entries(BOXES)) proxies.set(`proxy_box_${material}`, boxProxy(source));
for (const [material, source] of Object.entries(WINDOWS)) {
	for (const floors of FLOORS) proxies.set(`proxy_windows_${material}_${floors}`, windowProxy(source, floors));
}
for (const material of PANES.materials) {
	for (const floors of PANES.floors) proxies.set(`proxy_panes_${material}_${floors}`, windowProxy(WINDOWS[material], floors, PANES));
}

for (const [name, mesh] of proxies) {
	const triangles = writeGlb(name, mesh);
	const file = path.join(DOCS, `batched_${name}.json`);
	if (!fs.existsSync(file)) {
		fs.writeFileSync(file, formatJson({
			_meta: { $schema: 'urn:skrot:world:BatchedBuilding', lineage: { author: 'skrot', createdAt: new Date().toISOString() }, status: 'DRAFT' },
			data: { id: `batched_${name}`, size: [1, 1, 1], batch: 'batch_structure_shapes', model: name },
		}));
	}
	console.log(name, triangles, 'triangles');
}

const text = fs.readFileSync(BATCH, 'utf8');
const batch = JSON.parse(text);
const missing = [...proxies.keys()].filter((name) => !batch.data.geometries.includes(name));
if (missing.length) {
	batch.data.geometries.push(...missing);
	const out = formatJson(batch);
	fs.writeFileSync(BATCH, text.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out);
}
