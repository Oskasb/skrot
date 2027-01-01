// Terrain height chunks: a height grid (world:TerrainHeights) cut into a pyramid of fixed-size chunks, so the game
// can load and keep only the parts it draws. Pure functions with no DOM or three imports: the content tools (node)
// export the chunk files with them, and the client cuts pages from an in-memory grid (the terrain tool) the same way.
//
// Levels: level 0 is the grid itself; each next level takes every second sample of the one before (point sampling, so
// a coarse sample equals the fine sample at the same spot), down to the level that fits in one chunk. Level l has
// floor((side - 1) / 2^l) + 1 samples per side, spaced spacing * 2^l.
//
// A chunk holds CHUNK_SIZE x CHUNK_SIZE cells of its level plus a border: PAGE_SIDE x PAGE_SIDE samples, sample (i, j)
// being level sample (cx * CHUNK_SIZE - CHUNK_BORDER + i, cz * CHUNK_SIZE - CHUNK_BORDER + j), clamped to the grid. The
// border lets a lookup filter and take normals inside one chunk.
//
// Chunk file (.hchunk, little-endian): Float32 min, Float32 step, then PAGE_SIDE^2 Uint16 q (row-major); height (m) =
// min + q * step. One step is the chunk's height range / 65535 (4 cm for 2.8 km).

const CHUNK_SIZE = 128;
const CHUNK_BORDER = 1;
const PAGE_SIDE = CHUNK_SIZE + 1 + 2 * CHUNK_BORDER; // 131: the cells' 129 samples and a border sample on each side
const PAGE_AREA = PAGE_SIDE * PAGE_SIDE;
const CHUNK_FORMAT = 'u16q';
const CHUNK_HEADER_BYTES = 8;
const CHUNK_FILE_BYTES = CHUNK_HEADER_BYTES + PAGE_AREA * 2;
const MAX_CHUNK_LEVELS = 8; // 2^7 * 128: grids up to 16384 samples a side

/**
 * The chunk pyramid of a width x height grid: [{ level, step, samplesX, samplesZ, chunksX, chunksZ }], finest first,
 * ending with the first level that is one chunk.
 */
function chunkLevels(width, height) {
    const levels = [];
    for (let level = 0; level < MAX_CHUNK_LEVELS; level++) {
        const step = 2 ** level;
        const samplesX = Math.floor((width - 1) / step) + 1;
        const samplesZ = Math.floor((height - 1) / step) + 1;
        const chunksX = Math.max(1, Math.ceil((samplesX - 1) / CHUNK_SIZE));
        const chunksZ = Math.max(1, Math.ceil((samplesZ - 1) / CHUNK_SIZE));
        levels.push({ level, step, samplesX, samplesZ, chunksX, chunksZ });
        if (chunksX === 1 && chunksZ === 1) break;
    }
    return levels;
}

/** Number of chunks in a pyramid (chunkLevels). */
function chunkCount(levels) {
    return levels.reduce((n, l) => n + l.chunksX * l.chunksZ, 0);
}

/**
 * Cut chunk (cx, cz) of a level (an entry of chunkLevels) from a row-major grid into out (PAGE_AREA floats, heights in
 * metres: grid value + offset).
 */
function cutChunk(grid, width, levelInfo, cx, cz, out, offset = 0) {
    const { step, samplesX, samplesZ } = levelInfo;
    const x0 = cx * CHUNK_SIZE - CHUNK_BORDER;
    const z0 = cz * CHUNK_SIZE - CHUNK_BORDER;
    for (let j = 0; j < PAGE_SIDE; j++) {
        const sz = Math.min(samplesZ - 1, Math.max(0, z0 + j));
        const row = sz * step * width;
        for (let i = 0; i < PAGE_SIDE; i++) {
            const sx = Math.min(samplesX - 1, Math.max(0, x0 + i));
            out[j * PAGE_SIDE + i] = grid[row + sx * step] + offset;
        }
    }
    return out;
}

/** The chunks of every level whose samples (borders included) read a grid texel in [x0..x1] x [z0..z1]. */
function chunksTouching(levels, x0, z0, x1, z1) {
    const list = [];
    for (const info of levels) {
        // Level samples covering the texels (a texel is a sample of this level only at multiples of step; a chunk
        // reads samples cx * CHUNK_SIZE - border .. (cx + 1) * CHUNK_SIZE + border).
        const s0x = Math.floor(x0 / info.step), s1x = Math.ceil(x1 / info.step);
        const s0z = Math.floor(z0 / info.step), s1z = Math.ceil(z1 / info.step);
        const cx0 = Math.max(0, Math.floor((s0x - CHUNK_BORDER - 1) / CHUNK_SIZE));
        const cx1 = Math.min(info.chunksX - 1, Math.floor((s1x + CHUNK_BORDER) / CHUNK_SIZE));
        const cz0 = Math.max(0, Math.floor((s0z - CHUNK_BORDER - 1) / CHUNK_SIZE));
        const cz1 = Math.min(info.chunksZ - 1, Math.floor((s1z + CHUNK_BORDER) / CHUNK_SIZE));
        for (let cz = cz0; cz <= cz1; cz++) {
            for (let cx = cx0; cx <= cx1; cx++) list.push({ level: info.level, cx, cz });
        }
    }
    return list;
}

/** The chunk file bytes for PAGE_AREA heights (m). */
function encodeChunk(heights) {
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < PAGE_AREA; i++) {
        const h = heights[i];
        if (h < min) min = h;
        if (h > max) max = h;
    }
    const step = max > min ? (max - min) / 65535 : 0;
    const buffer = new ArrayBuffer(CHUNK_FILE_BYTES);
    const view = new DataView(buffer);
    view.setFloat32(0, min, true);
    view.setFloat32(4, step, true);
    for (let i = 0; i < PAGE_AREA; i++) {
        const q = step > 0 ? Math.round((heights[i] - min) / step) : 0;
        view.setUint16(CHUNK_HEADER_BYTES + i * 2, Math.min(65535, Math.max(0, q)), true);
    }
    return new Uint8Array(buffer);
}

/** Heights (m) of a chunk file into out (PAGE_AREA floats) at outOffset; false if the bytes are not a chunk. */
function decodeChunk(buffer, out, outOffset = 0) {
    if (!buffer || buffer.byteLength !== CHUNK_FILE_BYTES) return false;
    const view = new DataView(buffer);
    const min = view.getFloat32(0, true);
    const step = view.getFloat32(4, true);
    for (let i = 0; i < PAGE_AREA; i++) {
        out[outOffset + i] = min + view.getUint16(CHUNK_HEADER_BYTES + i * 2, true) * step;
    }
    return true;
}

/** Sample coordinates of local (x, z) in a level: the level sample (u, v) and the chunk (cx, cz) holding it. */
function levelCoords(info, spacing, lx, lz) {
    const step = spacing * info.step;
    const u = Math.min(info.samplesX - 1, Math.max(0, lx / step));
    const v = Math.min(info.samplesZ - 1, Math.max(0, lz / step));
    return { u, v, cx: Math.min(Math.floor(u / CHUNK_SIZE), info.chunksX - 1), cz: Math.min(Math.floor(v / CHUNK_SIZE), info.chunksZ - 1) };
}

/**
 * Height (m) at local (x, z) of a chunk pyramid (chunkLevels) with the given spacing, bilinear between samples. The
 * page table answers for the chunk of the given level: entryOf(level, cx, cz) is page * MAX_CHUNK_LEVELS + level of the
 * loaded chunk that stands in for it (itself or an ancestor, TerrainResidency), or -1 (then 0). The terrain shader
 * (TerrainPages pageHeightLocal) does the same.
 */
function samplePages(levels, spacing, lx, lz, level, entryOf, pages) {
    const want = levelCoords(levels[level], spacing, lx, lz);
    const entry = entryOf(level, want.cx, want.cz);
    if (entry < 0) return 0;
    const page = Math.floor(entry / MAX_CHUNK_LEVELS);
    const at = levelCoords(levels[entry - page * MAX_CHUNK_LEVELS], spacing, lx, lz);
    const pu = at.u - at.cx * CHUNK_SIZE + CHUNK_BORDER, pv = at.v - at.cz * CHUNK_SIZE + CHUNK_BORDER;
    const i0 = Math.floor(pu), j0 = Math.floor(pv), fu = pu - i0, fv = pv - j0;
    const i = page * PAGE_AREA + j0 * PAGE_SIDE + i0;
    const a = pages[i] + (pages[i + 1] - pages[i]) * fu;
    const b = pages[i + PAGE_SIDE] + (pages[i + PAGE_SIDE + 1] - pages[i + PAGE_SIDE]) * fu;
    return a + (b - a) * fv;
}

// Ground pages: the ground map (R biome, G vegetation, B paved) is finer than the heights, GROUND_RATIO texels per height
// cell, and has one level more: its pyramid (groundLevels) is that of a grid with GROUND_LEVELS_FINER more halvings.
// Ground level 0 is the map itself, in chunks a height chunk's half as wide, for the ground near the camera; ground level
// l + 1 covers the same chunks as height level l, so those share a page slot.
//
// A ground page holds GROUND_PAGE_SIDE^2 texels of its level: the chunk's GROUND_CHUNK^2 and a border. Levels above 0 are
// taken from the map at half size, where a texel is the most paved of its 2 x 2 (a narrow road or a painted line stays
// whole at a distance), level l every 2^(l-1)-th of those.
// Map texel 0 starts half a height cell before the terrain's origin (groundOrigin): texel t covers [t, t + 1] * texel
// size from there. groundPageCoord gives where a level's texels lie in its pages.
const GROUND_RATIO = 4;
const GROUND_LEVELS_FINER = 1;
const GROUND_CHUNK = 256;
const GROUND_BORDER = 2;
const GROUND_PAGE_SIDE = GROUND_CHUNK + 2 * GROUND_BORDER; // 260
const GROUND_PAGE_BYTES = GROUND_PAGE_SIDE * GROUND_PAGE_SIDE * 4;

/** The ground chunk pyramid of a terrain with width x height height samples (as chunkLevels; its level 0 is ground only). */
function groundLevels(width, height) {
    return chunkLevels(width * 2 ** GROUND_LEVELS_FINER, height * 2 ** GROUND_LEVELS_FINER);
}

/** Metres from a terrain's origin to where its ground texel 0 starts. */
function groundOrigin(spacing) {
    return -spacing / 2;
}

/** The first texel (of its level) in the page of ground chunk c: the map's origin leaves level 0 a texel less to the left. */
function groundPageStart(level, c) {
    return c * GROUND_CHUNK - GROUND_BORDER + (level === 0 ? 1 : 0);
}

/** Byte offset of the most paved of the 2 x 2 map texels from (tx, tz): the texel of the map at half size. */
function mostPaved(rgba, width, height, tx, tz) {
    const first = (tz * width + tx) * 4;
    const right = tx + 1 < width ? 4 : 0, down = tz + 1 < height ? width * 4 : 0;
    let best = first;
    if (rgba[first + right + 2] > rgba[best + 2]) best = first + right;
    if (rgba[first + down + 2] > rgba[best + 2]) best = first + down;
    if (rgba[first + right + down + 2] > rgba[best + 2]) best = first + right + down;
    return best;
}

/** Cut ground chunk (cx, cz) of a level (an entry of groundLevels) from an RGBA map into out (GROUND_PAGE_BYTES). */
function cutGroundChunk(rgba, width, height, levelInfo, cx, cz, out) {
    const level = levelInfo.level;
    const x0 = groundPageStart(level, cx), z0 = groundPageStart(level, cz);
    const step = levelInfo.step; // map texels per texel of this level
    const lastX = Math.floor((width - 1) / step), lastZ = Math.floor((height - 1) / step);
    for (let j = 0; j < GROUND_PAGE_SIDE; j++) {
        const tz = Math.min(lastZ, Math.max(0, z0 + j)) * step;
        for (let i = 0; i < GROUND_PAGE_SIDE; i++) {
            const tx = Math.min(lastX, Math.max(0, x0 + i)) * step;
            const src = level > 0 ? mostPaved(rgba, width, height, tx, tz) : (tz * width + tx) * 4;
            const dst = (j * GROUND_PAGE_SIDE + i) * 4;
            out[dst] = rgba[src];
            out[dst + 1] = rgba[src + 1];
            out[dst + 2] = rgba[src + 2];
            out[dst + 3] = rgba[src + 3];
        }
    }
    return out;
}

/**
 * Continuous ground page coordinate (texels, texel i spanning [i, i + 1)) of a local position along one axis, in chunk c
 * of a ground level: what the shader turns into the page UV (divided by GROUND_PAGE_SIDE). The constant places the texels:
 * level 0 at its own texel bounds, the sampled levels above it centred on the texels they sample.
 */
function groundPageCoord(local, spacing, level, c) {
    const texel = spacing / GROUND_RATIO * 2 ** level;
    return local / texel + Math.min(3, GROUND_BORDER + 0.5 + 2 ** -level) - c * GROUND_CHUNK;
}

/** The ground chunks (of a groundLevels pyramid) whose pages read a map texel in [x0..x1] x [z0..z1]. */
function groundChunksTouching(levels, x0, z0, x1, z1) {
    const list = [];
    for (const info of levels) {
        const start = groundPageStart(info.level, 0);
        const first = (t) => Math.max(0, Math.ceil((Math.floor(t / info.step) - (start + GROUND_PAGE_SIDE - 1)) / GROUND_CHUNK));
        const last = (t, chunks) => Math.min(chunks - 1, Math.floor((Math.floor(t / info.step) - start) / GROUND_CHUNK));
        const cx1 = last(x1, info.chunksX), cz1 = last(z1, info.chunksZ);
        for (let cz = first(z0); cz <= cz1; cz++) {
            for (let cx = first(x0); cx <= cx1; cx++) list.push({ level: info.level, cx, cz });
        }
    }
    return list;
}

/** The ground chunk folder of a ground map path or URL: <dir>/<basename>.chunks/ next to <basename>.png. */
function groundChunkFolder(groundFile) {
    return groundFile.replace(/\.png$/i, '') + '.chunks/';
}

/** File name of a ground chunk inside its chunk folder (<ground>.chunks/ next to the ground map PNG). */
function groundChunkFileName(level, cx, cz) {
    return `${level}_${cx}_${cz}.gchunk`;
}

/** File name of a chunk inside its grid's chunk folder. */
function chunkFileName(level, cx, cz) {
    return `${level}_${cx}_${cz}.hchunk`;
}

/** The chunk folder of a height file path or URL: <dir>/<basename>.chunks/ next to <basename>.r32. */
function chunkFolder(heightsFile) {
    return heightsFile.replace(/\.r32$/i, '') + '.chunks/';
}

/** The descriptor field (world:TerrainHeights chunks) for a width x height grid. */
function chunkDescriptor(width, height) {
    return { size: CHUNK_SIZE, border: CHUNK_BORDER, levels: chunkLevels(width, height).length, format: CHUNK_FORMAT };
}

export {
    CHUNK_SIZE, CHUNK_BORDER, PAGE_SIDE, PAGE_AREA, CHUNK_FORMAT, CHUNK_FILE_BYTES, MAX_CHUNK_LEVELS,
    chunkLevels, chunkCount, cutChunk, chunksTouching, levelCoords, samplePages, encodeChunk, decodeChunk,
    GROUND_RATIO, GROUND_LEVELS_FINER, groundLevels, groundOrigin, GROUND_CHUNK, GROUND_BORDER, GROUND_PAGE_SIDE, GROUND_PAGE_BYTES, mostPaved, cutGroundChunk, groundPageCoord, groundChunksTouching, groundChunkFileName, groundChunkFolder, chunkFileName, chunkFolder, chunkDescriptor
};
