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
import { AnimationMixer, LoopOnce, Vector3 } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { writeBoneGlb } from './boneGlb.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BONE_ROOT = 'Root Node'; // 3ds Max exports centimetres: FBX2glTF scales this node by 100 and keeps metres / 100 below it
const UNIT = 100;
const FPS = 30;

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

const nodes = bones.map((node) => ({ name: label(node), children: node.children.map((c) => bones.indexOf(c)).filter((k) => k >= 0) }));
if (bones.findIndex((node) => !bones.includes(node.parent)) !== 0) throw new Error('the first bone is not the root');

const [clip] = [...group.animations].sort((a, b) => b.duration - a.duration);
const frames = clip ? Math.max(1, Math.round(clip.duration * FPS)) : 0;
const mixer = new AnimationMixer(group);
if (clip) {
	const action = mixer.clipAction(clip).setLoop(LoopOnce);
	action.clampWhenFinished = true; // the last key too, which closes a loop
	action.play();
}

const times = [], samples = [];
for (let f = 0; f <= frames; f++) {
	times.push(f / FPS);
	if (clip) mixer.setTime(Math.min(f / FPS, clip.duration));
	samples.push(bones.map((node) => ({
		translation: node.position.clone().multiplyScalar(unitOf(node)),
		rotation: node.quaternion.clone(),
		scale: new Vector3().setScalar(label(node) === BONE_ROOT ? UNIT : 1),
	})));
}

const target = path.join(ROOT, 'data/assets/models/characters', `${name}.glb`);
const moves = writeBoneGlb(target, nodes, times, samples, clip ? clip.name : '', 'tools/import/fbx-pose-to-glb.mjs');
console.log(`wrote ${path.relative(ROOT, target)}: ${bones.length} bones, ${moves ? `${frames + 1} frames` : 'a pose'}`);
