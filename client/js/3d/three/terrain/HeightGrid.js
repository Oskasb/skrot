import {
    CHUNK_BORDER, CHUNK_SIZE, PAGE_AREA, PAGE_SIDE, chunkLevels, cutChunk, decodeChunk
} from "./TerrainChunks.js";

// The CPU's height grid of a terrain dataset (what terrainAt, the physics and the sites read), filled as its chunk
// files arrive. It starts as a coarse level stretched over the whole grid (loadCoarse), so there is a height everywhere
// at once; the level 0 chunks then replace it, each when it is requested or when its turn comes (TerrainStreaming).
// Pure (no three, no DOM): fetchChunk is given, the tests run it in node.
//
// Heights are stored (height - offset), row-major. A chunk that fails to load keeps the coarse heights and counts as
// detailed, so nothing waits for it.

const COARSE_LEVEL = 2; // every 4th sample: 16 files for a 2048 grid

class HeightGrid {
    /**
     * @param {object} desc  { width, height, offset }
     * @param {function} fetchChunk  (level, cx, cz, scope) -> Promise of the file's bytes, rejected if it fails
     * @param {function} onDetail  (cx, cz) after a level 0 chunk came in
     * @param {function} beforeDetail  (cx, cz) right before its heights are written
     */
    constructor({ width, height, offset }, fetchChunk, onDetail, beforeDetail = () => {}) {
        this.width = width;
        this.height = height;
        this.offset = offset;
        this.levels = chunkLevels(width, height);
        this.fetchChunk = fetchChunk;
        this.onDetail = onDetail;
        this.beforeDetail = beforeDetail;
        this.data = new Float32Array(width * height).fill(-offset);
        const { chunksX, chunksZ } = this.levels[0];
        this.chunksX = chunksX;
        this.chunksZ = chunksZ;
        this.detailed = new Uint8Array(chunksX * chunksZ);
        this.missing = chunksX * chunksZ;  // not detailed yet
        this.requests = new Map();         // chunk index -> Promise, while loading
        this.files = new Map();            // chunk index -> file bytes, until the grid is complete (heightPage)
        this.page = new Float32Array(PAGE_AREA);
        this.coarse = null;
    }

    index(cx, cz) {
        return cz * this.chunksX + cx;
    }

    isDetailed(cx, cz) {
        return this.detailed[this.index(cx, cz)] === 1;
    }

    isRequested(cx, cz) {
        return this.requests.has(this.index(cx, cz));
    }

    /** Fills the grid from the coarse level; the detail chunks wait for it. */
    loadCoarse(scope) {
        if (this.coarse) return this.coarse;
        const info = this.levels[Math.min(COARSE_LEVEL, this.levels.length - 1)];
        const loads = [];
        for (let cz = 0; cz < info.chunksZ; cz++) {
            for (let cx = 0; cx < info.chunksX; cx++) {
                loads.push(this.fetchChunk(info.level, cx, cz, scope).then((buffer) => {
                    if (decodeChunk(buffer, this.page)) this.stretch(info, cx, cz);
                }).catch(() => {})); // sea level there until the detail comes
            }
        }
        this.coarse = Promise.all(loads);
        return this.coarse;
    }

    /** Writes the page's chunk of a coarse level over the samples it covers, bilinear between its samples. */
    stretch({ step, samplesX, samplesZ }, cx, cz) {
        const { width, height, offset, data, page } = this;
        const side = CHUNK_SIZE * step;
        const x0 = cx * side, z0 = cz * side;
        const lastX = Math.min(width - 1, x0 + side), lastZ = Math.min(height - 1, z0 + side);
        for (let z = z0; z <= lastZ; z++) {
            const v = Math.min(samplesZ - 1, z / step) - cz * CHUNK_SIZE + CHUNK_BORDER;
            const j = Math.min(PAGE_SIDE - 2, Math.floor(v)), fv = v - j;
            for (let x = x0; x <= lastX; x++) {
                const u = Math.min(samplesX - 1, x / step) - cx * CHUNK_SIZE + CHUNK_BORDER;
                const i = Math.min(PAGE_SIDE - 2, Math.floor(u)), fu = u - i;
                const at = j * PAGE_SIDE + i;
                const a = page[at] + (page[at + 1] - page[at]) * fu;
                const b = page[at + PAGE_SIDE] + (page[at + PAGE_SIDE + 1] - page[at + PAGE_SIDE]) * fu;
                data[z * width + x] = a + (b - a) * fv - offset;
            }
        }
    }

    /** Loads a level 0 chunk (once); the promise resolves when the grid has it. */
    request(cx, cz, scope) {
        const index = this.index(cx, cz);
        if (this.detailed[index]) return Promise.resolve();
        let request = this.requests.get(index);
        if (!request) {
            request = Promise.all([this.fetchChunk(0, cx, cz, scope).catch(() => null), this.loadCoarse(scope)])
                .then(([buffer]) => this.settle(cx, cz, buffer));
            this.requests.set(index, request);
        }
        return request;
    }

    settle(cx, cz, buffer) {
        const { width, height, offset, data, page } = this;
        const index = this.index(cx, cz);
        this.beforeDetail(cx, cz);
        if (decodeChunk(buffer, page)) {
            this.files.set(index, buffer);
            for (let m = 0; m <= CHUNK_SIZE; m++) {
                const z = cz * CHUNK_SIZE + m;
                if (z >= height) break;
                for (let k = 0; k <= CHUNK_SIZE; k++) {
                    const x = cx * CHUNK_SIZE + k;
                    if (x >= width) break;
                    data[z * width + x] = page[(m + CHUNK_BORDER) * PAGE_SIDE + k + CHUNK_BORDER] - offset;
                }
            }
        }
        this.detailed[index] = 1;
        this.missing--;
        this.requests.delete(index);
        if (this.missing === 0) this.files.clear(); // pages are cut from the grid from now on
        this.onDetail(cx, cz);
    }

    /** The heights (m) of a level 0 chunk with its border, as its file has them, into out (PAGE_AREA). */
    heightPage(cx, cz, out) {
        if (!decodeChunk(this.files.get(this.index(cx, cz)), out)) {
            cutChunk(this.data, this.width, this.levels[0], cx, cz, out, this.offset);
        }
        return out;
    }

    /** The level 0 chunks within radius (m) of local (x, z): [[cx, cz]]; none where the grid does not reach. */
    chunksNear(spacing, x, z, radius) {
        const side = CHUNK_SIZE * spacing;
        const list = [];
        const cx1 = Math.min(this.chunksX - 1, Math.floor((x + radius) / side)), cz1 = Math.min(this.chunksZ - 1, Math.floor((z + radius) / side));
        for (let cz = Math.max(0, Math.floor((z - radius) / side)); cz <= cz1; cz++) {
            for (let cx = Math.max(0, Math.floor((x - radius) / side)); cx <= cx1; cx++) list.push([cx, cz]);
        }
        return list;
    }
}

export { HeightGrid, COARSE_LEVEL };
