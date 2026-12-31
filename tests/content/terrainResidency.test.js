// Terrain page residency: the ancestor page table, pinned coarse levels, eviction, the distance-wanted chunks, and the
// ground pages cut along the height chunks.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	CHUNK_SIZE, MAX_CHUNK_LEVELS, PAGE_AREA, chunkLevels, cutChunk, samplePages,
	GROUND_PAGE_SIDE, GROUND_PAGE_BYTES, cutGroundChunk, groundPageCoord, groundChunksTouching
} from '../../client/js/3d/three/terrain/TerrainChunks.js';
import { PageResidency, wantedChunks, parentChunk, childRange } from '../../client/js/3d/three/terrain/TerrainResidency.js';

const decodeEntry = (e) => (e < 0 ? null : { page: Math.floor(e / MAX_CHUNK_LEVELS), level: e % MAX_CHUNK_LEVELS });

/** Every chunk of every level once, through childRange from the top: the parent/child relation covers the pyramid. */
function walk(levels) {
	const seen = new Set();
	const visit = (l, cx, cz) => {
		seen.add(`${l}_${cx}_${cz}`);
		if (l === 0) return;
		const [x0, x1, z0, z1] = childRange(levels, l, cx, cz);
		for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
			assert.deepEqual(parentChunk(levels, l - 1, x, z), [cx, cz], `parent of ${l - 1}_${x}_${z}`);
			visit(l - 1, x, z);
		}
	};
	visit(levels.length - 1, 0, 0);
	return seen;
}

test('parent and child chunks cover every pyramid exactly once, odd sizes included', () => {
	for (const [w, h] of [[2048, 2048], [2049, 2049], [1000, 600], [300, 300], [129, 129]]) {
		const levels = chunkLevels(w, h);
		const total = levels.reduce((n, l) => n + l.chunksX * l.chunksZ, 0);
		assert.equal(walk(levels).size, total, `${w}x${h}`);
	}
});

test('the page table answers each chunk with itself or its nearest loaded ancestor', () => {
	const levels = chunkLevels(2048, 2048);
	const r = new PageResidency(16, [{ levels }], 1);
	assert.equal(r.entry(0, 0, 5, 5), -1);
	r.loaded(0, 4, 0, 0, r.allocate().page); // the top
	const top = r.pageOf(0, 4, 0, 0);
	assert.deepEqual(decodeEntry(r.entry(0, 0, 15, 15)), { page: top, level: 4 });
	r.loaded(0, 2, 1, 1, r.allocate().page);
	const mid = r.pageOf(0, 2, 1, 1);
	// Level 0 chunks under level-2 chunk (1, 1) are level 0 chunks 4..7.
	assert.deepEqual(decodeEntry(r.entry(0, 0, 5, 6)), { page: mid, level: 2 });
	assert.deepEqual(decodeEntry(r.entry(0, 0, 3, 6)), { page: top, level: 4 });
	r.loaded(0, 0, 5, 6, r.allocate().page);
	assert.deepEqual(decodeEntry(r.entry(0, 0, 5, 6)), { page: r.pageOf(0, 0, 5, 6), level: 0 });
	// Releasing the middle chunk: its subtree falls back to the top, the loaded level-0 chunk keeps itself.
	r.release(mid);
	assert.deepEqual(decodeEntry(r.entry(0, 0, 4, 4)), { page: top, level: 4 });
	assert.equal(decodeEntry(r.entry(0, 0, 5, 6)).level, 0);
});

test('a full pool evicts the least recently wanted unpinned page that is not wanted now', () => {
	const levels = chunkLevels(1025, 1025); // 8, 4, 2, 1 chunks a side
	const r = new PageResidency(7, [{ levels }], 2);
	for (const c of r.pinnedChunks()) r.loaded(c.d, c.level, c.cx, c.cz, r.allocate().page);
	assert.equal(r.used(), 5); // 1 + 4 pinned
	const a = { d: 0, level: 0, cx: 0, cz: 0 }, b = { d: 0, level: 0, cx: 7, cz: 7 }, c = { d: 0, level: 0, cx: 3, cz: 3 };
	r.want([a, b]);
	r.loaded(0, 0, 0, 0, r.allocate().page);
	r.loaded(0, 0, 7, 7, r.allocate().page);
	r.want([b]); // a is no longer wanted
	r.want([b, c]);
	const { page, evicted } = r.allocate();
	assert.equal(evicted.cx, 0);
	r.loaded(0, 0, 3, 3, page);
	assert.equal(r.pageOf(0, 0, 0, 0), -1);
	// Everything left is pinned or wanted: nothing to evict.
	assert.equal(r.allocate().page, -1);
	// The evicted chunk's entry fell back to a pinned ancestor (level 2).
	assert.equal(decodeEntry(r.entry(0, 0, 0, 0)).level, 2);
});

test('wanted chunks follow the camera: fine levels near it, coarse ones further, nothing when high above', () => {
	const levels = chunkLevels(2048, 2048);
	const datasets = [{ levels, spacing: 10 }];
	const inst = [{ x: 0, z: 0, dataset: 0 }];
	const list = wantedChunks(inst, datasets, { x: 5000, y: 0, z: 5000 }, 1.5);
	assert.ok(list.length > 10 && list.length < 120, `${list.length} chunks`);
	assert.ok(list.some((c) => c.level === 0 && c.cx === 3 && c.cz === 3)); // 5000 m / 1280 m chunks
	assert.ok(!list.some((c) => c.level === 0 && c.cx === 10));
	for (let i = 1; i < list.length; i++) assert.ok(list[i].priority >= list[i - 1].priority);
	const high = wantedChunks(inst, datasets, { x: 5000, y: 3000, z: 5000 }, 1.5);
	assert.ok(!high.some((c) => c.level === 0), 'no level 0 from 3 km up');
	assert.ok(high.some((c) => c.level >= 2));
	// A second instance of the same dataset far away adds no duplicates.
	const two = wantedChunks([...inst, { x: 30720, z: 0, dataset: 0 }], datasets, { x: 5000, y: 0, z: 5000 }, 1.5);
	assert.equal(new Set(two.map((c) => `${c.level}_${c.cx}_${c.cz}`)).size, two.length);
});

test('residency streaming over a flight keeps every lookup answered and within the pool', () => {
	const w = 2048, levels = chunkLevels(w, w);
	const grid = new Float32Array(w * w).map((_, i) => (i % w) * 0.5 + Math.floor(i / w));
	const capacity = 120;
	const r = new PageResidency(capacity, [{ levels }], 2);
	const pages = new Float32Array(capacity * PAGE_AREA);
	const scratch = new Float32Array(PAGE_AREA);
	const load = (c, page) => { cutChunk(grid, w, levels[c.level], c.cx, c.cz, scratch); pages.set(scratch, page * PAGE_AREA); r.loaded(c.d, c.level, c.cx, c.cz, page); };
	for (const c of r.pinnedChunks()) load(c, r.allocate().page);
	for (let step = 0; step < 40; step++) {
		const cam = { x: 500 + step * 450, y: 100, z: 9000 };
		const missing = r.want(wantedChunks([{ x: 0, z: 0, dataset: 0 }], [{ levels, spacing: 10 }], cam, 1.5));
		for (const c of missing) {
			const { page } = r.allocate();
			if (page < 0) break;
			load(c, page);
		}
		// Every lookup has an answer and reads the right height wherever level 0 is loaded.
		for (const [x, z] of [[cam.x, cam.z], [cam.x + 2000, cam.z - 3000], [100, 100], [20000, 20000]]) {
			const h = samplePages(levels, 10, x, z, 0, (l, cx, cz) => r.entry(0, l, cx, cz), pages);
			assert.ok(Number.isFinite(h));
		}
		const u = Math.round(cam.x / 10), v = Math.round(cam.z / 10);
		assert.ok(Math.abs(samplePages(levels, 10, u * 10, v * 10, 0, (l, cx, cz) => r.entry(0, l, cx, cz), pages) - grid[v * w + u]) < 1e-3);
		assert.ok(r.used() <= capacity);
	}
});

test('ground pages hold the map texels the shader filters, at every level', () => {
	const W = 300, G = W * 2; // height samples, ground texels
	const rgba = new Uint8Array(G * G * 4);
	for (let t = 0; t < G * G; t++) { rgba[t * 4] = t % 251; rgba[t * 4 + 1] = Math.floor(t / G) % 253; rgba[t * 4 + 2] = 7; rgba[t * 4 + 3] = 255; }
	const levels = chunkLevels(W, W), spacing = 10, texel = spacing / 2;
	const out = new Uint8Array(GROUND_PAGE_BYTES);
	for (const level of [0, 1]) {
		for (const lx of [0, 3, 637, 1279.9, 1280, 2990]) {
			const u = Math.min(levels[level].samplesX - 1, lx / (spacing * 2 ** level));
			const cx = Math.min(Math.floor(u / CHUNK_SIZE), levels[level].chunksX - 1);
			cutGroundChunk(rgba, G, G, levels[level], cx, 0, out);
			const pc = groundPageCoord(lx, spacing, level, cx);
			assert.ok(pc >= 0.5 && pc <= GROUND_PAGE_SIDE - 0.5, `level ${level} x ${lx}: page coordinate ${pc} leaves the page`);
			// The texel under pc is the map texel whose centre is nearest below: level 0 texel t covers
			// [(t - 1), t] * texel... in level texels: t_l = floor((lx / texel + 0.5) / 2^l + 0.5) - 1 + 1.
			const tl = Math.floor((lx / texel + 0.5) / 2 ** level + 0.5);
			const mapTexel = Math.min(G - 1, Math.max(0, tl)) * 2 ** level;
			const i = Math.floor(pc);
			assert.equal(out[i * 4], rgba[Math.min(G - 1, mapTexel) * 4] , `level ${level} x ${lx}`);
		}
	}
	// A ground edit invalidates the chunks whose pages read it.
	const touched = groundChunksTouching(levels, 255, 0, 257, 3).filter((c) => c.level === 0).map((c) => c.cx);
	assert.ok(touched.includes(0) && touched.includes(1));
});
