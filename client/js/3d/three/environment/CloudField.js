// Where the clouds are. They fill the sky without end: every square of a layer's grid has a place for one cloud, and
// whether it is there, its size and its shape follow from the square alone. So a cloud is the same each time it is
// passed, and only those near the camera have to be worked out.

import { cloudShapes } from './CloudShapes.js';

const FADE_IN = 0.15; // of coverage: a cloud grows over this much as the coverage rises

/** 0..1 for a grid square; channel: which of its random numbers. */
function hash(x, z, channel) {
    let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(channel + 1, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    h = Math.imul(h ^ (h >>> 16), 1597334677);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Smooth noise 0..1 that changes over squares of size 1. */
function smoothNoise(x, z, channel) {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    const fx = x - x0, fz = z - z0;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(x0, z0, channel), b = hash(x0 + 1, z0, channel), c = hash(x0, z0 + 1, channel), d = hash(x0 + 1, z0 + 1, channel);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

const shapesOfKind = {};
cloudShapes.forEach((shape, i) => (shapesOfKind[shape.kind] ||= []).push(i));

/**
 * The clouds of a layer (world:Clouds layers[]) within range of x, z, for a field the wind has moved by drift [x, z].
 * Calls each(x, y, z, size, turn, shape, opacity) for every one; size is the cloud's radius.
 */
function cloudsAround(layer, seed, x, z, range, drift, each) {
    const { spacing, elevation, spread, coverage, clustering, cluster_size: clusterSize, size, opacity } = layer;
    const shapes = shapesOfKind[layer.kind];
    const fieldX = x - drift[0], fieldZ = z - drift[1];
    const reach = Math.ceil(range / spacing);
    const middleX = Math.floor(fieldX / spacing), middleZ = Math.floor(fieldZ / spacing);
    for (let ix = middleX - reach; ix <= middleX + reach; ix++) {
        for (let iz = middleZ - reach; iz <= middleZ + reach; iz++) {
            const r = hash(ix, iz, seed);
            const grouped = (smoothNoise(ix * spacing / clusterSize, iz * spacing / clusterSize, seed + 1) - 0.5) * 2 * clustering;
            // No coverage is a clear sky and full coverage leaves no gaps, whatever the grouping.
            const here = coverage + grouped * Math.min(coverage, 1 - coverage) * 2;
            const grown = Math.min(1, (here * (1 + FADE_IN) - r) / FADE_IN);
            if (grown <= 0) continue;
            const cx = (ix + 0.15 + hash(ix, iz, seed + 2) * 0.7) * spacing, cz = (iz + 0.15 + hash(ix, iz, seed + 3) * 0.7) * spacing;
            if ((cx - fieldX) ** 2 + (cz - fieldZ) ** 2 > range * range) continue;
            const big = hash(ix, iz, seed + 4);
            each(
                cx + drift[0], elevation + hash(ix, iz, seed + 5) * spread, cz + drift[1],
                (size[0] + (size[1] - size[0]) * big * big) * (0.5 + 0.5 * grown),
                hash(ix, iz, seed + 6) * Math.PI * 2,
                shapes[Math.floor(hash(ix, iz, seed + 7) * shapes.length)],
                opacity * grown,
            );
        }
    }
}

export { cloudsAround };
