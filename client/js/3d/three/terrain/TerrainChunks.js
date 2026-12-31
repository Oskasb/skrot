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

// Ground pages: the ground map (R biome, G vegetation, B paved; GROUND_RATIO texels per height cell) cut along the
// height chunks, so a ground page belongs to the same chunk and page slot as its height page. A ground page holds the
// chunk's GROUND_CHUNK x GROUND_CHUNK texels of its level and a GROUND_BORDER texel border: page texel (i, j) is level
// texel (cx * GROUND_CHUNK - GROUND_BORDER + i, ...), clamped; level l takes every 2^l-th map texel (point sampling).
// The terrain shader filters ground texels as the full map always was: map texel t has its centre at local
// x = (t - 0.5) * texel size (half a height sample in).
const GROUND_RATIO = 2;
const GROUND_CHUNK = CHUNK_SIZE * GROUND_RATIO;
const GROUND_BORDER = 2;
const GROUND_PAGE_SIDE = GROUND_CHUNK + 2 * GROUND_BORDER; // 260
const GROUND_PAGE_BYTES = GROUND_PAGE_SIDE * GROUND_PAGE_SIDE * 4;

/** Cut ground chunk (cx, cz) of a level from an RGBA map (width x height texels) into out (GROUND_PAGE_BYTES). */
function cutGroundChunk(rgba, width, height, levelInfo, cx, cz, out) {
    const step = levelInfo.step;
    const lastX = Math.floor((width - 1) / step), lastZ = Math.floor((height - 1) / step);
    const x0 = cx * GROUND_CHUNK - GROUND_BORDER, z0 = cz * GROUND_CHUNK - GROUND_BORDER;
    for (let j = 0; j < GROUND_PAGE_SIDE; j++) {
        const tz = Math.min(lastZ, Math.max(0, z0 + j)) * step;
        for (let i = 0; i < GROUND_PAGE_SIDE; i++) {
            const tx = Math.min(lastX, Math.max(0, x0 + i)) * step;
            const src = (tz * width + tx) * 4, dst = (j * GROUND_PAGE_SIDE + i) * 4;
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
 * of a level: what the shader turns into the page UV (divided by GROUND_PAGE_SIDE).
 */
function groundPageCoord(local, spacing, level, c) {
    const texel = spacing / GROUND_RATIO; // m per level 0 ground texel
    return (local / texel + 0.5) / 2 ** level + 0.5 - c * GROUND_CHUNK + GROUND_BORDER;
}

/** The height chunks whose ground pages read a ground texel in [x0..x1] x [z0..z1] (all levels). */
function groundChunksTouching(levels, x0, z0, x1, z1) {
    const pad = GROUND_BORDER + 1;
    return chunksTouching(levels, Math.floor((x0 - pad) / GROUND_RATIO), Math.floor((z0 - pad) / GROUND_RATIO), Math.ceil((x1 + pad) / GROUND_RATIO), Math.ceil((z1 + pad) / GROUND_RATIO));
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
    GROUND_RATIO, GROUND_CHUNK, GROUND_BORDER, GROUND_PAGE_SIDE, GROUND_PAGE_BYTES, cutGroundChunk, groundPageCoord, groundChunksTouching, groundChunkFileName, groundChunkFolder, chunkFileName, chunkFolder, chunkDescriptor
};
