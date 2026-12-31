#!/usr/bin/env node
// Convert an exported character animation (.FBX) to the .glb that build-animations.mjs reads, for a machine without
// FBX2glTF (which made the other clips; same node names, units and axes).
//
//   node tools/import/fbx-pose-to-glb.mjs pilot/idle/pilot_sit
//
// Reads resources/assets/models/characters/<path>.FBX and writes data/assets/models/characters/<path>.glb: the bones in
// their pose at the first frame, plus one animation when they move. Bones only, no meshes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnimationMixer } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BONE_ROOT = 'Root Node'; // 3ds Max exports centimetres: FBX2glTF scales this node by 100 and keeps metres / 100 below it
const UNIT = 100;
const FPS = 30;
const STILL = 1e-5;

const name = process.argv[2];
if (!name) {
	console.error('usage: fbx-pose-to-glb.mjs <path under models/characters, without .FBX>');
	process.exit(1);
}

const file = fs.readFileSync(path.join(ROOT, 'resources/assets/models/characters', `${name}.FBX`));
const group = new FBXLoader().parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), '');
const plain = (s) => s.replace(/[\s.:]/g, '_'); // three.js names nodes this way

// Original names: the loader keeps them in userData when it had to change them.
const bones = [];
group.traverse((node) => { if (node.isBone) bones.push(node); });
const label = (node) => node.userData.originalName || (plain(BONE_ROOT) === node.name ? BONE_ROOT : node.name);
const unitOf = (node) => (label(node) === BONE_ROOT ? 1 : 1 / UNIT);

const nodes = bones.map((node) => {
	const children = node.children.map((c) => bones.indexOf(c)).filter((i) => i >= 0);
	return { name: label(node), ...(children.length ? { children } : {}) };
});
const top = bones.findIndex((node) => !bones.includes(node.parent));

const [clip] = [...group.animations].sort((a, b) => b.duration - a.duration);
const frames = clip ? Math.max(1, Math.round(clip.duration * FPS)) : 0;
const mixer = new AnimationMixer(group);
if (clip) mixer.clipAction(clip).play();

const samples = [];
for (let f = 0; f <= Math.max(0, frames - 1); f++) {
	if (clip) mixer.setTime(f / FPS);
	samples.push(bones.map((node) => ({
		translation: node.position.toArray().map((v) => v * unitOf(node)),
		rotation: node.quaternion.toArray(),
	})));
}
bones.forEach((node, i) => {
	Object.assign(nodes[i], samples[0][i], { scale: label(node) === BONE_ROOT ? [UNIT, UNIT, UNIT] : [1, 1, 1] });
});

const out = {
	asset: { version: '2.0', generator: 'skrot tools/import/fbx-pose-to-glb.mjs' },
	scene: 0, scenes: [{ nodes: [top] }], nodes, accessors: [], bufferViews: [], buffers: [],
};
const chunks = [];
let length = 0;
function addAccessor(values, type, size) {
	const bytes = Buffer.from(new Float32Array(values).buffer);
	out.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
	chunks.push(bytes);
	length += bytes.length;
	const accessor = { bufferView: out.bufferViews.length - 1, componentType: 5126, count: values.length / size, type };
	if (type === 'SCALAR') { accessor.min = [values[0]]; accessor.max = [values[values.length - 1]]; }
	out.accessors.push(accessor);
	return out.accessors.length - 1;
}

const channels = [], samplers = [];
let times = null;
for (let i = 0; i < bones.length; i++) {
	for (const [target, type, size] of [['translation', 'VEC3', 3], ['rotation', 'VEC4', 4]]) {
		const first = samples[0][i][target];
		if (samples.every((s) => s[i][target].every((v, k) => Math.abs(v - first[k]) <= STILL))) continue;
		times ??= addAccessor(samples.map((_, f) => f / FPS), 'SCALAR', 1);
		samplers.push({ input: times, output: addAccessor(samples.flatMap((s) => s[i][target]), type, size), interpolation: 'LINEAR' });
		channels.push({ sampler: samplers.length - 1, target: { node: i, path: target } });
	}
}
if (channels.length) out.animations = [{ name: clip.name, channels, samplers }];

const bin = Buffer.concat(chunks);
if (bin.length) out.buffers.push({ byteLength: bin.length });
else { delete out.accessors; delete out.bufferViews; delete out.buffers; }
let json = Buffer.from(JSON.stringify(out));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const chunk = (type, data) => {
	const head = Buffer.alloc(8);
	head.writeUInt32LE(data.length, 0);
	head.write(type, 4, 'latin1');
	return Buffer.concat([head, data]);
};
const body = Buffer.concat([chunk('JSON', json), chunk('BIN\0', bin)]);
const head = Buffer.alloc(12);
head.write('glTF', 0);
head.writeUInt32LE(2, 4);
head.writeUInt32LE(12 + body.length, 8);
const target = path.join(ROOT, 'data/assets/models/characters', `${name}.glb`);
fs.writeFileSync(target, Buffer.concat([head, body]));
console.log(`wrote ${path.relative(ROOT, target)}: ${bones.length} bones, ${channels.length ? `${frames} frames` : 'a pose'}`);
