// Which patches of ground are drawn. The terrain is a centre tile of TILE x TILE cells and rings of 8 tiles around it,
// each ring's cells 3 times larger; a tile is drawn as PATCHES x PATCHES patches of PATCH x PATCH cells, all of them
// instances of one grid in one draw call. A patch is left out when the camera does not see its ground, or when all of it
// lies deeper in the sea than anyone sees. Pure (no three, no DOM).

const TILE = 64;
const PATCH = 16;
const PATCHES = TILE / PATCH;
const RING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const FLOATS = 4; // per patch in the list: x, z (m, its centre), cell size (m), unused

function maxPatches(layers) {
    return (1 + RING.length * layers) * PATCHES * PATCHES;
}

/** Calls each(x, z, cell) for every patch around a point, the finest first; x, z: its centre. */
function forEachPatch(look, spacing, centerSize, layers, each) {
    const tile = (x, z, cell) => {
        for (let j = 0; j < PATCHES; j++) {
            for (let i = 0; i < PATCHES; i++) {
                each(x + ((i + 0.5) * PATCH - TILE / 2) * cell, z + ((j + 0.5) * PATCH - TILE / 2) * cell, cell);
            }
        }
    };
    tile(Math.floor(look.x / spacing) * spacing, Math.floor(look.z / spacing) * spacing, spacing);
    for (let l = 0, cell = spacing; l < layers; l++, cell *= 3) {
        const x = Math.floor(look.x / cell) * cell, z = Math.floor(look.z / cell) * cell;
        for (const [i, j] of RING) tile(x + i * centerSize * cell, z + j * centerSize * cell, cell);
    }
}

/**
 * Lists the patches to draw, the nearest first (what lies behind them is then not shaded).
 * @param {object} view
 *   look {x, z}: the centre of the rings; camera {x, y, z}; spacing: m per cell of the centre tile; centerSize, layers:
 *   config_render terrainLod; floor: ground below this height (m) is not drawn;
 *   range(x0, z0, x1, z1, out): the lowest and highest ground there, into out { low, high };
 *   isVisible(x0, low, z0, x1, high, z1): whether the camera sees the box
 * @param {Float32Array} list  out: FLOATS per patch
 * @returns {number}  patches
 */
function listPatches(view, list) {
    const found = [];
    const ground = { low: 0, high: 0 };
    forEachPatch(view.look, view.spacing, view.centerSize, view.layers, (x, z, cell) => {
        const half = PATCH / 2 * cell;
        view.range(x - half, z - half, x + half, z + half, ground);
        if (ground.high < view.floor) return;
        if (!view.isVisible(x - half, ground.low, z - half, x + half, ground.high, z + half)) return;
        const dx = Math.max(0, Math.abs(x - view.camera.x) - half), dz = Math.max(0, Math.abs(z - view.camera.z) - half);
        found.push({ x, z, cell, distance: dx * dx + dz * dz });
    });
    found.sort((a, b) => a.distance - b.distance);
    found.forEach((patch, n) => {
        list[n * FLOATS] = patch.x;
        list[n * FLOATS + 1] = patch.z;
        list[n * FLOATS + 2] = patch.cell;
    });
    return found.length;
}

/** The grid of one patch: positions (cells from its centre), and its triangles, facing up. */
function patchGrid() {
    const side = PATCH + 1;
    const positions = new Float32Array(side * side * 3);
    const index = new Uint16Array(PATCH * PATCH * 6);
    for (let z = 0, n = 0; z < side; z++) {
        for (let x = 0; x < side; x++, n += 3) {
            positions[n] = x - PATCH / 2;
            positions[n + 2] = z - PATCH / 2;
        }
    }
    for (let z = 0, n = 0; z < PATCH; z++) {
        for (let x = 0; x < PATCH; x++, n += 6) {
            const a = z * side + x, b = a + 1, c = a + side, d = c + 1;
            index.set([a, c, b, b, c, d], n);
        }
    }
    return { positions, index };
}

export { TILE, PATCH, FLOATS, maxPatches, forEachPatch, listPatches, patchGrid };
