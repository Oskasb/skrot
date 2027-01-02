// Simpler versions (LODs) of buildings: choosing one, generating one, and the pooled shapes that draw them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { distanceForScreenSize, lodLevelFor, screenSize } from '../../client/js/game/world/lod/PropLod.js';
import { generateLod } from '../../tools/props/lodGenerate.js';

test('a version takes over below its size on screen and gives way a little above it', () => {
	const lods = [{ screen_size: 0.1 }, { screen_size: 0.05 }];
	assert.equal(lodLevelFor(null, 0.001), 0);
	assert.equal(lodLevelFor(lods, 0.11), 0);
	assert.equal(lodLevelFor(lods, 0.09), 1);
	assert.equal(lodLevelFor(lods, 0.04), 2);
	assert.equal(lodLevelFor(lods, 0.105, 1), 1, 'stays just above the limit');
	assert.equal(lodLevelFor(lods, 0.12, 1), 0);
	assert.equal(lodLevelFor(lods, 0.052, 2), 2);
	assert.equal(lodLevelFor(lods, 0.06, 2), 1);
});

test('size on screen and its distance are each other\'s inverse', () => {
	const distance = distanceForScreenSize(40, 0.1, 45);
	assert.ok(Math.abs(screenSize(40, distance, 45) - 0.1) < 1e-12);
	assert.ok(screenSize(40, distance, 20) > 0.1, 'zooming in makes it larger');
});

test('boxes side by side become one that covers the same space', () => {
	const box = (x) => ({ batched: 'batched_box_stone', model: 'box_stone', pos: [x, 5, 0], rot: [0, 0, 0], scale: [10, 10, 10] });
	const shapes = generateLod([box(-10), box(0), box(10)], 'structure');
	assert.equal(shapes.length, 1);
	assert.deepEqual(shapes[0].pos, [0, 5, 0]);
	assert.deepEqual(shapes[0].scale, [30, 10, 10]);
	assert.match(shapes[0].batched, /^batched_proxy_/);
});

// ---- BatchedShape with documents and batches that arrive when the test says so

const pending = [];
const batch = {
	live: new Set(),
	call: {
		activateBatchInstance(model) {
			const instance = { model, call: { transformObj() {} } };
			batch.live.add(instance);
			return instance;
		},
		deactivateBatchInstance: (instance) => assert.ok(batch.live.delete(instance), 'removed once'),
	},
};
const pool = [];
let BatchedShape;
globalThis.lodTest = {
	jsonAsset: (name, callback) => pending.push({ name, arrive: () => callback({ batch: 'batch', model: `model of ${name}` }) }),
	loadBatchGeometry: (name, callback) => callback(batch),
	poolFetch: () => pool.shift() || new BatchedShape(),
	poolReturn: (shape) => { assert.ok(!pool.includes(shape)); pool.push(shape); },
};
const stub = (names) => `data:text/javascript,${names.map((n) => `export const ${n} = (...a) => globalThis.lodTest.${n}(...a);`).join('')}`;
const stubs = {
	'LatestAsset.js': new URL('../../client/js/application/load/LatestAsset.js', import.meta.url).href,
	'AssetUtils.js': stub(['jsonAsset']),
	'BatchGeometries.js': stub(['loadBatchGeometry']),
	'PoolUtils.js': stub(['poolFetch', 'poolReturn']),
	'PhysicsUtils.js': stub(['bodyTransformToObj3d']),
	'ENUMS.js': 'data:text/javascript,export const ENUMS = {};',
	'evt.js': 'data:text/javascript,export const evt = {};',
};
const hooks = registerHooks({
	resolve(specifier, context, next) {
		const url = context.parentURL?.endsWith('/BatchedShape.js') && stubs[specifier.split('/').pop()];
		return url ? { url, shortCircuit: true } : next(specifier, context);
	},
});
const module = await import('../../client/js/game/world/sites/BatchedShape.js');
hooks.deregister();
BatchedShape = module.BatchedShape;
const { Object3D } = await import('../../libs/three/core/Object3D.js');

const models = () => [...batch.live].map((i) => i.model).sort();
const arrive = (name) => pending.filter((p) => p.name === name).forEach((p) => p.arrive());

test('a pooled shape shows only what it was last asked for, whenever its documents arrive', () => {
	const at = new Object3D();
	const first = module.initBatchedShape('a', at);
	first.call.closeShape(); // before a arrived
	const second = module.initBatchedShape('b', at);
	assert.equal(second, first, 'reused');
	arrive('b');
	assert.deepEqual(models(), ['model of b']);
	arrive('a');
	assert.deepEqual(models(), ['model of b'], 'the late one is not drawn');
	assert.equal(pool.length, 0, 'and the shape stays in use');

	second.call.closeShape();
	assert.deepEqual(models(), []);
	module.initBatchedShape('a', at);
	assert.deepEqual(models(), ['model of a'], 'known by now');
	arrive('a'); // the document was edited
	assert.deepEqual(models(), ['model of a']);
	assert.equal(pool.length, 0);
});

test('every building ends in a single shape', () => {
	const dir = new URL('../../data/json/assets/world/buildings/', import.meta.url);
	const files = readdirSync(dir, { recursive: true }).filter((f) => /(^|[\\/])building_[^\\/]*\.json$/.test(f) && !f.includes('__'));
	assert.ok(files.length > 10);
	for (const file of files) {
		const { id, lods } = JSON.parse(readFileSync(new URL(file.replace(/\\/g, '/'), dir), 'utf8')).data;
		assert.equal(lods?.at(-1).shapes.length, 1, id);
		assert.ok(lods.every((lod, i) => i === 0 || lod.screen_size < lods[i - 1].screen_size), `${id}: the finest first`);
	}
});

test('a large building of the city has a version between its structures and a few boxes', async () => {
	const { cityBuildings } = await import('../../tools/content/props/cityBuildings.mjs');
	const { buildingShapes, data } = await import('../../tools/content/props/propDocs.mjs');
	const large = cityBuildings().filter((id) => buildingShapes(id).full >= 60);
	assert.ok(large.length >= 9);
	for (const id of large) {
		const { full, shapes } = buildingShapes(id);
		const [near] = data(id).lods;
		assert.equal(near.shapes.length, shapes.length, `${id}: as its structures' simpler versions, run tools/content/props/nearLods.mjs`);
		assert.ok(near.shapes.length < full * 0.6, id);
		assert.ok(near.screen_size > 0.5, `${id}: full detail is for close by`);
	}
});
