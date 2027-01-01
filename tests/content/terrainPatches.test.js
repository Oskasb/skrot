import test from 'node:test';
import assert from 'node:assert/strict';
import {TerrainBounds, groundRange} from '../../client/js/3d/three/terrain/TerrainBounds.js';
import {FLOATS, PATCH, TILE, forEachPatch, listPatches, maxPatches, patchGrid} from '../../client/js/3d/three/terrain/TerrainPatches.js';

const SIDE = 200, OFFSET = -200;
const heights = new Float32Array(SIDE * SIDE);
for (let z = 0; z < SIDE; z++) {
    for (let x = 0; x < SIDE; x++) heights[z * SIDE + x] = 200 + 80 * Math.sin(x * 0.07) * Math.cos(z * 0.05) + (x * 7 + z * 13) % 5;
}
const makeBounds = (grid) => new TerrainBounds(grid, {width: SIDE, height: SIDE, offset: OFFSET});

function trueRange(grid, x0, z0, x1, z1) {
    let low = Infinity, high = -Infinity;
    const at = (v) => Math.min(SIDE - 1, Math.max(0, v));
    for (let z = Math.floor(at(z0)); z <= Math.ceil(at(z1)); z++) {
        for (let x = Math.floor(at(x0)); x <= Math.ceil(at(x1)); x++) {
            low = Math.min(low, grid[z * SIDE + x] + OFFSET);
            high = Math.max(high, grid[z * SIDE + x] + OFFSET);
        }
    }
    return {low, high};
}

test('the bounds hold every height in a rectangle, at every size and past the edge', () => {
    const bounds = makeBounds(heights);
    for (let n = 0; n < 400; n++) {
        const size = 2 + (n * 37) % 190, x0 = (n * 53.7) % 260 - 30, z0 = (n * 91.3) % 260 - 30;
        const out = {low: Infinity, high: -Infinity}, real = trueRange(heights, x0, z0, x0 + size, z0 + size);
        bounds.include(x0, z0, x0 + size, z0 + size, out);
        assert.ok(out.low <= real.low && out.high >= real.high, `${x0} ${z0} ${size}`);
    }
});

test('changed heights move the bounds, on the edge of a block too', () => {
    const grid = heights.slice(), bounds = makeBounds(grid);
    grid[64 * SIDE + 64] = 900;
    bounds.update(64, 64, 64, 64);
    for (const [x, z] of [[50, 50], [64, 64], [50, 64], [64, 50]]) {
        const out = {low: Infinity, high: -Infinity};
        bounds.include(x, z, x + 1, z + 1, out);
        assert.equal(out.high, 700, `${x} ${z}`);
    }
    const all = {low: Infinity, high: -Infinity};
    bounds.include(0, 0, SIDE, SIDE, all);
    assert.equal(all.high, 700);
});

test('outside every instance the ground is the edge of the first', () => {
    const datasets = [{bounds: makeBounds(heights), spacing: 10}];
    const instances = [{x: 1000, z: 0, dataset: 0, extent: SIDE * 10}];
    const out = groundRange(instances, datasets, -5000, 100, -4000, 300, {});
    const real = trueRange(heights, 0, 10, 0, 30);
    assert.ok(out.low <= real.low && out.high >= real.high && Number.isFinite(out.low));
});

const view = (more = {}) => ({
    look: {x: 1234, z: -777}, camera: {x: 1000, y: 50, z: -800}, spacing: 10, centerSize: 60, layers: 4, floor: -Infinity,
    range: (x0, z0, x1, z1, out) => { out.low = 0; out.high = 10; }, isVisible: () => true, ...more
});

test('the patches cover the ground without a hole', () => {
    const patches = [];
    forEachPatch({x: 1234, z: -777}, 10, 60, 2, (x, z, cell) => patches.push({x, z, half: cell * PATCH / 2}));
    assert.equal(patches.length, maxPatches(2));
    const reach = 60 * 1.5 * 30 - 60;
    for (let n = 0; n < 4000; n++) {
        const x = 1234 + ((n * 0.6180339) % 1 - 0.5) * 2 * reach, z = -777 + ((n * 0.7548776) % 1 - 0.5) * 2 * reach;
        assert.ok(patches.some((p) => Math.abs(p.x - x) <= p.half && Math.abs(p.z - z) <= p.half), `${x} ${z}`);
    }
});

test('patches out of view or under the sea are left out, the rest come nearest first', () => {
    const list = new Float32Array(maxPatches(4) * FLOATS);
    assert.equal(listPatches(view(), list), maxPatches(4));
    const near = (n) => {
        const half = list[n * FLOATS + 2] * PATCH / 2;
        return Math.hypot(Math.max(0, Math.abs(list[n * FLOATS] - 1000) - half), Math.max(0, Math.abs(list[n * FLOATS + 1] + 800) - half));
    };
    for (let n = 1; n < maxPatches(4); n++) assert.ok(near(n) >= near(n - 1) - 0.01);
    assert.equal(listPatches(view({isVisible: () => false}), list), 0);
    const deep = (high) => (x0, z0, x1, z1, out) => { out.low = -90; out.high = high; };
    assert.equal(listPatches(view({floor: -5, range: deep(-5.1)}), list), 0);
    assert.equal(listPatches(view({floor: -5, range: deep(-4.9)}), list), maxPatches(4));
});

test('the patch grid faces up and fills its square', () => {
    const {positions, index} = patchGrid();
    let area = 0;
    for (let n = 0; n < index.length; n += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => [positions[index[n + k] * 3], positions[index[n + k] * 3 + 2]]);
        const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
        assert.ok(up > 0);
        area += up / 2;
    }
    assert.equal(area, PATCH * PATCH);
    assert.equal(TILE % PATCH, 0);
});
