// Terrain height chunks: the pyramid layout, the chunk cut and file format, the page lookup the terrain shader mirrors,
// and the chunk files on disk against their .r32 grids.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
	CHUNK_SIZE, PAGE_AREA, PAGE_SIDE, MAX_CHUNK_LEVELS, chunkLevels, chunkCount, cutChunk, chunksTouching, samplePages, encodeChunk, decodeChunk, chunkFileName, chunkFolder
} from '../../client/js/3d/three/terrain/TerrainChunks.js';
import zlib from 'node:zlib';
import { GROUND_PAGE_BYTES, groundLevels, cutGroundChunk, groundChunkFileName, groundChunkFolder } from '../../client/js/3d/three/terrain/TerrainChunks.js';
import { exportAll } from '../../tools/content/terrainChunks.js';
import { decodePng } from '../../tools/content/png.js';

/** A smooth test grid with a known value at every texel. */
function testGrid(w, h) {
	const g = new Float32Array(w * h);
	for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) g[z * w + x] = 100 * Math.sin(x * 0.05) * Math.cos(z * 0.03) + x * 0.1 - z * 0.2;
	return g;
}

/** Every chunk of a grid cut into one pages array, page index per (level, cx, cz). */
function allPages(grid, w, h) {
	const levels = chunkLevels(w, h);
	const pages = new Float32Array(chunkCount(levels) * PAGE_AREA);
	const index = new Map();
	const scratch = new Float32Array(PAGE_AREA);
	let n = 0;
	for (const info of levels) {
		for (let cz = 0; cz < info.chunksZ; cz++) for (let cx = 0; cx < info.chunksX; cx++) {
			cutChunk(grid, w, info, cx, cz, scratch);
			pages.set(scratch, n * PAGE_AREA);
			index.set(`${info.level}_${cx}_${cz}`, n++);
		}
	}
	const pageOf = (l, cx, cz) => (index.has(`${l}_${cx}_${cz}`) ? index.get(`${l}_${cx}_${cz}`) : -1);
	// Every chunk loaded: each answers for itself.
	return { levels, pages, pageOf, entryOf: (l, cx, cz) => pageOf(l, cx, cz) * MAX_CHUNK_LEVELS + l };
}

function bilinear(grid, w, h, u, v) {
	u = Math.min(w - 1, Math.max(0, u)); v = Math.min(h - 1, Math.max(0, v));
	const x0 = Math.min(w - 2, Math.floor(u)), z0 = Math.min(h - 2, Math.floor(v));
	const fu = u - x0, fv = v - z0;
	const a = grid[z0 * w + x0] + (grid[z0 * w + x0 + 1] - grid[z0 * w + x0]) * fu;
	const b = grid[(z0 + 1) * w + x0] + (grid[(z0 + 1) * w + x0 + 1] - grid[(z0 + 1) * w + x0]) * fu;
	return a + (b - a) * fv;
}

test('a 2048 grid is a 5 level pyramid of 341 chunks', () => {
	const levels = chunkLevels(2048, 2048);
	assert.deepEqual(levels.map((l) => l.chunksX), [16, 8, 4, 2, 1]);
	assert.deepEqual(levels.map((l) => l.samplesX), [2048, 1024, 512, 256, 128]);
	assert.equal(chunkCount(levels), 341);
	assert.equal(chunkLevels(1025, 513).at(-1).chunksX, 1);
	assert.equal(chunkLevels(1025, 513).at(-1).chunksZ, 1);
});

test('chunk files keep heights within half a quantisation step', () => {
	const page = new Float32Array(PAGE_AREA).map((_, i) => -200 + (i * 7919 % 2830));
	const out = new Float32Array(PAGE_AREA);
	assert.equal(decodeChunk(encodeChunk(page).buffer, out), true);
	const step = 2829 / 65535;
	for (let i = 0; i < PAGE_AREA; i++) assert.ok(Math.abs(out[i] - page[i]) <= step * 0.51 + 1e-3, `sample ${i}`);
	const flat = new Float32Array(PAGE_AREA).fill(12.5);
	decodeChunk(encodeChunk(flat).buffer, out);
	assert.equal(out[100], 12.5);
	assert.equal(decodeChunk(new ArrayBuffer(10), out), false);
});

test('page lookups at level 0 match bilinear filtering of the grid, borders and edges included', () => {
	for (const [w, h] of [[300, 300], [257, 129], [2048, 2048]]) {
		const grid = testGrid(w, h);
		const { levels, pages, entryOf } = allPages(grid, w, h);
		const spacing = 2.5;
		for (let k = 0; k < 4000; k++) {
			const u = ((k * 7.31) % (w + 4)) - 2, v = ((k * 3.77) % (h + 4)) - 2; // outside the grid too: clamped
			const got = samplePages(levels, spacing, u * spacing, v * spacing, 0, entryOf, pages);
			const want = bilinear(grid, w, h, u, v);
			assert.ok(Math.abs(got - want) < 1e-3, `${w}x${h} at ${u}, ${v}: ${got} vs ${want}`);
		}
		// Chunk edges: the last cell of a chunk and the first of the next.
		for (const u of [CHUNK_SIZE - 0.5, CHUNK_SIZE, CHUNK_SIZE + 0.5]) {
			if (u > w - 1) continue;
			assert.ok(Math.abs(samplePages(levels, spacing, u * spacing, 10 * spacing, 0, entryOf, pages) - bilinear(grid, w, h, u, 10)) < 1e-3);
		}
	}
});

test('coarse levels sample every 2^l-th texel; an entry naming an ancestor samples that level', () => {
	const w = 600, grid = testGrid(w, w);
	const { levels, pages, pageOf, entryOf } = allPages(grid, w, w);
	// Level 2 at a level-2 sample equals the grid texel there.
	assert.ok(Math.abs(samplePages(levels, 1, 40, 80, 2, entryOf, pages) - grid[80 * w + 40]) < 1e-4);
	const coarsest = levels.length - 1;
	const step = levels[coarsest].step;
	const top = (l, cx, cz) => pageOf(coarsest, 0, 0) * MAX_CHUNK_LEVELS + coarsest; // every chunk answered by the top
	assert.ok(Math.abs(samplePages(levels, 1, step * 3, step * 5, 0, top, pages) - grid[step * 5 * w + step * 3]) < 1e-4);
	assert.equal(samplePages(levels, 1, 10, 10, 0, () => -1, pages), 0);
});

test('chunksTouching lists every chunk that reads an edited texel', () => {
	const w = 1000, levels = chunkLevels(w, w);
	const rect = [250, 380, 262, 390];
	const touched = new Set(chunksTouching(levels, ...rect).map((c) => `${c.level}_${c.cx}_${c.cz}`));
	for (const info of levels) {
		for (let cz = 0; cz < info.chunksZ; cz++) for (let cx = 0; cx < info.chunksX; cx++) {
			// Which level-0 texels does this chunk read?
			let reads = false;
			for (let j = 0; j < PAGE_SIDE && !reads; j++) for (let i = 0; i < PAGE_SIDE && !reads; i++) {
				const sx = Math.min(info.samplesX - 1, Math.max(0, cx * CHUNK_SIZE - 1 + i)) * info.step;
				const sz = Math.min(info.samplesZ - 1, Math.max(0, cz * CHUNK_SIZE - 1 + j)) * info.step;
				reads = sx >= rect[0] && sx <= rect[2] && sz >= rect[1] && sz <= rect[3];
			}
			if (reads) assert.ok(touched.has(`${info.level}_${cx}_${cz}`), `missing ${info.level}_${cx}_${cz}`);
		}
	}
});

test('the streaming files on disk (height chunks, ground chunks, map tiles) are up to date with their sources', () => {
	for (const r of exportAll({ check: true })) {
		assert.equal(r.written + r.removed, 0, `${r.id} ${r.kind}: files out of date (npm run gen:terrain-chunks)`);
		assert.equal(r.descriptor, false, `${r.id} ${r.kind}: doc field out of date`);
	}
});

test('ground chunk files inflate to the ground pages cut from the main island ground map', () => {
	const root = path.resolve(import.meta.dirname, '../..');
	const file = path.join(root, 'data/assets/images/textures/terrainmap_w01_20.png');
	const img = decodePng(fs.readFileSync(file));
	const levels = groundLevels(2048, 2048);
	for (const [level, cx, cz] of [[0, 0, 0], [0, 19, 9], [1, 9, 4], [3, 3, 3], [5, 0, 0]]) {
		const bytes = zlib.inflateSync(fs.readFileSync(path.join(groundChunkFolder(file), groundChunkFileName(level, cx, cz))));
		assert.equal(bytes.length, GROUND_PAGE_BYTES);
		const want = cutGroundChunk(img.rgba, img.width, img.height, levels[level], cx, cz, new Uint8Array(GROUND_PAGE_BYTES));
		assert.ok(Buffer.from(want).equals(bytes), `ground chunk ${level}_${cx}_${cz}`);
	}
});

test('decoded level 0 chunks are within 5 cm of the main island grid', () => {
	const root = path.resolve(import.meta.dirname, '../..');
	const file = path.join(root, 'data/assets/terrain/heights_w01_20.r32');
	const bytes = fs.readFileSync(file);
	const grid = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
	const w = 2048, levels = chunkLevels(w, w), folder = chunkFolder(file);
	const out = new Float32Array(PAGE_AREA);
	let worst = 0;
	for (const [cx, cz] of [[0, 0], [7, 9], [15, 15]]) {
		const b = fs.readFileSync(path.join(folder, chunkFileName(0, cx, cz)));
		assert.equal(decodeChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), out), true);
		const want = cutChunk(grid, w, levels[0], cx, cz, new Float32Array(PAGE_AREA));
		for (let i = 0; i < PAGE_AREA; i++) worst = Math.max(worst, Math.abs(out[i] - want[i]));
	}
	assert.ok(worst < 0.05, `worst ${worst} m`);
});
