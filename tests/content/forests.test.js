// The forests that terrains name: their trees and the pictures of those far away exist, and the atoll's palms keep off
// its runway.

import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {decodePng} from '../../tools/content/png.js';
import {JOINT} from '../../client/js/game/world/woods/TrunkShape.js';

const data = fileURLToPath(new URL('../../data/', import.meta.url));
const read = (path) => JSON.parse(readFileSync(`${data}json/assets/${path}.json`, 'utf8')).data;
const folder = (path) => readdirSync(`${data}json/assets/${path}`).filter((name) => name.endsWith('.json')).map((name) => read(`${path}/${name.slice(0, -5)}`));
const forests = folder('world/forest');

test('every tree of a forest has a picture for far away, of the trunks and branches it has', () => {
    for (const forest of forests) {
        for (const id of new Set(forest.lod_selections.flat())) {
            const tree = read(`world/forest/trees/${id}`);
            for (const {planes} of tree.lods) {
                const pictures = read(`world/forest/planes/${planes}`).trees.filter((picture) => picture.tree === id);
                assert.equal(pictures.length, tree.trunks.length * tree.branches.length, id);
            }
        }
    }
});

test('a terrain names a forest that exists', () => {
    for (const {id, forest} of folder('world/terrain')) {
        if (forest) assert.ok(existsSync(`${data}json/assets/world/forest/${forest}.json`), id);
    }
    assert.equal(read('world/terrain/terrain_atoll').forest, 'forest_palms');
});

test('the upper half of a palm goes on where its lower half ends', () => {
    const {trunks} = read('models/batches/batch_trees_palm');
    for (const kind of ['tall', 'leaning', 'young']) {
        const lower = trunks[`palm_trunk_${kind}`].to, upper = trunks[`palm_top_${kind}`].from;
        assert.deepEqual([lower[0], lower[1], lower[2]], [upper[0], upper[1] + JOINT, upper[2]], kind);
    }
});

test('no palm grows on or beside the runway of the atoll', () => {
    const {ground} = read('world/forest/forest_palms');
    const {surfaces, ground: map} = read('world/terrain/terrain_roads_atoll');
    const image = decodePng(readFileSync(`${data}assets/images/textures/${map}.png`));
    const channels = image.rgba.length / (image.width * image.height);
    const runway = surfaces.find((surface) => surface.type === 'runway');
    const BESIDE = 24; // texels: 60 m
    for (let z = runway.z0 - BESIDE; z <= runway.z1 + BESIDE; z += 2) {
        for (let x = runway.x0; x <= runway.x1; x += 2) {
            const at = (z * image.width + x) * channels;
            assert.ok(image.rgba[at + 1] / 255 < ground.min_green || image.rgba[at + 2] > 2, `${x}, ${z}`);
        }
    }
});
