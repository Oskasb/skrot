// Skeleton poses and animations as .glb: reading the files the character clips come from, and writing such files.
// Bones only. A rig is {nodes, parent, channels, end}; a pose is a {translation, rotation, scale} (three.js) per node.

import fs from 'node:fs';
import { Matrix4, Quaternion, Vector3 } from 'three';

const SIZE = { SCALAR: 1, VEC3: 3, VEC4: 4 };
const STILL = 1e-5;

export function readRig(file) {
	const b = fs.readFileSync(file);
	const jsonLength = b.readUInt32LE(12);
	const json = JSON.parse(b.toString('utf8', 20, 20 + jsonLength));
	const bin = b.subarray(28 + jsonLength);
	const parent = [];
	json.nodes.forEach((node, i) => (node.children || []).forEach((c) => { parent[c] = i; }));

	const read = (index) => {
		const a = json.accessors[index], view = json.bufferViews[a.bufferView], n = SIZE[a.type];
		const start = (view.byteOffset || 0) + (a.byteOffset || 0), stride = view.byteStride || n * 4;
		return Array.from({ length: a.count }, (_, k) => Array.from({ length: n }, (__, c) => bin.readFloatLE(start + k * stride + c * 4)));
	};
	const anim = (json.animations || [])[0];
	const channels = (anim ? anim.channels : []).map(({ sampler, target }) => ({
		node: target.node, path: target.path, times: read(anim.samplers[sampler].input).map(([t]) => t), values: read(anim.samplers[sampler].output),
	}));
	return { nodes: json.nodes, parent, channels, end: Math.max(0, ...channels.map((c) => c.times[c.times.length - 1])) };
}

export const boneIndex = (rig, name) => rig.nodes.findIndex((n) => n.name === name);

/** The pose of a rig at a time (seconds) of its animation. */
export function poseAt(rig, time) {
	const pose = rig.nodes.map((n) => ({
		translation: new Vector3(...(n.translation || [0, 0, 0])),
		rotation: new Quaternion(...(n.rotation || [0, 0, 0, 1])),
		scale: new Vector3(...(n.scale || [1, 1, 1])),
	}));
	for (const { node, path, times, values } of rig.channels) {
		let k = times.findIndex((t) => t >= time);
		if (k < 0) k = times.length - 1;
		const a = Math.max(0, k - 1);
		const u = k === a ? 0 : Math.min(1, Math.max(0, (time - times[a]) / (times[k] - times[a])));
		if (path === 'rotation') pose[node].rotation.set(...values[a]).normalize().slerp(new Quaternion(...values[k]).normalize(), u);
		else pose[node][path].set(...values[a]).lerp(new Vector3(...values[k]), u);
	}
	return pose;
}

/** World matrix of a node in a pose. */
export function worldMatrix(rig, pose, index) {
	const { translation, rotation, scale } = pose[index];
	const local = new Matrix4().compose(translation, rotation, scale);
	return rig.parent[index] === undefined ? local : local.premultiply(worldMatrix(rig, pose, rig.parent[index]));
}

export const worldPosition = (rig, pose, index) => new Vector3().setFromMatrixPosition(worldMatrix(rig, pose, index));

export function worldRotation(rig, pose, index) {
	const q = pose[index].rotation.clone();
	return rig.parent[index] === undefined ? q : q.premultiply(worldRotation(rig, pose, rig.parent[index]));
}

/**
 * Write bones with their pose in the first sample, and one animation when they move.
 * @param nodes  [{name, children}], the first one is the root
 * @param times  seconds of the samples
 * @param samples  a pose per time
 */
export function writeBoneGlb(file, nodes, times, samples, clipName, generator) {
	const out = {
		asset: { version: '2.0', generator: `skrot ${generator}` },
		scene: 0, scenes: [{ nodes: [0] }],
		nodes: nodes.map(({ name, children }, i) => ({
			name, ...(children && children.length ? { children } : {}),
			translation: samples[0][i].translation.toArray(), rotation: samples[0][i].rotation.toArray(), scale: samples[0][i].scale.toArray(),
		})),
		accessors: [], bufferViews: [], buffers: [],
	};
	const chunks = [];
	let length = 0;
	const addAccessor = (values, type) => {
		const bytes = Buffer.from(new Float32Array(values).buffer);
		out.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
		chunks.push(bytes);
		length += bytes.length;
		const accessor = { bufferView: out.bufferViews.length - 1, componentType: 5126, count: values.length / SIZE[type], type };
		if (type === 'SCALAR') { accessor.min = [values[0]]; accessor.max = [values[values.length - 1]]; }
		out.accessors.push(accessor);
		return out.accessors.length - 1;
	};

	const channels = [], samplers = [];
	let input = null;
	for (let i = 0; i < nodes.length; i++) {
		for (const [path, type] of [['translation', 'VEC3'], ['rotation', 'VEC4']]) {
			const values = samples.map((pose) => pose[i][path].toArray());
			// The short way round between neighbouring keys.
			if (path === 'rotation') {
				for (let k = 1; k < values.length; k++) {
					if (values[k].reduce((sum, v, c) => sum + v * values[k - 1][c], 0) < 0) values[k] = values[k].map((v) => -v);
				}
			}
			if (values.every((v) => v.every((x, c) => Math.abs(x - values[0][c]) <= STILL))) continue;
			input ??= addAccessor(times, 'SCALAR');
			samplers.push({ input, output: addAccessor(values.flat(), type), interpolation: 'LINEAR' });
			channels.push({ sampler: samplers.length - 1, target: { node: i, path } });
		}
	}
	if (channels.length) out.animations = [{ name: clipName, channels, samplers }];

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
	fs.writeFileSync(file, Buffer.concat([head, body]));
	return channels.length > 0;
}
