#!/usr/bin/env node
// Turn a glb about the model's vertical axis (Y) by rotating its top transforms about the origin.
//
//   node tools/import/rotate-glb.mjs --yaw 180 [--nodes Root_Node,...] <file.glb> [more.glb ...]
//
// Each named node (default: the scene's root nodes) gets q' = R * q and t' = R * t, with R the yaw: the node and
// everything below it turn about the model origin, while the vertex data, skins and inverse bind matrices stay as
// they are. For a skinned rig name the skeleton's root joint (e.g. Root_Node), not the armature: skrot moves the
// armature's children into the instance and drops the armature's own transform, and the skinned mesh follows its
// joints. The file is rewritten in place (JSON chunk only; the binary chunk is copied).

import fs from 'node:fs';

function args() {
	const a = process.argv.slice(2), o = { files: [] };
	for (let i = 0; i < a.length; i++) {
		if (a[i] === '--yaw') o.yaw = Number(a[++i]);
		else if (a[i] === '--nodes') o.nodes = a[++i].split(',');
		else o.files.push(a[i]);
	}
	if (!isFinite(o.yaw) || !o.files.length) {
		console.error('usage: rotate-glb.mjs --yaw <degrees> [--nodes a,b] <file.glb> ...');
		process.exit(1);
	}
	return o;
}

/** Hamilton product a * b of [x, y, z, w] quaternions. */
function qmul(a, b) {
	const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
	return [
		aw * bx + ax * bw + ay * bz - az * by,
		aw * by - ax * bz + ay * bw + az * bx,
		aw * bz + ax * by - ay * bx + az * bw,
		aw * bw - ax * bx - ay * by - az * bz,
	];
}

const o = args();
const half = (o.yaw * Math.PI) / 360;
const R = [0, Math.sin(half), 0, Math.cos(half)];
const clean = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
const rotY = ([x, y, z]) => {
	const c = Math.cos(2 * half), s = Math.sin(2 * half);
	return [clean(x * c + z * s), y, clean(-x * s + z * c)];
};

for (const file of o.files) {
	const buf = fs.readFileSync(file);
	if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error(`${file}: not a glb`);
	const jsonLen = buf.readUInt32LE(12);
	const gltf = JSON.parse(buf.slice(20, 20 + jsonLen).toString());
	const rest = buf.slice(20 + jsonLen); // the BIN chunk (header included), unchanged
	const targets = o.nodes
		? o.nodes.map((name) => {
			const i = gltf.nodes.findIndex((n) => n.name === name);
			if (i < 0) throw new Error(`${file}: no node named ${name}`);
			return i;
		})
		: gltf.scenes[gltf.scene || 0].nodes;
	for (const i of targets) {
		const node = gltf.nodes[i];
		if (node.matrix) throw new Error(`${file}: node ${node.name} uses a matrix; only TRS nodes are supported`);
		node.rotation = qmul(R, node.rotation || [0, 0, 0, 1]).map(clean);
		if (node.translation) node.translation = rotY(node.translation);
		console.log(`${file}: ${node.name} rotation ${JSON.stringify(node.rotation.map((v) => +v.toFixed(4)))}` +
			(node.translation ? ` translation ${JSON.stringify(node.translation.map((v) => +v.toFixed(3)))}` : ''));
	}
	let json = Buffer.from(JSON.stringify(gltf));
	json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
	const header = Buffer.alloc(12), jh = Buffer.alloc(8);
	header.write('glTF', 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + json.length + rest.length, 8);
	jh.writeUInt32LE(json.length, 0); jh.write('JSON', 4);
	fs.writeFileSync(file, Buffer.concat([header, jh, json, rest]));
}
