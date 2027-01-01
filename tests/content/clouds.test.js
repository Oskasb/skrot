// Where clouds are (CloudField.js), what they are made of (CloudShapes.js), and the documents the environment tool edits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudsAround } from '../../client/js/3d/three/environment/CloudField.js';
import { cloudShapes } from '../../client/js/3d/three/environment/CloudShapes.js';

const WORLD = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data/json/assets/world');
const LAYER = { kind: 'cumulus', elevation: 1500, spread: 500, coverage: 0.5, spacing: 2000, clustering: 0.5, cluster_size: 9000, size: [300, 1000], opacity: 1 };

function around(layer, x, z, range, drift = [0, 0]) {
	const out = [];
	cloudsAround(layer, 0, x, z, range, drift, (...cloud) => out.push(cloud));
	return out;
}
const key = (cloud) => cloud.map((v) => v.toFixed(3)).join();

test('a cloud stays the same wherever the camera is', () => {
	const near = (list) => list.filter(([x, , z]) => Math.hypot(x - 5000, z) < 8000).map(key).sort();
	const a = near(around(LAYER, 0, 0, 20000)), b = near(around(LAYER, 9000, -3000, 20000));
	assert.ok(a.length > 5);
	assert.deepEqual(a, b);
});

test('coverage goes from a clear sky to one without gaps, and only adds clouds', () => {
	const count = (coverage) => around({ ...LAYER, coverage }, 0, 0, 20000).length;
	const full = Math.PI * 10 ** 2; // places of 2 km in 20 km around
	assert.equal(count(0), 0);
	assert.ok(Math.abs(count(1) - full) < full * 0.1, `${count(1)} of ${full}`);
	const counts = [0.1, 0.3, 0.5, 0.7, 0.9].map(count);
	assert.deepEqual(counts, [...counts].sort((a, b) => a - b));
});

test('the wind moves clouds without changing them', () => {
	const still = around(LAYER, 0, 0, 10000), blown = around(LAYER, 700, -300, 10000, [700, -300]);
	assert.deepEqual(blown.map(([x, y, z, ...rest]) => key([x - 700, y, z + 300, ...rest])), still.map(key));
});

test('clouds have the height, size and kind of their layer', () => {
	for (const kind of ['cumulus', 'stratus']) {
		for (const [, y, , size, , shape, opacity] of around({ ...LAYER, kind }, 0, 0, 20000)) {
			assert.ok(y >= 1500 && y <= 2000 && size > 149 && size <= 1000 && opacity > 0 && opacity <= 1);
			assert.equal(cloudShapes[shape].kind, kind);
		}
	}
});

test('the puffs of a shape fit in its sphere', () => {
	for (const { puffs } of cloudShapes) {
		for (const p of puffs) assert.ok(Math.hypot(p.x, p.y, p.z) + p.radius < 1.0001 && p.height >= 0 && p.height <= 1);
	}
});

test('every environment has a sun, ambient and fog colour, and clouds that exist', () => {
	const read = (...parts) => JSON.parse(fs.readFileSync(path.join(WORLD, ...parts), 'utf8')).data;
	for (const id of read('environment', 'environments.json').items) {
		const environment = read('environment/environments', `${id}.json`);
		const parts = environment.configs.map((part) => read('environment/environments', id, `${part}.json`).entry_id);
		assert.deepEqual([...parts].sort(), ['ambient', 'fog', 'sun'], id);
		if (environment.clouds) assert.ok(fs.existsSync(path.join(WORLD, 'sky', `${environment.clouds}.json`)), id);
	}
});
