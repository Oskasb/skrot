#!/usr/bin/env node
// Build an animation set's glb from the exported files its clips name.
//
//   node tools/import/build-animations.mjs animations_pilot
//
// Reads the set (urn:skrot:characters:AnimationSet) and its clips from data/json/assets/characters, and writes
// <file>.glb next to the <bind>.glb: the skeleton in its bind pose and one animation per clip, named by its entry_id.
//
// Exporters leave out bones that keep still during a clip, also when they are not in the bind pose (bent knees while
// sitting, closed hands), and a single-frame pose has no animation at all. Those bones get a constant track here, so
// every clip holds its complete pose. A pose becomes a clip of POSE_SECONDS.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const POSE_SECONDS = 1;
const REST = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
const EPSILON = 1e-5;

function findFile(dir, name) {
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) {
			const found = findFile(full, name);
			if (found) return found;
		} else if (ent.name === name) return full;
	}
	return null;
}

function need(dir, name) {
	const file = findFile(path.join(ROOT, dir), name);
	if (!file) throw new Error(`no ${name} under ${dir}`);
	return file;
}

const readDoc = (id) => JSON.parse(fs.readFileSync(need('data/json/assets/characters', `${id}.json`), 'utf8')).data;

function readGlb(file) {
	const b = fs.readFileSync(file);
	const jsonLength = b.readUInt32LE(12);
	return { json: JSON.parse(b.toString('utf8', 20, 20 + jsonLength)), bin: b.subarray(28 + jsonLength) };
}

const SIZE = { SCALAR: 1, VEC3: 3, VEC4: 4 };

function readAccessor({ json, bin }, i) {
	const a = json.accessors[i], view = json.bufferViews[a.bufferView], n = SIZE[a.type];
	if (a.componentType !== 5126 || !n || a.sparse) throw new Error('only plain float animation data is supported');
	const start = (view.byteOffset || 0) + (a.byteOffset || 0), stride = view.byteStride || n * 4;
	const out = new Float32Array(a.count * n);
	for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = bin.readFloatLE(start + k * stride + c * 4);
	return out;
}

const setId = process.argv[2];
if (!setId) {
	console.error('usage: build-animations.mjs <animation set id>');
	process.exit(1);
}

const set = readDoc(setId);
const bindFile = need('data/assets/models/characters', `${set.bind}.glb`);
const bind = readGlb(bindFile).json;

// The skeleton: the bind file's nodes without the meshes.
const keep = bind.nodes.map((n, i) => i).filter((i) => bind.nodes[i].mesh === undefined);
const newIndex = new Map(keep.map((old, i) => [old, i]));
const nodes = keep.map((i) => {
	const { name, translation, rotation, scale, children } = bind.nodes[i];
	const kids = (children || []).filter((c) => newIndex.has(c)).map((c) => newIndex.get(c));
	return { name, translation, rotation, scale, ...(kids.length ? { children: kids } : {}) };
});
const byName = new Map(nodes.map((n, i) => [n.name, i]));

const out = {
	asset: { version: '2.0', generator: 'skrot tools/import/build-animations.mjs' },
	scene: 0,
	scenes: [{ nodes: bind.scenes[bind.scene || 0].nodes.filter((i) => newIndex.has(i)).map((i) => newIndex.get(i)) }],
	nodes, animations: [], accessors: [], bufferViews: [], buffers: [],
};
const chunks = [];
let length = 0;
const written = new Map(); // equal data (time tracks mostly) is stored once

function addAccessor(data, type) {
	const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	const key = type + bytes.toString('base64');
	if (written.has(key)) return written.get(key);
	out.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
	chunks.push(bytes);
	length += bytes.length;
	const accessor = { bufferView: out.bufferViews.length - 1, componentType: 5126, count: data.length / SIZE[type], type };
	if (type === 'SCALAR') { accessor.min = [data[0]]; accessor.max = [data[data.length - 1]]; } // times are ascending
	out.accessors.push(accessor);
	written.set(key, out.accessors.length - 1);
	return out.accessors.length - 1;
}

for (const clipId of set.clips) {
	const clip = readDoc(clipId);
	const src = readGlb(need('data/assets/models/characters', `${clip.source}.glb`));
	const anim = (src.json.animations || [])[0];
	const channels = [], samplers = [], animated = new Set();
	let end = 0;

	const add = (name, targetPath, times, values, interpolation) => {
		samplers.push({ input: addAccessor(times, 'SCALAR'), output: addAccessor(values, targetPath === 'rotation' ? 'VEC4' : 'VEC3'), interpolation });
		channels.push({ sampler: samplers.length - 1, target: { node: byName.get(name), path: targetPath } });
	};

	for (const ch of anim ? anim.channels : []) {
		const { name } = src.json.nodes[ch.target.node];
		if (!byName.has(name)) throw new Error(`${clip.source}: bone "${name}" is not in ${set.bind}`);
		const s = anim.samplers[ch.sampler];
		const times = readAccessor(src, s.input);
		end = Math.max(end, times[times.length - 1]);
		animated.add(`${name}/${ch.target.path}`);
		add(name, ch.target.path, times, readAccessor(src, s.output), s.interpolation || 'LINEAR');
	}

	let held = 0;
	const times = new Float32Array([0, end || POSE_SECONDS]);
	for (const node of src.json.nodes) {
		if (!byName.has(node.name)) continue;
		const rest = nodes[byName.get(node.name)];
		for (const p of Object.keys(REST)) {
			if (animated.has(`${node.name}/${p}`)) continue;
			const value = node[p] || REST[p], base = rest[p] || REST[p];
			const same = (sign) => value.every((v, k) => Math.abs(v - sign * base[k]) <= EPSILON);
			if (same(1) || (p === 'rotation' && same(-1))) continue;
			add(node.name, p, times, new Float32Array([...value, ...value]), 'LINEAR');
			held++;
		}
	}
	out.animations.push({ name: clip.entry_id, channels, samplers });
	console.log(`${clip.entry_id.padEnd(22)} ${(end || POSE_SECONDS).toFixed(2)} s  ${animated.size} animated, ${held} held${anim ? '' : '  (pose)'}`);
}

out.buffers.push({ byteLength: length });
let json = Buffer.from(JSON.stringify(out));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const bin = Buffer.concat(chunks);
const header = Buffer.alloc(20);
header.write('glTF', 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + json.length + bin.length, 8);
header.writeUInt32LE(json.length, 12);
header.write('JSON', 16);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(bin.length, 0);
binHeader.write('BIN\0', 4);
const target = path.join(path.dirname(bindFile), `${set.file}.glb`);
fs.writeFileSync(target, Buffer.concat([header, json, binHeader, bin]));
console.log(`wrote ${path.relative(ROOT, target)}: ${set.clips.length} clips, ${Math.round((28 + json.length + bin.length) / 1024)} kB`);
