// The streamed height grid: coarse heights first, level 0 chunks replacing them, one request per file, failures.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_SIZE, PAGE_AREA, chunkLevels, cutChunk, encodeChunk } from '../../client/js/3d/three/terrain/TerrainChunks.js';
import { HeightGrid, COARSE_LEVEL } from '../../client/js/3d/three/terrain/HeightGrid.js';

const OFFSET = -200;

/** A width x height grid of heights, its chunk files, and a HeightGrid reading them; files in `gone` fail. */
function setup(width, height, gone = []) {
	const world = new Float32Array(width * height);
	for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) world[z * width + x] = 40 * Math.sin(x / 37) + 0.1 * z;
	const levels = chunkLevels(width, height);
	const fetched = [];
	const arrived = [];
	const grid = new HeightGrid({ width, height, offset: OFFSET }, async (level, cx, cz) => {
		const name = `${level}_${cx}_${cz}`;
		fetched.push(name);
		if (gone.includes(name)) throw new Error('404');
		return encodeChunk(cutChunk(world, width, levels[level], cx, cz, new Float32Array(PAGE_AREA))).buffer;
	}, (cx, cz) => arrived.push(`${cx}_${cz}`));
	const worst = (x0, z0, x1, z1) => {
		let e = 0;
		for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) e = Math.max(e, Math.abs(grid.data[z * width + x] + OFFSET - world[z * width + x]));
		return e;
	};
	return { grid, world, levels, fetched, arrived, worst };
}

test('the coarse level gives heights everywhere, the grid edge past its last sample included', async () => {
	const { grid, fetched, worst } = setup(600, 520);
	await grid.loadCoarse();
	assert.ok(fetched.every((name) => name.startsWith(`${COARSE_LEVEL}_`)));
	assert.ok(worst(0, 0, 596, 516) < 0.5);
	assert.ok(worst(597, 0, 599, 519) < 4, 'the last coarse sample (596) held, as the terrain shader does');
	assert.equal(grid.isDetailed(0, 0), false);
});

test('a requested chunk replaces its samples, loads once and tells where it is', async () => {
	const { grid, fetched, arrived, worst } = setup(600, 520);
	const [a, b] = [grid.request(1, 2), grid.request(1, 2)];
	assert.equal(a, b);
	await a;
	assert.ok(worst(CHUNK_SIZE, 2 * CHUNK_SIZE, 2 * CHUNK_SIZE, 3 * CHUNK_SIZE) < 0.01, 'both edges too');
	assert.ok(grid.isDetailed(1, 2));
	assert.deepEqual(arrived, ['1_2']);
	await grid.request(1, 2);
	assert.equal(fetched.filter((name) => name === '0_1_2').length, 1);
});

test('all chunks together give the grid, and pages equal the cut ones before and after', async () => {
	const { grid, world, levels, worst } = setup(600, 520);
	const want = cutChunk(world, 600, levels[0], 1, 1, new Float32Array(PAGE_AREA));
	const off = () => grid.heightPage(1, 1, new Float32Array(PAGE_AREA)).reduce((e, h, i) => Math.max(e, Math.abs(h - want[i])), 0);
	await grid.request(1, 1);
	assert.ok(off() < 0.01, 'the border comes from the file, its neighbours are coarse');
	const all = [];
	for (let cz = 0; cz < grid.chunksZ; cz++) for (let cx = 0; cx < grid.chunksX; cx++) all.push(grid.request(cx, cz));
	await Promise.all(all);
	assert.equal(grid.missing, 0);
	assert.equal(grid.files.size, 0);
	assert.ok(worst(0, 0, 599, 519) < 0.01);
	assert.ok(off() < 0.01);
});

test('a chunk that fails keeps the coarse heights and nothing waits for it', async () => {
	const { grid, worst } = setup(600, 520, ['0_0_0']);
	await grid.request(0, 0);
	assert.ok(grid.isDetailed(0, 0));
	assert.ok(worst(0, 0, 100, 100) < 0.5);
});

test('the chunks near a position, none outside the grid', () => {
	const { grid } = setup(600, 520);
	const side = CHUNK_SIZE * 10;
	assert.deepEqual(grid.chunksNear(10, 100, 100, 50), [[0, 0]]);
	assert.deepEqual(grid.chunksNear(10, side, 100, 50), [[0, 0], [1, 0]]);
	assert.deepEqual(grid.chunksNear(10, -400, 100, 50), []);
});
