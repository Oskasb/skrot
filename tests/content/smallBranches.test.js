// The small branches of the trees: as many as the document says, of models their batch has, on the stem and all around it.

import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Object3D} from '../../libs/three/core/Object3D.js';
import {placeSmallBranch, smallBranches, toPlaced} from '../../client/js/game/world/woods/SmallBranches.js';
import {JOINT} from '../../client/js/game/world/woods/TrunkShape.js';
import {addComponents, addSmallBranches, allParts, isBroken, standTree} from '../../client/js/game/world/woods/TreeParts.js';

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

test('every small branch has a physics primitive that starts outside the stem', () => {
    for (const tree of trees) {
        const {trunks} = read(`models/batches/${tree.batch}.json`);
        for (const {model} of branchesOf(tree)) {
            assert.ok(trunks[model], `${tree.id}: ${model}`);
            assert.ok(trunks[model].from[1] > 0.1);
        }
    }
});

test('small branches placed by hand are where the document lists them', () => {
    for (const tree of trees) {
        const arranged = branchesOf(tree);
        const listed = branchesOf({...tree, small_branches: {...tree.small_branches, placed: toPlaced(arranged)}});
        assert.equal(listed.length, arranged.length);
        listed.forEach((branch, i) => {
            assert.equal(branch.model, arranged[i].model);
            assert.equal(branch.part, arranged[i].part);
            branch.position.forEach((v, n) => assert.ok(Math.abs(v - arranged[i].position[n]) < 1e-3));
            const same = branch.quaternion.reduce((sum, v, n) => sum + v * arranged[i].quaternion[n], 0);
            assert.ok(Math.abs(same) > 0.99999);
        });
    }
});

test('a tree that lost a small branch is broken until it stands again', () => {
    const origin = new Object3D();
    const tree = {position: origin.position, quaternion: origin.quaternion, size: 10, parts: [], small: null};
    addComponents(tree, 'a', 'b');
    addSmallBranches(tree, branchesOf(trees[0]));
    assert.equal(tree.parts[1].position.y, 10 * JOINT);
    assert.equal(allParts(tree).length, 2 + tree.small.length);
    tree.small[0].broken = true;
    assert.ok(isBroken(tree));
    standTree(tree);
    assert.ok(!isBroken(tree));
});
