// Painted runways and roads (tools/terrain): patterns in the ground map's blue channel.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SURFACE_DEFAULTS, paveSurface, surfacePattern } from '../../tools/terrain/surfaces.js';
import { paveGround, sampleRoad } from '../../tools/terrain/roads.js';

const WHITE = 225.4; // the shader's white tile starts here
const runway = (width, length, more = {}) => ({ ...SURFACE_DEFAULTS, x0: 20, z0: 10, x1: 19 + width, z1: 9 + length, ...more });

test('runway markings are symmetrical, and inside the runway, at any width', () => {
	for (const W of [12, 15, 18, 24, 31, 34, 58]) {
		const { L, get } = surfacePattern(runway(W, 700, { designators: ['8', '8'], overrun: [40, 40], centerline: false }));
		for (let s = 0; s < L; s++) {
			const row = Array.from({ length: W }, (_, a) => get(a, s));
			// 193.1 up is the asphalt tile.
			assert.ok(row.every((v) => v >= 194), `width ${W} row ${s} has a hole`);
			if (!row.includes(243)) assert.deepEqual(row, row.slice().reverse(), `width ${W} row ${s}`);
		}
		assert.ok(Array.from({ length: L }, (_, s) => get(2, s)).filter((v) => v === 232).length >= 24, `width ${W}: threshold bars at both ends`);
	}
});

test('a widened pad stays within its margin and crossings are left alone', () => {
	const side = 128, data = new Uint8Array(side * side * 4);
	paveSurface(runway(18, 100, { overrun: [20, 20], padWiden: 3, shoulder: 5, crossings: [[50, 59]] }), data, side, 0, 0, side - 1, side - 1);
	const blue = (x, z) => data[(z * side + x) * 4 + 2];
	assert.ok(blue(17, 12) >= 202 && blue(40, 12) >= 202);
	assert.equal(blue(16, 12), 0);
	assert.equal(blue(15, 45), 172); // the shoulder
	assert.equal(blue(14, 45), 0);
	for (let x = 0; x < side; x++) assert.equal(blue(x, 55), 0);
});

test('a road centre line is unbroken in every direction', () => {
	const side = 200, texel = 2.5;
	for (const angle of [0, 7, 20, 33, 45, 62, 90]) {
		const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
		const nodes = [-200, 0, 200].map((d) => [251.1 + c * d, 0, 249.3 + s * d]);
		const data = new Uint8Array(side * side * 4);
		paveGround({ width: 12, shoulder: 0, paved: 202, centerline: true, nodes }, sampleRoad(nodes), data, side, texel, 0, 0, side - 1, side - 1);
		const filtered = (x, z) => {
			const u = x / texel - 0.5, v = z / texel - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
			const at = (a, b) => data[(b * side + a) * 4 + 2];
			return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
		};
		for (let d = -150; d < 150; d += 0.4) {
			let width = 0;
			for (let o = -5; o <= 5; o += 0.1) if (filtered(251.1 + c * d - s * o, 249.3 + s * d + c * o) >= WHITE) width += 0.1;
			assert.ok(width > 0.3 && width < 3.5, `angle ${angle}: ${width.toFixed(1)} m wide at ${d.toFixed(1)}`);
		}
	}
});
