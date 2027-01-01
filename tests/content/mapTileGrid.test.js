import test from 'node:test';
import assert from 'node:assert/strict';
import {gridLines, gridSpacingAt, tileLevel, tilesInView} from '../../client/js/3d/three/map/MapTileGrid.js';

const layer = { origin: [0, 0], extent: 20480, tiles: { size: 512, levels: 4, width: 4096, height: 4096 } };
const viewOf = (x, z, span, pixels) => ({ x, z, scale: pixels / span, width: pixels, height: pixels });

test('the level has about one texel per screen pixel', () => {
    assert.equal(tileLevel(layer, 4096 / 20480), 0);
    assert.equal(tileLevel(layer, 1024 / 20480), 2);
    assert.equal(tileLevel(layer, 1), 0);
    assert.equal(tileLevel(layer, 0.0001), 3);
});

test('the tiles in view cover the view without gaps', () => {
    for (const [x, z, span] of [[10240, 10240, 5120], [3000, 17000, 1777], [9999.5, 1234.5, 20000], [10240, 10240, 160]]) {
        const view = viewOf(x, z, span, 480);
        for (let level = 0; level < 4; level++) {
            const tiles = tilesInView(layer, level, view);
            const at = new Map(tiles.map((t) => [t.tx + '_' + t.ty, t]));
            for (const t of tiles) {
                const right = at.get(t.tx + 1 + '_' + t.ty), below = at.get(t.tx + '_' + (t.ty + 1));
                if (right) assert.equal(right.rect[0], t.rect[2]);
                if (below) assert.equal(below.rect[1], t.rect[3]);
                assert.ok(t.rect[0] < 480 && t.rect[1] < 480 && t.rect[2] > 0 && t.rect[3] > 0, 'only tiles in view');
            }
            const edge = (i, pick) => pick(...tiles.map((t) => t.rect[i]));
            const world = [(0 - x) * view.scale + 240, (20480 - x) * view.scale + 240];
            assert.ok(edge(0, Math.min) <= Math.max(0, world[0]) + 1e-6);
            assert.ok(edge(2, Math.max) >= Math.min(480, world[1]) - 1e-6);
        }
    }
});

test('a view off the map needs no tiles', () => {
    assert.deepEqual(tilesInView(layer, 0, viewOf(-9000, 5000, 2000, 400)), []);
    assert.deepEqual(tilesInView(layer, 0, viewOf(40000, 5000, 2000, 400)), []);
});

test('a map that does not fill its last tiles', () => {
    const odd = { origin: [100, -50], extent: 3000, tiles: { size: 512, levels: 1, width: 600, height: 600 } };
    const tiles = tilesInView(odd, 0, viewOf(1600, 1450, 4000, 400));
    assert.deepEqual(tiles.map((t) => [t.tx, t.ty, t.width, t.height]), [[0, 0, 512, 512], [1, 0, 88, 512], [0, 1, 512, 88], [1, 1, 88, 88]]);
});

test('grid lines stand on whole multiples of the spacing', () => {
    assert.deepEqual(gridLines(-1500, 1500, 1000).map((v) => v + 0), [-1000, 0, 1000]);
    assert.equal(gridSpacingAt(4, 1000), 1000);
    assert.equal(Math.round(gridSpacingAt(16, 1000)), 100);
    assert.equal(Math.round(gridSpacingAt(128, 1000)), 10);
});
