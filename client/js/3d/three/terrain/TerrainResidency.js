import {CHUNK_SIZE, MAX_CHUNK_LEVELS} from "./TerrainChunks.js";

// Which terrain chunks hold a page of the pool, and the page table that maps every chunk to the nearest loaded one.
// Pure (no three, no DOM): TerrainPages runs it on the GPU pool, the tests run it in node.
//
// Page table: one entry per (dataset, level, chunk), page * MAX_CHUNK_LEVELS + level of the chunk that answers for it:
// the chunk itself when loaded, else its nearest loaded ancestor (each coarser level covers a chunk with the chunk at
// (cx >> 1, cz >> 1), clamped to that level's chunk count); -1 when no ancestor is loaded either. A lookup reads one
// entry and samples that page at the level the entry names.
//
// Pinned: the coarsest pinnedLevels levels of every dataset load first and stay. The rest is wanted by distance from
// the camera (wantedChunks) and loaded in order of priority; when the pool is full, the least recently wanted page that
// is not wanted now is evicted.

/** The chunk of the next coarser level that covers chunk (cx, cz) of a level. */
function parentChunk(levels, level, cx, cz) {
    const up = levels[level + 1];
    return [Math.min(cx >> 1, up.chunksX - 1), Math.min(cz >> 1, up.chunksZ - 1)];
}

/** The chunks of the next finer level a chunk covers: [cx0, cx1, cz0, cz1] (inverse of parentChunk). */
function childRange(levels, level, cx, cz) {
    const info = levels[level], down = levels[level - 1];
    const cx1 = cx === info.chunksX - 1 ? down.chunksX - 1 : Math.min(down.chunksX - 1, cx * 2 + 1);
    const cz1 = cz === info.chunksZ - 1 ? down.chunksZ - 1 : Math.min(down.chunksZ - 1, cz * 2 + 1);
    return [cx * 2, cx1, cz * 2, cz1];
}

class PageResidency {
    /**
     * @param {number} capacity  pages in the pool
     * @param {Array<{levels: Array}>} datasets  each dataset's chunk pyramid (chunkLevels)
     * @param {number} pinnedLevels  coarsest levels per dataset that stay loaded
     */
    constructor(capacity, datasets, pinnedLevels) {
        this.capacity = capacity;
        this.datasets = datasets.map((ds) => ({ levels: ds.levels, tableBase: [] }));
        let base = 0;
        for (const ds of this.datasets) {
            ds.levels.forEach((info) => {
                ds.tableBase.push(base);
                base += info.chunksX * info.chunksZ;
            });
        }
        this.tableSize = base;
        this.table = new Float32Array(base).fill(-1);
        this.pinnedLevels = pinnedLevels;
        this.owner = new Array(capacity).fill(null);     // per page: { d, level, cx, cz, key } or null
        this.lastWanted = new Float64Array(capacity);    // per page: the tick it was last wanted
        this.pinned = new Uint8Array(capacity);
        this.resident = new Map();                       // chunk key -> page
        this.free = [];
        for (let p = capacity - 1; p >= 0; p--) this.free.push(p);
        this.tick = 0;
    }

    key(d, level, cx, cz) {
        return ((d * MAX_CHUNK_LEVELS + level) * 4096 + cz) * 4096 + cx;
    }

    tableIndex(d, level, cx, cz) {
        const ds = this.datasets[d];
        return ds.tableBase[level] + cz * ds.levels[level].chunksX + cx;
    }

    /** The table entry for a chunk (page * MAX_CHUNK_LEVELS + level of the chunk answering for it, or -1). */
    entry(d, level, cx, cz) {
        return this.table[this.tableIndex(d, level, cx, cz)];
    }

    pageOf(d, level, cx, cz) {
        const p = this.resident.get(this.key(d, level, cx, cz));
        return p === undefined ? -1 : p;
    }

    isPinnedLevel(d, level) {
        return level >= this.datasets[d].levels.length - this.pinnedLevels;
    }

    /** Every chunk of the pinned levels, coarsest first: [{ d, level, cx, cz }]. */
    pinnedChunks() {
        const list = [];
        this.datasets.forEach((ds, d) => {
            for (let l = ds.levels.length - 1; l >= 0 && this.isPinnedLevel(d, l); l--) {
                for (let cz = 0; cz < ds.levels[l].chunksZ; cz++) {
                    for (let cx = 0; cx < ds.levels[l].chunksX; cx++) list.push({ d, level: l, cx, cz });
                }
            }
        });
        return list;
    }

    /**
     * Start a new round of wanting: the chunks in list (resident or not) count as wanted now. Returns the wanted chunks
     * that are not loaded, in the list's order.
     */
    want(list) {
        this.tick++;
        const missing = [];
        for (const c of list) {
            const p = this.pageOf(c.d, c.level, c.cx, c.cz);
            if (p >= 0) this.lastWanted[p] = this.tick;
            else missing.push(c);
        }
        return missing;
    }

    /**
     * A page for a chunk: a free one, else the least recently wanted page that is neither pinned nor wanted in this
     * round (evicted: its table entries fall back to its ancestor). -1 when every page is in use.
     * @returns {{page: number, evicted: object|null}}
     */
    allocate() {
        if (this.free.length) return { page: this.free.pop(), evicted: null };
        let best = -1;
        for (let p = 0; p < this.capacity; p++) {
            if (this.pinned[p] || this.lastWanted[p] >= this.tick) continue;
            if (best < 0 || this.lastWanted[p] < this.lastWanted[best]) best = p;
        }
        if (best < 0) return { page: -1, evicted: null };
        const evicted = this.owner[best];
        this.release(best);
        return { page: best, evicted };
    }

    /** The chunk now holds the page: it answers for itself and the chunks below it that had a coarser answer. */
    loaded(d, level, cx, cz, page) {
        const key = this.key(d, level, cx, cz);
        this.owner[page] = { d, level, cx, cz, key };
        this.resident.set(key, page);
        this.pinned[page] = this.isPinnedLevel(d, level) ? 1 : 0;
        this.lastWanted[page] = this.tick;
        this.refresh(d, level, cx, cz);
    }

    release(page) {
        const o = this.owner[page];
        if (!o) return;
        this.resident.delete(o.key);
        this.owner[page] = null;
        this.pinned[page] = 0;
        this.refresh(o.d, o.level, o.cx, o.cz);
    }

    /** Recompute the table entries of a chunk and every chunk below it. */
    refresh(d, level, cx, cz) {
        const levels = this.datasets[d].levels;
        let inherited = -1;
        if (level + 1 < levels.length) {
            const [px, pz] = parentChunk(levels, level, cx, cz);
            inherited = this.entry(d, level + 1, px, pz);
        }
        this.fill(d, level, cx, cz, inherited);
    }

    fill(d, level, cx, cz, inherited) {
        const page = this.pageOf(d, level, cx, cz);
        const own = page >= 0 ? page * MAX_CHUNK_LEVELS + level : inherited;
        this.table[this.tableIndex(d, level, cx, cz)] = own;
        if (level === 0) return;
        const [x0, x1, z0, z1] = childRange(this.datasets[d].levels, level, cx, cz);
        for (let z = z0; z <= z1; z++) {
            for (let x = x0; x <= x1; x++) this.fill(d, level - 1, x, z, own);
        }
    }

    /** Pages in use. */
    used() {
        return this.capacity - this.free.length;
    }
}

/**
 * The chunks wanted around a camera, nearest first: for every terrain instance and every level, the chunks whose square
 * is within radius chunk sides of the camera (the camera's height counting as distance), so detail falls off level by
 * level with distance. A dataset's fineRadius replaces radius at its level 0.
 * @param {Array<{x: number, z: number, dataset: number}>} instances
 * @param {Array<{levels: Array, spacing: number, fineRadius?: number}>} datasets  spacing: m per level 0 sample
 * @param {{x: number, y: number, z: number}} camera
 * @param {number} radius  in chunk sides of each level
 * @returns {Array<{d, level, cx, cz, priority}>}  one entry per chunk (instances sharing a dataset merged)
 */
function wantedChunks(instances, datasets, camera, radius) {
    const best = new Map();
    const height = Math.max(0, camera.y);
    for (const inst of instances) {
        const ds = datasets[inst.dataset];
        if (!ds) continue;
        const lx = camera.x - inst.x, lz = camera.z - inst.z;
        ds.levels.forEach((info, level) => {
            const side = CHUNK_SIZE * ds.spacing * info.step; // m per chunk at this level
            const reach = (level === 0 && ds.fineRadius !== undefined ? ds.fineRadius : radius) * side;
            if (height >= reach) return;
            const cx0 = Math.max(0, Math.floor((lx - reach) / side)), cx1 = Math.min(info.chunksX - 1, Math.floor((lx + reach) / side));
            const cz0 = Math.max(0, Math.floor((lz - reach) / side)), cz1 = Math.min(info.chunksZ - 1, Math.floor((lz + reach) / side));
            for (let cz = cz0; cz <= cz1; cz++) {
                for (let cx = cx0; cx <= cx1; cx++) {
                    const dx = Math.max(0, cx * side - lx, lx - (cx + 1) * side);
                    const dz = Math.max(0, cz * side - lz, lz - (cz + 1) * side);
                    const dist = Math.sqrt(dx * dx + dz * dz + height * height);
                    if (dist >= reach) continue;
                    // Coarse levels first at equal distance (they are the fallback of the finer ones).
                    const priority = dist / side - level * 1e-3;
                    const key = `${inst.dataset}_${level}_${cx}_${cz}`;
                    const had = best.get(key);
                    if (!had || priority < had.priority) best.set(key, { d: inst.dataset, level, cx, cz, priority });
                }
            }
        });
    }
    return [...best.values()].sort((a, b) => a.priority - b.priority);
}

export { PageResidency, wantedChunks, parentChunk, childRange };
