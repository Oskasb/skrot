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
//
// A clip with "legs" is put together from two exports: the bones in the legs file (hips, lower spine, legs) move as
// there, the others as in the source. The shorter of the two is stretched to the length of the other.
//
// Exports differ in the armature, the nodes above the skeleton (RootNode, root_node): some lack one, or have two of the
// same name. The bones directly below it then get tracks that move them as in the export's own world.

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
const isArmature = (node) => /^root[ _]?node$/i.test(node.name);
// Without names that are used twice (armatures): a track could not tell which one it is for.
const byName = new Map(nodes.map((n, i) => [n.name, i]).filter(([name]) => nodes.filter((n) => n.name === name).length === 1));
const armature = nodes.filter(isArmature).map((n) => n.name);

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

// Position, rotation and uniform scale of a node, combined without matrices.
const local = (node) => ({ t: node.translation || REST.translation, r: node.rotation || REST.rotation, s: (node.scale || REST.scale)[0] });
const IDENTITY = { t: [0, 0, 0], r: [0, 0, 0, 1], s: 1 };

function mulQuat([ax, ay, az, aw], [bx, by, bz, bw]) {
	return [
		aw * bx + ax * bw + ay * bz - az * by,
		aw * by - ax * bz + ay * bw + az * bx,
		aw * bz + ax * by - ay * bx + az * bw,
		aw * bw - ax * bx - ay * by - az * bz,
	];
}

function rotate(q, v) {
	const [x, y, z] = mulQuat(mulQuat(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]);
	return [x, y, z];
}

const combine = (a, b) => ({ t: rotate(a.r, b.t.map((v) => v * a.s)).map((v, k) => v + a.t[k]), r: mulQuat(a.r, b.r), s: a.s * b.s });

function invert({ t, r, s }) {
	const q = [-r[0], -r[1], -r[2], r[3]];
	return { t: rotate(q, t.map((v) => -v / s)), r: q, s: 1 / s };
}

const sameTransform = (a, b) => a.t.every((v, k) => Math.abs(v - b.t[k]) <= EPSILON)
	&& Math.abs(Math.abs(a.r.reduce((sum, v, k) => sum + v * b.r[k], 0)) - 1) <= EPSILON && Math.abs(a.s / b.s - 1) <= EPSILON;

/** Nodes from the scene root down to a node's parent. */
function ancestors(list, index) {
	const parent = list.findIndex((n) => (n.children || []).includes(index));
	return parent < 0 ? [] : [...ancestors(list, parent), parent];
}

/** A track's value at a time: linear, or the normalised equivalent for rotations. */
function sample({ times, values }, n, time) {
	let k = 0;
	while (k < times.length - 1 && times[k + 1] <= time) k++;
	const a = [...values.subarray(k * n, k * n + n)];
	if (k === times.length - 1 || time <= times[k]) return a;
	const f = (time - times[k]) / (times[k + 1] - times[k]);
	const b = values.subarray((k + 1) * n, (k + 1) * n + n);
	const sign = n === 4 && a.reduce((sum, v, i) => sum + v * b[i], 0) < 0 ? -1 : 1;
	const mixed = a.map((v, i) => v + (sign * b[i] - v) * f);
	const size = n === 4 ? Math.hypot(...mixed) : 1;
	return mixed.map((v) => v / size);
}

/**
 * What an exported file does with the skeleton: its animated tracks, and the values of the bones that keep still out of
 * their bind pose. `end` is 0 for a pose.
 */
function readMotion(name) {
	const src = readGlb(need('data/assets/models/characters', `${name}.glb`));
	const list = src.json.nodes;
	const anim = (src.json.animations || [])[0];
	const all = (anim ? anim.channels : []).map((ch) => {
		const s = anim.samplers[ch.sampler];
		return { node: ch.target.node, path: ch.target.path, times: readAccessor(src, s.input), values: readAccessor(src, s.output), interpolation: s.interpolation || 'LINEAR' };
	});
	const end = Math.max(0, ...all.map(({ times }) => times[times.length - 1]));

	// Bones below an armature that the tracks cannot reach as it is in the bind file.
	const moved = new Map();
	list.forEach((node, i) => {
		if (isArmature(node) || !byName.has(node.name)) return;
		const above = ancestors(list, i);
		if (!above.every((k) => isArmature(list[k]))) return;
		const bindNodes = ancestors(nodes, byName.get(node.name)).map((k) => nodes[k]);
		if (above.length === bindNodes.length && above.every((k, n) => list[k].name === bindNodes[n].name && byName.has(list[k].name))) return;
		const bindAbove = bindNodes.map(local).reduce(combine, IDENTITY);
		const turning = all.filter((t) => above.includes(t.node));
		if (!turning.length && sameTransform(above.map((k) => local(list[k])).reduce(combine, IDENTITY), bindAbove)) return;

		const tracks = all.filter((t) => t.node === i || above.includes(t.node));
		if (tracks.some((t) => t.interpolation !== 'LINEAR')) throw new Error(`${name}: only linear tracks can be moved to another armature`);
		const at = (time) => [...above, i].map((k) => {
			const result = local(list[k]);
			for (const t of tracks) {
				if (t.node !== k) continue;
				if (t.path === 'translation') result.t = sample(t, 3, time);
				else if (t.path === 'rotation') result.r = sample(t, 4, time);
				else result.s = sample(t, 3, time)[0];
			}
			return result;
		}).reduce(combine, IDENTITY);
		const times = new Float32Array(tracks.length ? [...new Set(tracks.flatMap((t) => [...t.times]))].sort((x, y) => x - y) : [0]);
		const toBind = invert(bindAbove);
		moved.set(i, { times, keys: [...times].map((time) => combine(toBind, at(time))) });
	});

	const tracks = [], held = [], animated = new Set();
	for (const { node, ...track } of all) {
		if (moved.has(node) || (isArmature(list[node]) && !byName.has(list[node].name))) continue;
		if (!byName.has(list[node].name)) throw new Error(`${name}: bone "${list[node].name}" is not in ${set.bind}`);
		animated.add(`${list[node].name}/${track.path}`);
		tracks.push({ name: list[node].name, ...track });
	}
	for (const [i, { times, keys }] of moved) {
		for (const [p, key] of [['translation', 't'], ['rotation', 'r']]) {
			if (times.length === 1) held.push({ name: list[i].name, path: p, value: keys[0][key] });
			else tracks.push({ name: list[i].name, path: p, times, values: new Float32Array(keys.flatMap((k) => k[key])), interpolation: 'LINEAR' });
			animated.add(`${list[i].name}/${p}`);
		}
		const rest = local(nodes[byName.get(list[i].name)]).s;
		if (keys.some((k) => Math.abs(k.s / rest - 1) > 1e-3)) throw new Error(`${name}: ${list[i].name} has another size than in ${set.bind}`);
		animated.add(`${list[i].name}/scale`);
	}
	for (const node of list) {
		if (!byName.has(node.name)) continue;
		const rest = nodes[byName.get(node.name)];
		for (const p of Object.keys(REST)) {
			if (animated.has(`${node.name}/${p}`)) continue;
			const value = node[p] || REST[p], base = rest[p] || REST[p];
			const same = (sign) => value.every((v, k) => Math.abs(v - sign * base[k]) <= EPSILON);
			if (same(1) || (p === 'rotation' && same(-1))) continue;
			held.push({ name: node.name, path: p, value });
		}
	}
	return { bones: new Set(list.map((n) => n.name)), tracks, held, end };
}

/** Two halves as one motion: the armature and the bones of `legs` from there, the others from `body`. */
function joinMotions(body, legs) {
	const end = Math.max(body.end, legs.end);
	const fit = (motion) => motion.tracks.map((t) => (motion.end === end ? t : { ...t, times: t.times.map((v) => v * end / motion.end) }));
	const upper = (t) => !legs.bones.has(t.name) && !armature.includes(t.name);
	return { tracks: [...fit(legs), ...fit(body).filter(upper)], held: [...legs.held, ...body.held.filter(upper)], end };
}

for (const clipId of set.clips) {
	const clip = readDoc(clipId);
	const source = readMotion(clip.source);
	const { tracks, held, end } = clip.legs ? joinMotions(source, readMotion(clip.legs)) : source;
	const channels = [], samplers = [];

	const add = (name, targetPath, times, values, interpolation) => {
		samplers.push({ input: addAccessor(times, 'SCALAR'), output: addAccessor(values, targetPath === 'rotation' ? 'VEC4' : 'VEC3'), interpolation });
		channels.push({ sampler: samplers.length - 1, target: { node: byName.get(name), path: targetPath } });
	};
	for (const t of tracks) add(t.name, t.path, t.times, t.values, t.interpolation);
	const times = new Float32Array([0, end || POSE_SECONDS]);
	for (const { name, path: p, value } of held) add(name, p, times, new Float32Array([...value, ...value]), 'LINEAR');

	out.animations.push({ name: clip.entry_id, channels, samplers });
	console.log(`${clip.entry_id.padEnd(22)} ${(end || POSE_SECONDS).toFixed(2)} s  ${tracks.length} animated, ${held.length} held${end ? '' : '  (pose)'}`);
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
