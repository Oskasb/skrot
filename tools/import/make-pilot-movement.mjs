#!/usr/bin/env node
// Make the pilot's walk and jump, which were never exported as clips, from the animations there are:
//
//   movement/walk.glb   the fighter's walk (WALK_legs with the upper body of WALK_body) on the pilot's skeleton
//   movement/jump.glb   push-off as in the run, the leap of jumpstate with the arms of the run (jumpstate holds a pistol
//                       out), then legs reaching for the ground
//
//   node tools/import/make-pilot-movement.mjs
//   node tools/import/build-animations.mjs animations_pilot
//
// Prints the speed at which the walk's feet do not slide: animation.walk_speed of the movement document.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boneIndex, poseAt, readRig, worldPosition, worldRotation, writeBoneGlb } from './boneGlb.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'data/assets/models/characters');
const GENERATOR = 'tools/import/make-pilot-movement.mjs';
const rig = (name) => readRig(path.join(DIR, `${name}.glb`));

const idle = rig('pilot/idle/basic_idle');
const run = rig('pilot/movement/run');
const leap = rig('pilot/movement/jumpstate');
const walkLegs = rig('fighter/movement/WALK_legs');
const walkBody = rig('fighter/movement/WALK_body');

const bones = idle.nodes.map((n) => n.name);
const at = (name) => {
	const i = boneIndex(idle, name);
	if (i < 0) throw new Error(`the pilot has no bone ${name}`);
	return i;
};
const HIPS = at('Bip01');
const SOLE = ['L', 'R'].flatMap((s) => [at(`Bip01 ${s} Foot`), at(`Bip01 ${s} Toe0`)]);
const isArm = (name) => /Clavicle|UpperArm|Forearm|Hand|Finger/.test(name);

/** Another rig's pose with the bones in the order of idle's; bones it lacks as in idle. */
function pilotPose(source, time) {
	const from = poseAt(source, time), rest = poseAt(idle, 0);
	return bones.map((name, i) => from[boneIndex(source, name)] || rest[i]);
}

function mix(a, b, u) {
	return a.map((bone, i) => ({
		translation: bone.translation.clone().lerp(b[i].translation, u),
		rotation: bone.rotation.clone().slerp(b[i].rotation, u),
		scale: bone.scale.clone(),
	}));
}

const lowest = (pose) => Math.min(...SOLE.map((i) => worldPosition(idle, pose, i).y));

// ------------------------------------------------------------------------------------------------ walk

// Both skeletons are 3ds Max bipeds: their bones have the same axes, so a bone that has the world rotation of its
// counterpart points the same way, whatever the proportions. The fighter has a third spine bone.
const COUNTERPART = { 'Bip01 Spine1': 'Bip001 Spine2' };
const LOWER_BODY = /^Bip01( Pelvis| [LR] (Thigh|Calf|Foot|Toe0))?$/;
const KEEP = /Finger|Nub|^Root/; // relaxed hands, not the fighter's grip

function setWorldRotation(pose, i, wanted) {
	const parent = idle.parent[i];
	pose[i].rotation.copy(parent === undefined ? wanted : worldRotation(idle, pose, parent).invert().multiply(wanted));
}

function walkPose(time) {
	const pose = poseAt(idle, 0);
	const legs = poseAt(walkLegs, time), body = poseAt(walkBody, time);
	const order = []; // parents first
	const visit = (i) => { order.push(i); (idle.nodes[i].children || []).forEach(visit); };
	idle.nodes.forEach((_, i) => { if (idle.parent[i] === undefined) visit(i); });
	for (const i of order) {
		const name = bones[i];
		if (KEEP.test(name) || !name.startsWith('Bip01')) continue;
		const [source, from] = LOWER_BODY.test(name) ? [walkLegs, legs] : [walkBody, body];
		const k = boneIndex(source, COUNTERPART[name] || name.replace('Bip01', 'Bip001'));
		if (k >= 0) setWorldRotation(pose, i, worldRotation(source, from, k));
	}
	return pose;
}

function makeWalk() {
	const times = walkLegs.channels.find((c) => c.times.length > 2).times;
	const samples = times.map(walkPose);
	// The hips go up and down, and the feet find the ground: at each moment the lower foot is where it is in idle.
	const ground = lowest(poseAt(idle, 0));
	const hipsWorld = (pose) => worldPosition(idle, pose, HIPS);
	const unit = hipsWorld(samples[0]).length() / samples[0][HIPS].translation.length() || 1;
	const drops = samples.map((pose) => lowest(pose) - ground);
	const parentTurn = worldRotation(idle, samples[0], idle.parent[HIPS]).invert();
	samples.forEach((pose, k) => {
		const hips = hipsWorld(pose);
		hips.set(0, hips.y - drops[k], hips.z);
		pose[HIPS].translation.copy(hips.applyQuaternion(parentTurn).divideScalar(unit));
	});

	// Speed: how fast the foot on the ground goes back.
	let distance = 0, seconds = 0;
	for (let k = 1; k < times.length; k++) {
		const feet = ['L', 'R'].map((s) => at(`Bip01 ${s} Toe0`));
		const down = feet.reduce((a, b) => (worldPosition(idle, samples[k], a).y < worldPosition(idle, samples[k], b).y ? a : b));
		distance += worldPosition(idle, samples[k - 1], down).z - worldPosition(idle, samples[k], down).z;
		seconds += times[k] - times[k - 1];
	}
	write('walk', times, samples);
	console.log(`walk: feet do not slide at ${(distance / seconds).toFixed(2)} m/s`);
}

// ------------------------------------------------------------------------------------------------ jump

const FPS = 30;
const RUN_PUSH_OFF = 7 / 8;    // of the run: left toe on the ground, right knee forward, as the leap goes on
const LEAP_AT = 0.2, REACH_FROM = 0.4, REACH_AT = 0.8; // s; a jump of 0.9 m lasts 0.86 s
const REACH = 0.6;             // how far the legs get from the leap to standing
const smooth = (u) => { const x = Math.min(1, Math.max(0, u)); return x * x * (3 - 2 * x); };

function makeJump() {
	const push = pilotPose(run, run.end * RUN_PUSH_OFF);
	const stand = pilotPose(idle, 0);
	const top = pilotPose(leap, 0).map((bone, i) => (isArm(bones[i]) ? push[i] : bone));
	const reach = mix(top, stand, REACH);
	const times = [], samples = [];
	for (let f = 0; f <= Math.round(REACH_AT * FPS); f++) {
		const t = f / FPS;
		times.push(t);
		samples.push(mix(mix(push, top, smooth(t / LEAP_AT)), reach, smooth((t - REACH_FROM) / (REACH_AT - REACH_FROM))));
	}
	write('jump', times, samples);
	console.log(`jump: ${REACH_AT} s, ends reaching for the ground`);
}

function write(name, times, samples) {
	// idle's nodes, root first
	const nodes = idle.nodes.map((n) => ({ name: n.name, children: n.children }));
	const root = idle.nodes.findIndex((_, i) => idle.parent[i] === undefined);
	const order = [root, ...nodes.map((_, i) => i).filter((i) => i !== root)];
	const moved = new Map(order.map((old, i) => [old, i]));
	writeBoneGlb(path.join(DIR, `pilot/movement/${name}.glb`), order.map((i) => ({ name: nodes[i].name, children: (nodes[i].children || []).map((c) => moved.get(c)) })),
		times, samples.map((pose) => order.map((i) => pose[i])), name, GENERATOR);
}

makeWalk();
makeJump();
