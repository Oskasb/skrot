import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {JOINT, trunkShape, trunkVolume} from '../../client/js/game/world/woods/TrunkShape.js';

const assets = fileURLToPath(new URL('../../data/json/assets/', import.meta.url));
const read = (path) => JSON.parse(readFileSync(assets + path, 'utf8')).data;
const trees = readdirSync(assets + 'world/forest/trees').map((name) => read('world/forest/trees/' + name));

test('every component of every tree has a trunk primitive', () => {
    for (const tree of trees) {
        const {trunks = {}} = read(`models/batches/${tree.batch}.json`);
        for (const name of [...tree.trunks, ...tree.branches]) assert.ok(trunks[name], `${tree.id}: ${name}`);
    }
});

test('a lower trunk ends where the upper one starts', () => {
    for (const tree of trees) {
        const {trunks} = read(`models/batches/${tree.batch}.json`);
        for (const name of tree.trunks) {
            const shape = trunkShape(trunks[name], tree.size[1], true);
            const top = shape.center[1] + shape.axis[1] * shape.length / 2;
            assert.ok(top <= JOINT * tree.size[1] + 1e-6, `${tree.id}: ${name} reaches ${top}`);
            assert.ok(trunkVolume(shape) > 0);
        }
    }
});

test('a capsule is never shorter than its round ends', () => {
    const shape = trunkShape({shape: 'capsule', radius: 1, from: [0, 0, 0], to: [0, 1, 0]}, 10, false);
    assert.ok(shape.length > 2 * shape.radius);
    assert.deepEqual(shape.axis, [0, 1, 0]);
});
