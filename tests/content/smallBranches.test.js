// The small branches of the trees: as many as the document says, of models their batch has, on the stem and all around it.

import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Object3D} from '../../libs/three/core/Object3D.js';
import {placeSmallBranch, smallBranches} from '../../client/js/game/world/woods/SmallBranches.js';
import {JOINT} from '../../client/js/game/world/woods/TrunkShape.js';

const assets = fileURLToPath(new URL('../../data/json/assets/', import.meta.url));
const read = (path) => JSON.parse(readFileSync(assets + path, 'utf8')).data;
const trees = readdirSync(assets + 'world/forest/trees').map((name) => read('world/forest/trees/' + name));

function branchesOf(tree) {
    const {trunks} = read(`models/batches/${tree.batch}.json`);
    return smallBranches(tree.id, tree.small_branches, [tree.trunks[0], tree.branches[0]].map((name) => trunks[name]));
}

test('small branches are of models in the batch, and start between their lowest and highest', () => {
    for (const tree of trees) {
        const {geometries} = read(`models/batches/${tree.batch}.json`);
        const branches = branchesOf(tree);
        assert.equal(branches.length, tree.small_branches ? tree.small_branches.count : 0);
        for (const {model, part, position} of branches) {
            assert.ok(geometries.includes(model), `${tree.id}: ${model}`);
            const height = position[1] + part * JOINT;
            assert.ok(height >= tree.small_branches.heights[0] - 1e-9 && height <= tree.small_branches.heights[1] + 1e-9);
            assert.ok(part === 1 || height < JOINT);
        }
    }
});

test('a large tree has 15 small branches, on all sides', () => {
    const branches = branchesOf(trees.find((tree) => tree.id === 'lod_tree_large'));
    assert.equal(branches.length, 15);
    const stem = new Object3D(), branch = new Object3D();
    const quarters = branches.map((small) => {
        placeSmallBranch(branch, small, stem, 1);
        const ahead = stem.position.clone().set(0, 1, 0).applyQuaternion(branch.quaternion);
        return (ahead.x > 0 ? 1 : 0) + (ahead.z > 0 ? 2 : 0);
    });
    assert.equal(new Set(quarters).size, 4);
});

test('a small branch keeps its place on a stem that falls', () => {
    const [small] = branchesOf(trees[0]);
    const stem = new Object3D(), branch = new Object3D();
    placeSmallBranch(branch, small, stem, 10);
    const before = branch.position.length();
    stem.position.set(5, 1, 2);
    stem.rotateZ(Math.PI / 2);
    placeSmallBranch(branch, small, stem, 10);
    assert.ok(Math.abs(branch.position.distanceTo(stem.position) - before) < 1e-6);
});
