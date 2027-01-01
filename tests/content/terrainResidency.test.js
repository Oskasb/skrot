// Terrain page residency: the ancestor page table, pinned coarse levels, eviction, the distance-wanted chunks, and the
// ground pages with their finer level.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	MAX_CHUNK_LEVELS, PAGE_AREA, chunkLevels, cutChunk, levelCoords, samplePages,
	GROUND_BORDER, GROUND_PAGE_SIDE, GROUND_PAGE_BYTES, GROUND_RATIO, groundLevels, groundOrigin, cutGroundChunk, groundPageCoord, groundChunksTouching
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
	const W = 300, G = W * GROUND_RATIO; // height samples, ground texels
	const rgba = new Uint8Array(G * G * 4);
	for (let t = 0; t < G * G; t++) { rgba[t * 4] = (t % G) % 251; rgba[t * 4 + 1] = Math.floor(t / G) % 253; rgba[t * 4 + 2] = 7; }
	const levels = groundLevels(W, W), spacing = 10, texel = spacing / GROUND_RATIO;
	const out = new Uint8Array(GROUND_PAGE_BYTES);
	for (const level of [0, 1, 2]) {
		const size = texel * 2 ** level;
		for (const lx of [0, 3, 637, 639.9, 640, 1279.9, 1280, 2990]) {
			const cx = levelCoords(levels[level], spacing / 2, lx, 0).cx;
			cutGroundChunk(rgba, G, G, levels[level], cx, 0, out);
			const pc = groundPageCoord(lx, spacing, level, cx);
			assert.ok(pc >= 0.5 && pc <= GROUND_PAGE_SIDE - 0.5, `level ${level} x ${lx}: page coordinate ${pc} leaves the page`);
			// The texel under pc covers the position in the map (levels above 0 sample one map texel pair in 2^(level-1)).
			const got = out[Math.floor(pc) * 4], at = (lx - groundOrigin(spacing)) / texel;
			const texels = Array.from({ length: G }, (_, t) => t).filter((t) => t % 251 === got && Math.abs(t + 0.5 - at) <= 0.5 * size / texel + 2);
			assert.ok(texels.length > 0, `level ${level} x ${lx}: shows map texel ${got}, not one near ${at}`);
			if (level === 0) assert.equal(got, Math.min(G - 1, Math.floor(at)) % 251);
		}
	}
});

test('the ground above level 0 keeps a line one texel wide whole', () => {
	const W = 257, G = W * GROUND_RATIO;
	const levels = groundLevels(W, W), out = new Uint8Array(GROUND_PAGE_BYTES);
	for (const column of [200, 201]) {
		const rgba = new Uint8Array(G * G * 4);
		for (let z = 0; z < G; z++) rgba[(z * G + column) * 4 + 2] = 202;
		cutGroundChunk(rgba, G, G, levels[1], 0, 0, out);
		for (let j = 0; j < GROUND_PAGE_SIDE; j++) assert.equal(out[(j * GROUND_PAGE_SIDE + 100 + GROUND_BORDER) * 4 + 2], 202);
	}
});

test('an edited ground texel reaches exactly the pages that hold it', () => {
	const W = 513, G = W * GROUND_RATIO;
	const levels = groundLevels(W, W), out = new Uint8Array(GROUND_PAGE_BYTES);
	const rgba = new Uint8Array(G * G * 4);
	for (const [x, z] of [[0, 0], [254, 600], [255, 600], [256, 600], [257, 5], [258, 5], [513, 1026], [G - 1, G - 1]]) {
		rgba[(z * G + x) * 4 + 2] = 255;
		const touched = new Set(groundChunksTouching(levels, x, z, x, z).map((c) => `${c.level}_${c.cx}_${c.cz}`));
		for (const info of levels.slice(0, 2)) {
			for (let cz = 0; cz < info.chunksZ; cz++) for (let cx = 0; cx < info.chunksX; cx++) {
				const holds = cutGroundChunk(rgba, G, G, info, cx, cz, out).includes(255);
				assert.equal(touched.has(`${info.level}_${cx}_${cz}`), holds, `texel ${x}, ${z} and chunk ${info.level}_${cx}_${cz}`);
			}
		}
		rgba[(z * G + x) * 4 + 2] = 0;
	}
});

test('the ground pyramid is the height pyramid with one finer level, which loads only near the camera', () => {
	for (const [w, h] of [[2048, 2048], [1025, 1025], [300, 700]]) {
		const chunks = (levels) => levels.map((l) => [l.samplesX, l.samplesZ, l.chunksX, l.chunksZ]);
		assert.deepEqual(chunks(groundLevels(w, h)).slice(1), chunks(chunkLevels(w, h)));
	}
	const levels = groundLevels(2048, 2048), datasets = [{ levels, spacing: 5, fineRadius: 2.5 }];
	const wanted = (y) => wantedChunks([{ x: 0, z: 0, dataset: 0 }], datasets, { x: 9000, y, z: 9000 }, 1.5);
	const fine = wanted(20).filter((c) => c.level === 0);
	assert.ok(fine.length >= 16 && fine.length <= 36, `${fine.length} fine chunks`);
	assert.ok(wanted(20).length < 128, 'less than half of the page pool is wanted at once');
	assert.equal(wanted(1700).filter((c) => c.level === 0).length, 0);
});
