// Cuts openings in a model: what is inside a box goes, triangles across its sides are split there.

import fs from 'node:fs';
import { Matrix4 } from '../../../libs/three/math/Matrix4.js';
import { Quaternion } from '../../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { findFile } from './shipMesh.mjs';

const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** Writes a copy of a model of one mesh. boxes: [[lowest corner, highest corner], ...] in the vehicle's axes. */
export function cutModel(from, to, boxes) {
	const source = findFile(`${from}.glb`), file = fs.readFileSync(source);
	const length = file.readUInt32LE(12);
	const json = JSON.parse(file.toString('utf8', 20, 20 + length)), bin = file.subarray(28 + length);
	if (json.meshes.length !== 1 || json.meshes[0].primitives.length !== 1) throw new Error(`${from}: one mesh of one primitive expected`);
	const node = json.nodes.find((n) => n.mesh === 0), primitive = json.meshes[0].primitives[0];
	const matrix = new Matrix4().compose(new Vector3(...(node.translation || [0, 0, 0])), new Quaternion(...(node.rotation || [0, 0, 0, 1])), new Vector3(...(node.scale || [1, 1, 1])));
	const names = Object.keys(primitive.attributes);
	const read = (index) => {
		const a = json.accessors[index], view = json.bufferViews[a.bufferView], Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
		if (!Type || view.byteStride) throw new Error(`${from}: accessor ${index} is not read`);
		const offset = (view.byteOffset || 0) + (a.byteOffset || 0);
		return [...new Type(new Uint8Array(bin.subarray(offset, offset + a.count * SIZES[a.type] * Type.BYTES_PER_ELEMENT)).buffer)];
	};
	const sizes = names.map((name) => SIZES[json.accessors[primitive.attributes[name]].type]);
	const data = names.map((name) => read(primitive.attributes[name]));
	const P = names.indexOf('POSITION');

	// A corner: its place in the vehicle and its attributes, or the vertex it still is.
	const corner = (i) => { const values = data.map((d, k) => d.slice(i * sizes[k], (i + 1) * sizes[k])); return { i, at: new Vector3(...values[P]).applyMatrix4(matrix).toArray(), values }; };
	const between = (p, q, f) => ({ i: -1, at: p.at.map((v, k) => v + (q.at[k] - v) * f), values: p.values.map((d, k) => d.map((v, n) => v + (q.values[k][n] - v) * f)) });
	const split = (ring, axis, at, sign) => { // the parts of a ring on either side of a plane; inside: where sign * (x - at) < 0
		const inside = [], outside = [];
		ring.forEach((p, n) => {
			const q = ring[(n + 1) % ring.length], dp = sign * (p.at[axis] - at), dq = sign * (q.at[axis] - at);
			(dp < 0 ? inside : outside).push(p);
			if ((dp < 0) !== (dq < 0)) { const m = between(p, q, dp / (dp - dq)); inside.push(m); outside.push(m); }
		});
		return [inside, outside];
	};

	const index = [];
	const keep = (ring) => {
		const ids = ring.map((c) => {
			if (c.i < 0) { c.i = data[P].length / 3; c.values.forEach((d, k) => data[k].push(...d)); }
			return c.i;
		});
		for (let n = 2; n < ids.length; n++) index.push(ids[0], ids[n - 1], ids[n]);
	};
	const old = read(primitive.indices);
	let cut = 0;
	for (let t = 0; t < old.length; t += 3) {
		let rings = [[corner(old[t]), corner(old[t + 1]), corner(old[t + 2])]], touched = false;
		for (const [lo, hi] of boxes) {
			const next = [];
			for (const ring of rings) {
				let inside = ring;
				const rest = [];
				for (let axis = 0; axis < 3 && inside.length; axis++) for (const [at, sign] of [[lo[axis], -1], [hi[axis], 1]]) {
					if (!inside.length) break;
					const [a, b] = split(inside, axis, at, sign);
					inside = a;
					if (b.length > 2) rest.push(b);
				}
				if (inside.length > 2) { touched = true; next.push(...rest); } else next.push(ring);
			}
			rings = next;
		}
		if (touched) cut++;
		rings.forEach(keep);
	}
	if (!cut) throw new Error(`${from}: nothing to cut in ${JSON.stringify(boxes)}`);

	const count = data[P].length / 3, buffers = [], views = [], accessors = [];
	let offset = 0;
	const add = (array, type, componentType, target, more = {}) => {
		const bytes = Buffer.from(array.buffer), padded = Buffer.concat([bytes, Buffer.alloc((4 - bytes.length % 4) % 4)]);
		views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
		accessors.push({ bufferView: views.length - 1, componentType, count: array.length / SIZES[type], type, ...more });
		buffers.push(padded);
		offset += padded.length;
		return accessors.length - 1;
	};
	names.forEach((name, k) => {
		const more = {};
		if (k === P) { more.min = [0, 1, 2].map((n) => Infinity); more.max = more.min.map(() => -Infinity); new Float32Array(data[P]).forEach((v, n) => { more.min[n % 3] = Math.min(more.min[n % 3], v); more.max[n % 3] = Math.max(more.max[n % 3], v); }); }
		primitive.attributes[name] = add(new Float32Array(data[k]), `VEC${sizes[k]}`, 5126, 34962, more);
	});
	primitive.indices = add(count > 65535 ? new Uint32Array(index) : new Uint16Array(index), 'SCALAR', count > 65535 ? 5125 : 5123, 34963);
	Object.assign(json, { accessors, bufferViews: views, buffers: [{ byteLength: offset }] });
	let text = JSON.stringify(json);
	text += ' '.repeat((4 - Buffer.byteLength(text) % 4) % 4);
	const chunk = (type, body) => { const head = Buffer.alloc(8); head.writeUInt32LE(body.length, 0); head.write(type, 4, 'latin1'); return [head, body]; };
	const body = Buffer.concat([...chunk('JSON', Buffer.from(text)), ...chunk('BIN\0', Buffer.concat(buffers))]);
	const header = Buffer.alloc(12);
	header.write('glTF', 0, 'latin1');
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(12 + body.length, 8);
	fs.writeFileSync(source.replace(`${from}.glb`, `${to}.glb`), Buffer.concat([header, body]));
	console.log(`${to}: ${cut} triangles of ${from} cut, ${old.length / 3} -> ${index.length / 3}`);
}
