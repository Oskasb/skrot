import {ClampToEdgeWrapping, DataArrayTexture, LinearFilter, RGBAFormat, UnsignedByteType, Vector4} from "../../../../../libs/three/Three.Core.js";
import {ceil, clamp, exp2, float, floor, instancedArray, int, max, min, mix, select, texture, uniformArray, vec2, vec4} from "three/tsl";
import {
    CHUNK_BORDER, CHUNK_SIZE, MAX_CHUNK_LEVELS, PAGE_AREA, PAGE_SIDE,
    GROUND_BORDER, GROUND_CHUNK, GROUND_PAGE_BYTES, GROUND_PAGE_SIDE, GROUND_RATIO,
    chunkCount, chunkFileName, chunkFolder, chunkLevels, chunksTouching, cutChunk, cutGroundChunk, decodeChunk, groundChunksTouching,
    groundChunkFileName, groundPageCoord, levelCoords as levelCoordsCpu
} from "./TerrainChunks.js";
import {PageResidency, wantedChunks} from "./TerrainResidency.js";
import {MAX_TERRAIN_DATASETS} from "./TerrainInstances.js";
import {renderConfig} from "../RenderConfig.js";
import {beginLoad, currentScope, streamScope} from "../../../application/load/LoadTracker.js";

// Terrain pages: the GPU pool the terrain draws its heights and ground from. Each terrain dataset is a pyramid of
// chunks (TerrainChunks.js); a chunk in the pool is a page: PAGE_SIDE^2 heights (m) in a storage buffer and a
// GROUND_PAGE_SIDE^2 RGBA ground tile in a layer of a texture array, both at the same page index. TerrainResidency
// decides which chunks hold pages and keeps the page table (every chunk -> the loaded chunk that answers for it).
//
// The pool streams: the coarsest config_render terrainLod.pinnedLevels levels of every dataset load first and stay;
// the rest follow the camera (streamPages, each frame): chunks within terrainLod.streamRadius chunk sides of it, level
// by level, nearest first, a few per frame; a full pool evicts the least recently wanted page.
//
// Sources (setPageSource): pages are cut from grids in memory or fetched from chunk files. In the game the heights are
// cut from the full grid the CPU keeps for terrainAt, the sites and physics (built from the level 0 chunk files,
// loadChunkGrid), and the ground pages are fetched from the ground chunk files; groundAt reads the loaded ground pages.
// The terrain tool cuts both from the files it edits.
//
// Uniforms per dataset: vec4(spacing, levels, extent, width); per dataset and level: vec4(table base, chunks across,
// samples across, samples down).

const MAX_POOL_PAGES = 256;  // the ground pages are one texture array: WebGPU's default array layer limit
const TABLE_CAPACITY = MAX_TERRAIN_DATASETS * chunkCount(chunkLevels(2 ** (MAX_CHUNK_LEVELS - 1) * CHUNK_SIZE + 1, 2 ** (MAX_CHUNK_LEVELS - 1) * CHUNK_SIZE + 1));
const CHUNK_FETCHES = 12;    // chunk files in flight at once
const LOADS_PER_FRAME = 6;   // chunk loads started per frame
const WANT_INTERVAL = 0.25;  // s between wanted-set updates

const datasetInfo = uniformArray(Array.from({ length: MAX_TERRAIN_DATASETS }, () => new Vector4(10, 1, 20480, 2048)), 'vec4');
const levelInfo = uniformArray(Array.from({ length: MAX_TERRAIN_DATASETS * MAX_CHUNK_LEVELS }, () => new Vector4(0, 1, 2, 2)), 'vec4');

let store = null;       // the GPU buffers and texture, made on first use
let datasets = [];      // per dataset: { width, height, spacing, extent, levels, source }
let residency = null;
let missing = [];       // wanted chunks without a page, nearest first
let lastWant = -Infinity;
let warnedFull = false;
let layoutGeneration = 0;
const inFlight = new Set(); // chunk keys being loaded
const dirty = { table: false, heights: false, ground: false };
const heightScratch = new Float32Array(PAGE_AREA); // edits re-cut pages through it

function pageStore() {
    if (store === null) {
        const capacity = Math.min(MAX_POOL_PAGES, Math.max(16, renderConfig.terrainLod.pagePool || MAX_POOL_PAGES));
        const groundTexture = new DataArrayTexture(new Uint8Array(capacity * GROUND_PAGE_BYTES), GROUND_PAGE_SIDE, GROUND_PAGE_SIDE, capacity);
        groundTexture.format = RGBAFormat;
        groundTexture.type = UnsignedByteType;
        groundTexture.minFilter = LinearFilter;
        groundTexture.magFilter = LinearFilter;
        groundTexture.wrapS = ClampToEdgeWrapping;
        groundTexture.wrapT = ClampToEdgeWrapping;
        groundTexture.generateMipmaps = false;
        groundTexture.flipY = false;
        groundTexture.needsUpdate = true;
        store = {
            capacity,
            pages: instancedArray(new Float32Array(capacity * PAGE_AREA)).setName('TerrainPages'),
            table: instancedArray(new Float32Array(TABLE_CAPACITY).fill(-1)).setName('TerrainPageTable'),
            groundTexture,
            ground: texture(groundTexture)
        };
    }
    return store;
}

/** Lay out the pool for the datasets [{ width, height, spacing }] and empty it. Call before loading. */
function layoutPages(list) {
    const { capacity, table } = pageStore();
    datasets = list.slice(0, MAX_TERRAIN_DATASETS).map((desc, d) => {
        const levels = chunkLevels(desc.width, desc.height);
        datasetInfo.array[d].set(desc.spacing, levels.length, desc.width * desc.spacing, desc.width);
        return { width: desc.width, height: desc.height, spacing: desc.spacing, extent: desc.width * desc.spacing, levels, source: null };
    });
    const lod = renderConfig.terrainLod;
    residency = new PageResidency(capacity, datasets, Math.max(1, lod.pinnedLevels || 2));
    if (residency.tableSize > TABLE_CAPACITY) throw new Error(`Terrain pages: tables need ${residency.tableSize} entries, capacity ${TABLE_CAPACITY}`);
    datasets.forEach((ds, d) => ds.levels.forEach((info, l) => {
        levelInfo.array[d * MAX_CHUNK_LEVELS + l].set(residency.datasets[d].tableBase[l], info.chunksX, info.samplesX, info.samplesZ);
    }));
    table.value.array.fill(-1);
    missing = [];
    lastWant = -Infinity;
    warnedFull = false;
    layoutGeneration++;
    inFlight.clear();
    dirty.table = true;
    return datasets;
}

function getPageDatasets() {
    return datasets;
}

/**
 * Where dataset d's pages come from. Heights: a row-major grid (height = value + heightOffset) to cut, or
 * heightsFolder, the URL of its chunk folder. Ground: RGBA bytes (groundWidth x groundHeight, GROUND_RATIO texels per
 * height cell) to cut, or groundFolder, the URL of its ground chunk folder, or neither (no ground).
 */
function setPageSource(d, source) {
    datasets[d].source = source;
}

/** RGBA bytes of a zlib-compressed ground chunk file. */
async function inflate(buffer) {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function fetchBytes(url, kind, scope) {
    const file = beginLoad(kind, url.split('/').pop().split('.')[0], scope, true);
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: ${res.status}`);
        const buffer = await res.arrayBuffer();
        file.complete(null, buffer.byteLength);
        return buffer;
    } catch (error) {
        file.fail(error);
        throw error;
    }
}

/**
 * A chunk's heights (PAGE_AREA floats) and ground (GROUND_PAGE_BYTES, or null without ground), cut or fetched. A part
 * whose file fails to load comes back zeroed (sea level, no ground) with a warning, so a missing file shows as a flat
 * patch instead of stalling the stream or leaving the page's previous chunk in place.
 */
async function chunkData(c, scope) {
    const ds = datasets[c.d];
    const src = ds.source;
    const info = ds.levels[c.level];
    const heights = new Float32Array(PAGE_AREA);
    let ground = null;
    const failed = (part, error) => console.warn('Terrain pages:', part, 'of chunk', c.d, c.level, c.cx, c.cz, 'failed to load:', error.message);
    if (src.heights) {
        cutChunk(src.heights, ds.width, info, c.cx, c.cz, heights, src.heightOffset);
    } else {
        try {
            if (!decodeChunk(await fetchBytes(src.heightsFolder + chunkFileName(c.level, c.cx, c.cz), 'hchunk', scope), heights)) throw new Error('not a height chunk');
        } catch (error) {
            heights.fill(0);
            failed('heights', error);
        }
    }
    if (src.ground) {
        ground = cutGroundChunk(src.ground, src.groundWidth, src.groundHeight, info, c.cx, c.cz, new Uint8Array(GROUND_PAGE_BYTES));
    } else if (src.groundFolder) {
        try {
            ground = await inflate(await fetchBytes(src.groundFolder + groundChunkFileName(c.level, c.cx, c.cz), 'gchunk', scope));
            if (ground.length !== GROUND_PAGE_BYTES) throw new Error('not a ground chunk');
        } catch (error) {
            ground = new Uint8Array(GROUND_PAGE_BYTES);
            failed('ground', error);
        }
    }
    return { heights, ground };
}

/** Put a chunk's data into a page (a free one, else the least recently wanted); false when no page is left. */
function placeChunk(c, data) {
    if (residency.pageOf(c.d, c.level, c.cx, c.cz) >= 0) return true;
    const { page } = residency.allocate();
    if (page < 0) return false;
    const { pages, groundTexture } = pageStore();
    pages.value.array.set(data.heights, page * PAGE_AREA);
    pages.value.addUpdateRange(page * PAGE_AREA, PAGE_AREA);
    dirty.heights = true;
    if (data.ground) {
        groundTexture.image.data.set(data.ground, page * GROUND_PAGE_BYTES);
        groundTexture.addLayerUpdate(page);
        dirty.ground = true;
    }
    residency.loaded(c.d, c.level, c.cx, c.cz, page);
    dirty.table = true;
    return true;
}

/**
 * Load a chunk into a page; then onDone(placed). A chunk whose files fail to load takes sea level and no ground, so a
 * missing file shows as a flat hole instead of stalling the stream. Results of a previous layout are dropped.
 */
function requestChunk(c, scope, onDone) {
    const key = residency.key(c.d, c.level, c.cx, c.cz);
    inFlight.add(key);
    const generation = layoutGeneration;
    chunkData(c, scope).catch((error) => {
        // Not a file failure (chunkData handles those): still give the page zeroed data rather than a stale chunk.
        console.warn('Terrain pages: chunk', c.d, c.level, c.cx, c.cz, 'failed:', error.message);
        const src = datasets[c.d].source;
        return { heights: new Float32Array(PAGE_AREA), ground: src.ground || src.groundFolder ? new Uint8Array(GROUND_PAGE_BYTES) : null };
    }).then((data) => {
        if (generation !== layoutGeneration) return;
        inFlight.delete(key);
        const placed = placeChunk(c, data);
        if (!placed && !warnedFull) {
            console.warn(`Terrain pages: all ${residency.capacity} pages are wanted; farther chunks stay coarse (raise config_render terrainLod.pagePool or lower streamRadius)`);
            warnedFull = true;
        }
        flushPages();
        if (onDone) onDone(placed);
    });
}

/** Upload what changed since the last flush (the pages written, the ground layers, the page table). */
function flushPages() {
    const { pages, table, groundTexture } = pageStore();
    if (dirty.table && residency) {
        table.value.array.set(residency.table, 0);
        table.value.addUpdateRange(0, residency.tableSize);
        table.value.needsUpdate = true;
    }
    if (dirty.heights) pages.value.needsUpdate = true;
    if (dirty.ground) groundTexture.needsUpdate = true;
    dirty.table = dirty.heights = dirty.ground = false;
}

/** Load the pinned (coarsest) levels of every dataset; then onDone(). Call once the sources are set. */
function loadPinnedPages(onDone) {
    const queue = residency.pinnedChunks();
    if (queue.length > residency.capacity) {
        console.warn("Terrain pages: the pool is too small for the pinned levels (raise config_render terrainLod.pagePool or lower pinnedLevels)");
        queue.length = residency.capacity;
    }
    let next = 0, finished = 0;
    if (!queue.length) {
        onDone();
        return;
    }
    const scope = currentScope();
    const release = scope ? scope.hold('coarse terrain') : null;
    const done = () => {
        if (scope) scope.run(onDone);
        else onDone();
        if (release) release();
    };
    function pump() {
        while (inFlight.size < CHUNK_FETCHES && next < queue.length) {
            requestChunk(queue[next++], scope, function() {
                if (++finished === queue.length) done();
                else pump();
            });
        }
    }
    pump();
}

/**
 * Stream pages for a camera position over the terrain instances [{ x, z, dataset }]; now in seconds. Call each frame.
 */
function streamPages(camera, instances, now) {
    if (!residency || !datasets.length || !datasets.every((ds) => ds.source)) return;
    if (now - lastWant >= WANT_INTERVAL) {
        lastWant = now;
        warnedFull = false;
        missing = residency.want(wantedChunks(instances, datasets, camera, renderConfig.terrainLod.streamRadius || 1.5));
    }
    const stream = streamScope('terrain', 'Terrain detail');
    let started = 0;
    while (missing.length && started < LOADS_PER_FRAME && inFlight.size < CHUNK_FETCHES) {
        const c = missing.shift();
        if (residency.pageOf(c.d, c.level, c.cx, c.cz) >= 0 || inFlight.has(residency.key(c.d, c.level, c.cx, c.cz))) continue;
        requestChunk(c, stream);
        started++;
    }
    if (stream.queued !== missing.length) {
        stream.queue(missing.length);
        stream.check();
    }
}

/**
 * CPU: the ground map texel (R biome, G vegetation, B paved, A as 0..1 in x, y, z, w of out) at local (x, z) of dataset
 * d, from the loaded ground page answering there: the texel the terrain shader centres on, as groundAt always read.
 * Returns false (out zeroed) where no page with ground is loaded.
 */
function pageGroundAt(d, lx, lz, out) {
    const ds = datasets[d];
    if (!ds || !residency) return clearGround(out);
    const want = levelCoordsCpu(ds.levels[0], ds.spacing, lx, lz);
    const entry = residency.entry(d, 0, want.cx, want.cz);
    if (entry < 0) return clearGround(out);
    const page = Math.floor(entry / MAX_CHUNK_LEVELS), level = entry - page * MAX_CHUNK_LEVELS;
    const at = levelCoordsCpu(ds.levels[level], ds.spacing, lx, lz);
    const i = Math.min(GROUND_PAGE_SIDE - 1, Math.max(0, Math.floor(groundPageCoord(lx, ds.spacing, level, at.cx))));
    const j = Math.min(GROUND_PAGE_SIDE - 1, Math.max(0, Math.floor(groundPageCoord(lz, ds.spacing, level, at.cz))));
    const data = pageStore().groundTexture.image.data;
    const o = page * GROUND_PAGE_BYTES + (j * GROUND_PAGE_SIDE + i) * 4;
    out.x = data[o] / 255;
    out.y = data[o + 1] / 255;
    out.z = data[o + 2] / 255;
    out.w = data[o + 3] / 255;
    return true;
}

function clearGround(out) {
    out.x = out.y = out.z = out.w = 0;
    return false;
}

/** After an edit of height texels [x0..x1] x [z0..z1] of dataset d: cut its loaded pages that read them again. */
function updateHeightPages(d, x0, z0, x1, z1) {
    const ds = datasets[d];
    if (!ds || !ds.source || !residency) return;
    const { pages } = pageStore();
    for (const c of chunksTouching(ds.levels, x0, z0, x1, z1)) {
        const page = residency.pageOf(d, c.level, c.cx, c.cz);
        if (page < 0) continue;
        cutChunk(ds.source.heights, ds.width, ds.levels[c.level], c.cx, c.cz, heightScratch, ds.source.heightOffset);
        pages.value.array.set(heightScratch, page * PAGE_AREA);
        pages.value.addUpdateRange(page * PAGE_AREA, PAGE_AREA);
        dirty.heights = true;
    }
    flushPages();
}

/** After an edit of ground texels [x0..x1] x [z0..z1] of dataset d: cut its loaded ground pages that read them again. */
function updateGroundPages(d, x0, z0, x1, z1) {
    const ds = datasets[d];
    if (!ds || !ds.source || !ds.source.ground || !residency) return;
    const { groundTexture } = pageStore();
    for (const c of groundChunksTouching(ds.levels, x0, z0, x1, z1)) {
        const page = residency.pageOf(d, c.level, c.cx, c.cz);
        if (page < 0) continue;
        const view = groundTexture.image.data.subarray(page * GROUND_PAGE_BYTES, (page + 1) * GROUND_PAGE_BYTES);
        cutGroundChunk(ds.source.ground, ds.source.groundWidth, ds.source.groundHeight, ds.levels[c.level], c.cx, c.cz, view);
        groundTexture.addLayerUpdate(page);
        dirty.ground = true;
    }
    flushPages();
}

/** Pages in use and the pool size, for diagnostics. */
function pageStats() {
    return residency ? { used: residency.used(), capacity: residency.capacity, wantedMissing: missing.length } : null;
}

/**
 * The full-resolution height grid (height - offset, row-major) of a width x height grid from its level 0 chunk files
 * next to the height file URL; then onDone(grid, failed count). A chunk that fails to load reads as sea level.
 */
function loadChunkGrid(width, height, heightsUrl, offset, onDone) {
    const folder = chunkFolder(heightsUrl);
    const level0 = chunkLevels(width, height)[0];
    const grid = new Float32Array(width * height).fill(-offset);
    const queue = [];
    for (let cz = 0; cz < level0.chunksZ; cz++) {
        for (let cx = 0; cx < level0.chunksX; cx++) queue.push({ cx, cz });
    }
    const page = new Float32Array(PAGE_AREA);
    const scope = currentScope();
    if (scope) scope.queue(scope.queued + queue.length);
    let next = 0, active = 0, finished = 0, failed = 0;
    function settle(c, buffer) {
        if (decodeChunk(buffer, page)) {
            for (let m = 0; m <= CHUNK_SIZE; m++) {
                const z = c.cz * CHUNK_SIZE + m;
                if (z >= height) break;
                for (let k = 0; k <= CHUNK_SIZE; k++) {
                    const x = c.cx * CHUNK_SIZE + k;
                    if (x >= width) break;
                    grid[z * width + x] = page[(m + CHUNK_BORDER) * PAGE_SIDE + k + CHUNK_BORDER] - offset;
                }
            }
        } else {
            failed++;
        }
        active--;
        finished++;
        if (finished === queue.length) {
            if (failed) console.error(`Terrain: ${failed} chunk file(s) of ${folder} failed to load (npm run gen:terrain-chunks)`);
            if (scope) scope.run(() => onDone(grid, failed));
            else onDone(grid, failed);
        } else {
            pump();
        }
    }
    function pump() {
        while (active < CHUNK_FETCHES && next < queue.length) {
            const c = queue[next++];
            active++;
            fetchBytes(folder + chunkFileName(0, c.cx, c.cz), 'hchunk', scope)
                .catch(() => null)
                .then((buffer) => settle(c, buffer));
        }
    }
    pump();
}

// ------------------------------------------------------------------------------------------------------------ TSL

/** TSL: the level sample (u, v) of local (x, z) in a level of dataset d, and the chunk (cx, cz) holding it. */
function levelCoords(lx, lz, d, level) {
    const info = levelInfo.element(d.mul(MAX_CHUNK_LEVELS).add(level));
    const spacing = datasetInfo.element(d).x.mul(exp2(float(level)));
    const u = clamp(lx.div(spacing), 0, info.z.sub(1));
    const v = clamp(lz.div(spacing), 0, info.w.sub(1));
    const chunksZ = max(1, ceil(info.w.sub(1).div(CHUNK_SIZE)));
    const cx = min(floor(u.div(CHUNK_SIZE)), info.y.sub(1));
    const cz = min(floor(v.div(CHUNK_SIZE)), chunksZ.sub(1));
    return { info, u, v, cx, cz };
}

/**
 * TSL: the page answering for local (x, z) of dataset ds at a level: { ok, page, level (the level it holds), at
 * (levelCoords there) }. The level is a number or int node.
 */
function pageAt(lx, lz, ds, level) {
    const d = int(ds);
    const want = levelCoords(lx, lz, d, int(level));
    const entry = pageStore().table.element(int(want.info.x.add(want.cz.mul(want.info.y)).add(want.cx)));
    const page = floor(entry.div(MAX_CHUNK_LEVELS));
    const held = int(max(entry.sub(page.mul(MAX_CHUNK_LEVELS)), 0));
    return { ok: entry.greaterThanEqual(0), page: int(max(page, 0)), level: held, d, at: levelCoords(lx, lz, d, held) };
}

/**
 * TSL: terrain height (m) at local (x, z) of dataset ds (float node), bilinear between samples, from the loaded chunk
 * that answers for that spot at the given level (itself or a coarser one); 0 where nothing is loaded.
 */
function pageHeightLocal(lx, lz, ds, level = 0) {
    const p = pageAt(lx, lz, ds, level);
    const pu = p.at.u.sub(p.at.cx.mul(CHUNK_SIZE)).add(CHUNK_BORDER);
    const pv = p.at.v.sub(p.at.cz.mul(CHUNK_SIZE)).add(CHUNK_BORDER);
    const i0 = floor(pu), j0 = floor(pv);
    const fu = pu.sub(i0), fv = pv.sub(j0);
    const pages = pageStore().pages;
    const base = p.page.mul(PAGE_AREA).add(int(j0).mul(PAGE_SIDE)).add(int(i0));
    const h00 = pages.element(base);
    const h10 = pages.element(base.add(1));
    const h01 = pages.element(base.add(PAGE_SIDE));
    const h11 = pages.element(base.add(PAGE_SIDE + 1));
    return select(p.ok, mix(mix(h00, h10, fu), mix(h01, h11, fu), fv), float(0));
}

/**
 * TSL: the ground map RGBA (R biome, G vegetation, B paved) at local (x, z) of dataset ds, filtered between texels as
 * the full map was (texel t centred at (t - 0.5) * texel size), from the loaded chunk answering there; 0 where none.
 */
function pageGroundLocal(lx, lz, ds, level = 0) {
    const p = pageAt(lx, lz, ds, level);
    const texel = datasetInfo.element(p.d).x.div(GROUND_RATIO); // m per level 0 ground texel
    const scale = exp2(float(p.level));
    const gx = lx.div(texel).add(0.5).div(scale).add(0.5).sub(p.at.cx.mul(GROUND_CHUNK)).add(GROUND_BORDER);
    const gz = lz.div(texel).add(0.5).div(scale).add(0.5).sub(p.at.cz.mul(GROUND_CHUNK)).add(GROUND_BORDER);
    const rgba = pageStore().ground.sample(vec2(gx, gz).div(GROUND_PAGE_SIDE)).depth(p.page);
    return select(p.ok, rgba, vec4(0));
}

/** TSL: vec4(spacing, levels, extent, width) of dataset ds (float node). */
function datasetInfoAt(ds) {
    return datasetInfo.element(int(ds));
}

export {
    layoutPages, getPageDatasets, setPageSource, loadPinnedPages, streamPages, updateHeightPages, updateGroundPages,
    pageGroundAt, pageStats, loadChunkGrid, pageHeightLocal, pageGroundLocal, datasetInfoAt
};
