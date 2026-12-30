#!/usr/bin/env node
// Export a mesh from a Goo Engine bundle (tunnan_resources/bundles/*/root.bundle) to a glb skrot can load.
//
//   node tools/import/goo-to-glb.mjs --bundle <dir with root.bundle> --entity <entity name> --out <file.glb>
//        [--name <node name>] [--rotate x,y,z] [--center] [--info]
//
// The entity's own mesh is exported with its local scale baked in (Goo entity transforms are translation, rotation in
// degrees, scale). --rotate bakes a further rotation (degrees, applied X then Y then Z) so the model faces skrot's
// convention (vehicles: nose +Z, up +Y, left wing +X); --center moves the bounding box centre to the origin.
// Writes POSITION, NORMAL, TEXCOORD_0, TEXCOORD_1 (when present) and the indices; V is flipped (Goo textures load with
// flipY, glTF UVs start at the top left). No material: skrot materials are separate documents.
// --info prints the mesh extents and, along the longest axis, how wide the mesh is in each tenth (fins and wings
// show as wider slices), to tell nose from tail.

import fs from 'node:fs';
import path from 'node:path';

function args() {
	const a = process.argv.slice(2), o = {};
	for (let i = 0; i < a.length; i++) {
		const k = a[i].replace(/^--/, '');
		if (k === 'center' || k === 'info') o[k] = true;
		else o[k] = a[++i];
	}
	if (!o.bundle || !o.entity || (!o.out && !o.info)) {
		console.error('usage: goo-to-glb.mjs --bundle <dir> --entity <name> --out <file.glb> [--name n] [--rotate x,y,z] [--center] [--info]');
		process.exit(1);
	}
	return o;
}

const o = args();
const bundle = JSON.parse(fs.readFileSync(path.join(o.bundle, 'root.bundle'), 'utf8'));
const entity = Object.values(bundle).find((v) => v && v.name === o.entity && v.components);
if (!entity) throw new Error(`no entity named ${o.entity}`);
// The entity itself, or its first child with a mesh.
let meshEntity = entity.components.meshData ? entity : null;
if (!meshEntity) {
	for (const c of Object.values(entity.components.transform?.children || {})) {
		const child = bundle[c.entityRef];
		if (child?.components?.meshData) { meshEntity = child; break; }
	}
}
if (!meshEntity) throw new Error(`${o.entity} has no mesh (nor a child with one)`);
const mesh = bundle[meshEntity.components.meshData.meshRef];
const bin = fs.readFileSync(path.join(o.bundle, mesh.binaryRef));

const TYPES = { float32: Float32Array, uint16: Uint16Array, uint32: Uint32Array, uint8: Uint8Array };
const read = ([offset, count, type]) => new TYPES[type](bin.buffer.slice(bin.byteOffset + offset, bin.byteOffset + offset + count * TYPES[type].BYTES_PER_ELEMENT));
const attr = (name) => (mesh.attributes[name] ? read(mesh.attributes[name].value) : null);

const pos = attr('POSITION'), nrm = attr('NORMAL'), uv0 = attr('TEXCOORD0'), uv1 = attr('TEXCOORD1');
let idx = read(mesh.indices);
const n = pos.length / 3;

// Local scale of the mesh entity, then the extra rotation.
const s = meshEntity.components.transform?.scale || [1, 1, 1];
const [rx, ry, rz] = (o.rotate || '0,0,0').split(',').map((v) => (Number(v) * Math.PI) / 180);
const rot = (v) => {
	let [x, y, z] = v;
	[y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
	[x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
	[x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
	return [x, y, z];
};
const outPos = new Float32Array(n * 3), outNrm = nrm ? new Float32Array(n * 3) : null;
for (let i = 0; i < n; i++) {
	const p = rot([pos[i * 3] * s[0], pos[i * 3 + 1] * s[1], pos[i * 3 + 2] * s[2]]);
	outPos.set(p, i * 3);
	if (nrm) {
		const q = rot([nrm[i * 3] / s[0], nrm[i * 3 + 1] / s[1], nrm[i * 3 + 2] / s[2]]);
		const l = Math.hypot(...q) || 1;
		outNrm.set([q[0] / l, q[1] / l, q[2] / l], i * 3);
	}
}
const bounds = () => {
	const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], outPos[i * 3 + k]); max[k] = Math.max(max[k], outPos[i * 3 + k]); }
	return { min, max };
};
let { min, max } = bounds();
if (o.center) {
	const c = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
	for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) outPos[i * 3 + k] -= c[k];
	({ min, max } = bounds());
}
// A mirroring scale (odd number of negative axes) would turn the triangles inside out.
if (s.filter((v) => v < 0).length % 2 === 1) for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];

if (o.info) {
	const size = [0, 1, 2].map((k) => max[k] - min[k]);
	const long = size.indexOf(Math.max(...size));
	const others = [0, 1, 2].filter((k) => k !== long);
	const slices = new Array(10).fill(0);
	for (let i = 0; i < n; i++) {
		const t = Math.min(9, Math.floor(((outPos[i * 3 + long] - min[long]) / size[long]) * 10));
		slices[t] = Math.max(slices[t], Math.hypot(outPos[i * 3 + others[0]], outPos[i * 3 + others[1]]));
	}
	console.log(`vertices ${n}, triangles ${idx.length / 3}`);
	console.log(`min ${min.map((v) => v.toFixed(3)).join(', ')}  max ${max.map((v) => v.toFixed(3)).join(', ')}  size ${size.map((v) => v.toFixed(3)).join(' x ')}`);
	console.log(`width per tenth along ${'xyz'[long]} (min -> max): ${slices.map((v) => v.toFixed(2)).join(' ')}`);
	if (!o.out) process.exit(0);
}

// ---------------------------------------------------------------------------------------------- glb
const views = [], accessors = [], parts = [];
let offset = 0;
function add(array, target, componentType, type, withBounds) {
	const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
	const pad = (4 - (bytes.length % 4)) % 4;
	views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
	parts.push(bytes, Buffer.alloc(pad));
	offset += bytes.length + pad;
	const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
	const acc = { bufferView: views.length - 1, componentType, count: array.length / comps, type };
	if (withBounds) { acc.min = min; acc.max = max; }
	accessors.push(acc);
	return accessors.length - 1;
}
const flipV = (uv) => { const out = new Float32Array(uv.length); for (let i = 0; i < uv.length; i += 2) { out[i] = uv[i]; out[i + 1] = 1 - uv[i + 1]; } return out; };
const attributes = { POSITION: add(outPos, 34962, 5126, 'VEC3', true) };
if (outNrm) attributes.NORMAL = add(outNrm, 34962, 5126, 'VEC3');
if (uv0) attributes.TEXCOORD_0 = add(flipV(uv0), 34962, 5126, 'VEC2');
if (uv1) attributes.TEXCOORD_1 = add(flipV(uv1), 34962, 5126, 'VEC2');
const indices = add(idx instanceof Uint32Array ? idx : new Uint16Array(idx), 34963, idx instanceof Uint32Array ? 5125 : 5123, 'SCALAR');
const name = o.name || o.entity;
const gltf = {
	asset: { version: '2.0', generator: 'skrot tools/import/goo-to-glb.mjs' },
	scene: 0,
	scenes: [{ nodes: [0] }],
	nodes: [{ name, mesh: 0 }],
	meshes: [{ name, primitives: [{ attributes, indices, mode: 4 }] }],
	buffers: [{ byteLength: offset }],
	bufferViews: views,
	accessors,
};
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const binChunk = Buffer.concat(parts);
const header = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
header.write('glTF', 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + json.length + 8 + binChunk.length, 8);
jh.writeUInt32LE(json.length, 0); jh.write('JSON', 4);
bh.writeUInt32LE(binChunk.length, 0); bh.write('BIN\0', 4);
fs.mkdirSync(path.dirname(o.out), { recursive: true });
fs.writeFileSync(o.out, Buffer.concat([header, jh, json, bh, binChunk]));
console.log(`wrote ${o.out}: ${n} vertices, ${idx.length / 3} triangles`);
