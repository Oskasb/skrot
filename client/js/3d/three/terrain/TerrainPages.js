import {Vector4} from "../../../../../libs/three/Three.Core.js";
import {ceil, clamp, exp2, float, floor, instancedArray, int, max, min, mix, select, uniformArray} from "three/tsl";
import {
    CHUNK_BORDER, CHUNK_SIZE, MAX_CHUNK_LEVELS, PAGE_AREA, PAGE_SIDE,
    chunkCount, chunkFileName, chunkFolder, chunkLevels, chunksTouching, cutChunk, decodeChunk, samplePages
} from "./TerrainChunks.js";
import {renderConfig} from "../RenderConfig.js";

// Terrain height pages: the GPU pool the terrain draws its heights from. Each terrain dataset (world:TerrainHeights)
// is a pyramid of chunks (TerrainChunks.js); a chunk in the pool is a page of PAGE_SIDE x PAGE_SIDE heights in metres.
// A page table maps (dataset, level, chunk) to a page, or -1 when that chunk is not loaded; a lookup then falls back to
// the dataset's coarsest level, which is loaded first.
//
// The pool has renderConfig.terrainLod.pagePool pages. Loading fills it coarsest level first over every dataset, then
// finer levels while pages are left; chunks that do not fit stay at the coarse fallback (with a warning). Datasets of
// any size and spacing share the pool.
//
// Uniforms per dataset: vec4(spacing, levels, extent, width); per dataset and level: vec4(table base, chunks across,
// samples across, samples down).

const MAX_PAGE_DATASETS = 4; // the terrain's dataset limit (the ground map atlas, TerrainInstances)
const TABLE_CAPACITY = MAX_PAGE_DATASETS * chunkCount(chunkLevels(2 ** (MAX_CHUNK_LEVELS - 1) * CHUNK_SIZE + 1, 2 ** (MAX_CHUNK_LEVELS - 1) * CHUNK_SIZE + 1));
const CHUNK_FETCHES = 12; // chunk files in flight at once

const datasetInfo = uniformArray(Array.from({ length: MAX_PAGE_DATASETS }, () => new Vector4(10, 1, 20480, 2048)), 'vec4');
const levelInfo = uniformArray(Array.from({ length: MAX_PAGE_DATASETS * MAX_CHUNK_LEVELS }, () => new Vector4(0, 1, 2, 2)), 'vec4');

let store = null;       // { pages, table, capacity }: the storage buffer nodes, made on first use
let datasets = [];      // per dataset: { width, height, spacing, extent, levels, tableBase: [] }
let used = 0;           // pages handed out

function pageStore() {
    if (store === null) {
        const capacity = Math.max(16, renderConfig.terrainLod.pagePool || 768);
        store = {
            capacity,
            pages: instancedArray(new Float32Array(capacity * PAGE_AREA)).setName('TerrainPages'),
            table: instancedArray(new Float32Array(TABLE_CAPACITY).fill(-1)).setName('TerrainPageTable')
        };
    }
    return store;
}

/**
 * Lay out the page tables for the datasets [{ width, height, spacing }] and empty the pool. Call before loading.
 */
function layoutPages(list) {
    const { table } = pageStore();
    table.value.array.fill(-1);
    datasets = [];
    used = 0;
    let base = 0;
    list.slice(0, MAX_PAGE_DATASETS).forEach((desc, d) => {
        const levels = chunkLevels(desc.width, desc.height);
        const entry = { width: desc.width, height: desc.height, spacing: desc.spacing, extent: desc.width * desc.spacing, levels, tableBase: [] };
        levels.forEach((info, l) => {
            entry.tableBase.push(base);
            levelInfo.array[d * MAX_CHUNK_LEVELS + l].set(base, info.chunksX, info.samplesX, info.samplesZ);
            base += info.chunksX * info.chunksZ;
        });
        datasetInfo.array[d].set(desc.spacing, levels.length, entry.extent, desc.width);
        datasets.push(entry);
    });
    if (base > TABLE_CAPACITY) throw new Error(`Terrain pages: tables need ${base} entries, capacity ${TABLE_CAPACITY}`);
    return datasets;
}

function getPageDatasets() {
    return datasets;
}

function tableIndex(d, level, cx, cz) {
    const ds = datasets[d];
    return ds.tableBase[level] + cz * ds.levels[level].chunksX + cx;
}

function pageOf(d, level, cx, cz) {
    return pageStore().table.value.array[tableIndex(d, level, cx, cz)];
}

/**
 * Hand out pages for every dataset's chunks, coarsest level first, while the pool has room. Returns the chunks given a
 * page: [{ d, level, cx, cz, page }].
 */
function assignPages() {
    const { table, capacity } = pageStore();
    const order = [];
    for (let d = 0; d < datasets.length; d++) {
        const levels = datasets[d].levels;
        for (let l = 0; l < levels.length; l++) {
            for (let cz = 0; cz < levels[l].chunksZ; cz++) {
                for (let cx = 0; cx < levels[l].chunksX; cx++) order.push({ d, level: l, cx, cz, rank: levels.length - 1 - l });
            }
        }
    }
    order.sort((a, b) => a.rank - b.rank);
    const assigned = [];
    for (const c of order) {
        if (used >= capacity) break;
        c.page = used++;
        table.value.array[tableIndex(c.d, c.level, c.cx, c.cz)] = c.page;
        assigned.push(c);
    }
    if (assigned.length < order.length) {
        console.warn(`Terrain pages: ${order.length - assigned.length} of ${order.length} chunks do not fit the pool of ${capacity} pages and show their coarsest level (raise config_render terrainLod.pagePool)`);
    }
    return assigned;
}

/** Cut the assigned chunks of dataset d from a row-major grid (heights = grid + offset). */
function fillPagesFromGrid(assigned, d, grid, offset) {
    const pages = pageStore().pages.value.array;
    const scratch = new Float32Array(PAGE_AREA);
    const ds = datasets[d];
    for (const c of assigned) {
        if (c.d !== d) continue;
        cutChunk(grid, ds.width, ds.levels[c.level], c.cx, c.cz, scratch, offset);
        pages.set(scratch, c.page * PAGE_AREA);
    }
}

/**
 * Fetch the assigned chunks of dataset d from its chunk folder (next to the height file URL) into their pages; then
 * onDone(failed count). A chunk that fails to load reads as sea level.
 */
function loadPagesFromChunks(assigned, d, heightsUrl, onDone) {
    const pages = pageStore().pages.value.array;
    const folder = chunkFolder(heightsUrl);
    const queue = assigned.filter((c) => c.d === d);
    let next = 0, active = 0, failed = 0, finished = 0;
    if (!queue.length) {
        onDone(0);
        return;
    }
    function settle(c, ok) {
        if (!ok) {
            failed++;
            pages.fill(0, c.page * PAGE_AREA, (c.page + 1) * PAGE_AREA);
        }
        active--;
        finished++;
        if (finished === queue.length) {
            if (failed) console.error(`Terrain pages: ${failed} chunk file(s) of ${folder} failed to load (npm run gen:terrain-chunks)`);
            onDone(failed);
        } else {
            pump();
        }
    }
    function pump() {
        while (active < CHUNK_FETCHES && next < queue.length) {
            const c = queue[next++];
            active++;
            fetch(folder + chunkFileName(c.level, c.cx, c.cz))
                .then((res) => (res.ok ? res.arrayBuffer() : null))
                .then((buffer) => settle(c, decodeChunk(buffer, pages, c.page * PAGE_AREA)))
                .catch(() => settle(c, false));
        }
    }
    pump();
}

/** Upload the whole pool and table (after loading). */
function uploadPages() {
    const { pages, table } = pageStore();
    for (const node of [pages, table]) {
        if (typeof node.value.clearUpdateRanges === 'function') node.value.clearUpdateRanges();
        node.value.needsUpdate = true;
    }
}

/**
 * After an edit of grid texels [x0..x1] x [z0..z1] of dataset d: cut its loaded chunks that read them again and upload
 * those pages.
 */
function updatePagesFromGrid(d, grid, offset, x0, z0, x1, z1) {
    const ds = datasets[d];
    if (!ds) return;
    const attribute = pageStore().pages.value;
    const pages = attribute.array;
    const scratch = new Float32Array(PAGE_AREA);
    for (const c of chunksTouching(ds.levels, x0, z0, x1, z1)) {
        const page = pageOf(d, c.level, c.cx, c.cz);
        if (page < 0) continue;
        cutChunk(grid, ds.width, ds.levels[c.level], c.cx, c.cz, scratch, offset);
        pages.set(scratch, page * PAGE_AREA);
        if (typeof attribute.addUpdateRange === 'function') attribute.addUpdateRange(page * PAGE_AREA, PAGE_AREA);
    }
    attribute.needsUpdate = true;
}

/** CPU: height (m) at local (x, z) of dataset d from its pages (the level if loaded, else the coarsest). */
function pageHeightAt(d, lx, lz, level = 0) {
    const ds = datasets[d];
    return samplePages(ds.levels, ds.spacing, lx, lz, level, (l, cx, cz) => pageOf(d, l, cx, cz), pageStore().pages.value.array);
}

/**
 * The full-resolution grid of dataset d (heights - offset, row-major) from its level 0 pages; chunks without a page
 * are filled from the coarsest level.
 */
function assembleGrid(d, offset) {
    const ds = datasets[d];
    const out = new Float32Array(ds.width * ds.height);
    const pages = pageStore().pages.value.array;
    const level0 = ds.levels[0];
    for (let cz = 0; cz < level0.chunksZ; cz++) {
        for (let cx = 0; cx < level0.chunksX; cx++) {
            const page = pageOf(d, 0, cx, cz);
            for (let m = 0; m <= CHUNK_SIZE; m++) {
                const z = cz * CHUNK_SIZE + m;
                if (z >= ds.height) break;
                for (let k = 0; k <= CHUNK_SIZE; k++) {
                    const x = cx * CHUNK_SIZE + k;
                    if (x >= ds.width) break;
                    out[z * ds.width + x] = (page >= 0
                        ? pages[page * PAGE_AREA + (m + CHUNK_BORDER) * PAGE_SIDE + k + CHUNK_BORDER]
                        : pageHeightAt(d, x * ds.spacing, z * ds.spacing, ds.levels.length - 1)) - offset;
                }
            }
        }
    }
    return out;
}

// ------------------------------------------------------------------------------------------------------------ TSL

/** TSL: the page and page-local sample coordinates of local (x, z) in a level of a dataset (int nodes). */
function levelSample(lx, lz, d, level) {
    const info = levelInfo.element(d.mul(MAX_CHUNK_LEVELS).add(level));
    const spacing = datasetInfo.element(d).x.mul(exp2(float(level)));
    const u = clamp(lx.div(spacing), 0, info.z.sub(1));
    const v = clamp(lz.div(spacing), 0, info.w.sub(1));
    const chunksZ = max(1, ceil(info.w.sub(1).div(CHUNK_SIZE)));
    const cx = min(floor(u.div(CHUNK_SIZE)), info.y.sub(1));
    const cz = min(floor(v.div(CHUNK_SIZE)), chunksZ.sub(1));
    const page = pageStore().table.element(int(info.x.add(cz.mul(info.y)).add(cx)));
    return { page, pu: u.sub(cx.mul(CHUNK_SIZE)).add(CHUNK_BORDER), pv: v.sub(cz.mul(CHUNK_SIZE)).add(CHUNK_BORDER) };
}

/**
 * TSL: terrain height (m) at local (x, z) of dataset ds (float node), bilinear between samples, from the given level
 * (number or int node) when its chunk is loaded, else from the dataset's coarsest level; 0 when neither is.
 */
function pageHeightLocal(lx, lz, ds, level = 0) {
    const d = int(ds);
    const want = levelSample(lx, lz, d, int(level));
    const coarse = levelSample(lx, lz, d, int(datasetInfo.element(d).y).sub(1));
    const ok = want.page.greaterThanEqual(0);
    const page = select(ok, want.page, coarse.page);
    const pu = select(ok, want.pu, coarse.pu);
    const pv = select(ok, want.pv, coarse.pv);
    const i0 = floor(pu), j0 = floor(pv);
    const fu = pu.sub(i0), fv = pv.sub(j0);
    const pages = pageStore().pages;
    const base = int(max(page, 0)).mul(PAGE_AREA).add(int(j0).mul(PAGE_SIDE)).add(int(i0));
    const h00 = pages.element(base);
    const h10 = pages.element(base.add(1));
    const h01 = pages.element(base.add(PAGE_SIDE));
    const h11 = pages.element(base.add(PAGE_SIDE + 1));
    const h = mix(mix(h00, h10, fu), mix(h01, h11, fu), fv);
    return select(page.greaterThanEqual(0), h, float(0));
}

/** TSL: vec4(spacing, levels, extent, width) of dataset ds (float node). */
function datasetInfoAt(ds) {
    return datasetInfo.element(int(ds));
}

export {
    MAX_PAGE_DATASETS, layoutPages, getPageDatasets, assignPages, fillPagesFromGrid, loadPagesFromChunks, uploadPages,
    updatePagesFromGrid, pageHeightAt, assembleGrid, pageHeightLocal, datasetInfoAt
};
