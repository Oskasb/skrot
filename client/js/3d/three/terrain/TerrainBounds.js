// The lowest and highest ground in any rectangle of a terrain dataset, for culling (TerrainPatches). Blocks of BLOCK x
// BLOCK height cells, and coarser levels above them that each halve the blocks. Pure (no three, no DOM).

const BLOCK = 16;
const MAX_BLOCKS = 3; // a side: a query reads the level where its rectangle covers no more than this

class TerrainBounds {
    /**
     * @param {Float32Array} heights  row-major grid, width x height samples; height (m) = value + offset
     * @param {{width, height, offset}} desc
     */
    constructor(heights, { width, height, offset }) {
        this.heights = heights;
        this.width = width;
        this.height = height;
        this.offset = offset;
        this.levels = [];
        let across = Math.max(1, Math.ceil((width - 1) / BLOCK)), down = Math.max(1, Math.ceil((height - 1) / BLOCK));
        for (;;) {
            this.levels.push({ across, down, low: new Float32Array(across * down), high: new Float32Array(across * down) });
            if (across === 1 && down === 1) break;
            across = Math.ceil(across / 2);
            down = Math.ceil(down / 2);
        }
        this.update(0, 0, width - 1, height - 1);
    }

    /** The heights of samples [x0..x1] x [z0..z1] changed. margin (m): how far off they still may be. */
    update(x0, z0, x1, z1, margin = 0) {
        // A sample on the edge of a block belongs to the one before it too.
        let bx0 = Math.max(0, Math.floor((x0 - 1) / BLOCK)), bz0 = Math.max(0, Math.floor((z0 - 1) / BLOCK));
        let bx1 = Math.min(this.levels[0].across - 1, Math.floor(x1 / BLOCK)), bz1 = Math.min(this.levels[0].down - 1, Math.floor(z1 / BLOCK));
        for (let bz = bz0; bz <= bz1; bz++) {
            for (let bx = bx0; bx <= bx1; bx++) this.measure(bx, bz, margin);
        }
        for (let l = 1; l < this.levels.length; l++) {
            bx0 >>= 1; bz0 >>= 1; bx1 >>= 1; bz1 >>= 1;
            this.merge(this.levels[l - 1], this.levels[l], bx0, bz0, bx1, bz1);
        }
    }

    measure(bx, bz, margin) {
        const { heights, width, offset } = this;
        const { across, low, high } = this.levels[0];
        const lastX = Math.min(width - 1, (bx + 1) * BLOCK), lastZ = Math.min(this.height - 1, (bz + 1) * BLOCK);
        let min = Infinity, max = -Infinity;
        for (let z = bz * BLOCK; z <= lastZ; z++) {
            for (let i = z * width + bx * BLOCK; i <= z * width + lastX; i++) {
                const h = heights[i];
                if (h < min) min = h;
                if (h > max) max = h;
            }
        }
        low[bz * across + bx] = min + offset - margin;
        high[bz * across + bx] = max + offset + margin;
    }

    merge(fine, coarse, bx0, bz0, bx1, bz1) {
        for (let bz = bz0; bz <= bz1; bz++) {
            for (let bx = bx0; bx <= bx1; bx++) {
                let min = Infinity, max = -Infinity;
                for (let z = bz * 2; z <= Math.min(bz * 2 + 1, fine.down - 1); z++) {
                    for (let x = bx * 2; x <= Math.min(bx * 2 + 1, fine.across - 1); x++) {
                        min = Math.min(min, fine.low[z * fine.across + x]);
                        max = Math.max(max, fine.high[z * fine.across + x]);
                    }
                }
                coarse.low[bz * coarse.across + bx] = min;
                coarse.high[bz * coarse.across + bx] = max;
            }
        }
    }

    /** Widens out { low, high } to the ground in samples [x0..x1] x [z0..z1] (fractions too), clamped to the grid. */
    include(x0, z0, x1, z1, out) {
        const lastX = this.levels[0].across - 1, lastZ = this.levels[0].down - 1;
        let bx0 = clampBlock(x0, lastX), bz0 = clampBlock(z0, lastZ), bx1 = clampBlock(x1, lastX), bz1 = clampBlock(z1, lastZ);
        let l = 0;
        while (l < this.levels.length - 1 && (bx1 - bx0 >= MAX_BLOCKS || bz1 - bz0 >= MAX_BLOCKS)) {
            bx0 >>= 1; bz0 >>= 1; bx1 >>= 1; bz1 >>= 1;
            l++;
        }
        const { across, low, high } = this.levels[l];
        for (let bz = bz0; bz <= bz1; bz++) {
            for (let bx = bx0; bx <= bx1; bx++) {
                out.low = Math.min(out.low, low[bz * across + bx]);
                out.high = Math.max(out.high, high[bz * across + bx]);
            }
        }
    }
}

function clampBlock(sample, last) {
    return Math.min(last, Math.max(0, Math.floor(sample / BLOCK)));
}

/**
 * The lowest and highest ground the terrain shader draws in a world rectangle, into out { low, high }: of the instances
 * it touches, and outside them of the first one's edge, which the shader stretches out (worldToTerrainLocal).
 * @param {Array<{x, z, dataset, extent}>} instances
 * @param {Array<{bounds: TerrainBounds, spacing: number}>} datasets
 */
function groundRange(instances, datasets, x0, z0, x1, z1, out) {
    out.low = Infinity;
    out.high = -Infinity;
    let covered = false;
    for (let i = 0; i < instances.length; i++) {
        const o = instances[i];
        if (x1 < o.x || z1 < o.z || x0 > o.x + o.extent || z0 > o.z + o.extent) continue;
        const { bounds, spacing } = datasets[o.dataset] || datasets[0];
        bounds.include((x0 - o.x) / spacing, (z0 - o.z) / spacing, (x1 - o.x) / spacing, (z1 - o.z) / spacing, out);
        if (x0 >= o.x && z0 >= o.z && x1 < o.x + o.extent && z1 < o.z + o.extent) covered = true;
    }
    if (!covered) {
        const o = instances[0];
        const { bounds, spacing } = datasets[o.dataset] || datasets[0];
        bounds.include((x0 - o.x) / spacing, (z0 - o.z) / spacing, (x1 - o.x) / spacing, (z1 - o.z) / spacing, out);
    }
    return out;
}

export { TerrainBounds, groundRange, BLOCK };
