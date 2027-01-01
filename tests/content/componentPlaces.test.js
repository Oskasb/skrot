// The trunk and the upper part of a tree where its document puts them, with the small branches that grow on them.

import test from 'node:test';
import assert from 'node:assert/strict';
import {Object3D} from '../../libs/three/core/Object3D.js';
import {componentPlaces, jointOnTrunk, placeComponent} from '../../client/js/game/world/woods/ComponentPlaces.js';
import {placeSmallBranch, smallBranches, toPlaced} from '../../client/js/game/world/woods/SmallBranches.js';
import {addComponents} from '../../client/js/game/world/woods/TreeParts.js';
import {JOINT, trunkShape} from '../../client/js/game/world/woods/TrunkShape.js';

const STEM = {shape: 'capsule', radius: 0.05, from: [0, 0, 0], to: [0, 0.8, 0]};
const SPEC = {models: ['small'], count: 6, heights: [0.2, 1], sizes: [0.5, 0.3], tilts: [70, 20]};
const MOVED = {
    trunk: {pos: [0.1, 0, 0], rot: [0, 0, 0.2], scale: [2, 1.5, 2]},
    branch: {pos: [-0.1, 0.7, 0.05], rot: [0.3, 1, 0], scale: [1, 0.8, 1]}
};
const near = (a, b, within = 1e-3) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < within, `${a} is not ${b}`));

/** Where the small branches are drawn on a tree of size 1 at the origin. */
function drawn(branches, places) {
    const parts = places.map((place) => {
        const part = new Object3D();
        placeComponent(part, place, 1);
        return part;
    });
    return branches.map((branch) => {
        const object = new Object3D();
        placeSmallBranch(object, branch, parts[branch.part], 1);
        return object;
    });
}

test('a tree whose document moves nothing has its upper part at the joint', () => {
    const [trunk, upper] = componentPlaces();
    assert.deepEqual([trunk.pos, upper.pos], [[0, 0, 0], [0, JOINT, 0]]);
    assert.equal(jointOnTrunk([trunk, upper]), JOINT);
    assert.deepEqual(componentPlaces({trunk: MOVED.trunk})[1].pos, [0, JOINT, 0]);
});

test('components stand where the document has them, on a tree that is turned too', () => {
    const tree = {position: new Object3D().position.set(10, 2, 0), quaternion: new Object3D().rotateY(Math.PI / 2).quaternion, size: 10};
    addComponents(tree, 'a', 'b', componentPlaces(MOVED));
    near(tree.parts[0].position.toArray(), [10, 2, -1]);
    near(tree.parts[0].scale.toArray(), [20, 15, 20]);
    near(tree.parts[1].position.toArray(), [10.5, 9, 1]);
});

test('small branches stay on the stem of a component that is moved, turned and scaled', () => {
    const places = componentPlaces(MOVED);
    const branches = smallBranches('tree', SPEC, [STEM, STEM], places);
    assert.deepEqual([...new Set(branches.map(({part}) => part))], [0, 1]);
    drawn(branches, places).forEach((object, i) => { // the stem is the y axis of its model
        const {pos, quaternion} = places[branches[i].part];
        const onStem = object.position.sub(new Object3D().position.fromArray(pos)).applyQuaternion(quaternion.clone().invert());
        near([onStem.x, onStem.z], [0, 0], 1e-9);
    });
});

test('listed one by one, they are where they were', () => {
    const places = componentPlaces(MOVED);
    const branches = smallBranches('tree', SPEC, [STEM, STEM], places);
    const listed = smallBranches('tree', {...SPEC, placed: toPlaced(branches, places)}, [STEM, STEM], places);
    const was = drawn(branches, places);
    drawn(listed, places).forEach((object, i) => {
        assert.equal(listed[i].part, branches[i].part);
        near(object.position.toArray(), was[i].position.toArray());
        assert.ok(Math.abs(object.quaternion.dot(was[i].quaternion)) > 0.9999);
    });
});

test('the trunk\'s primitive has its scale, and ends where the upper part starts', () => {
    const places = componentPlaces({trunk: {pos: [0, 0, 0], rot: [0, 0, 0], scale: [2, 1.5, 2]}});
    const shape = trunkShape(STEM, [20, 15, 20], jointOnTrunk(places));
    assert.ok(Math.abs(shape.length - JOINT * 10) < 1e-9);
    assert.ok(Math.abs(shape.radius - 1) < 1e-9);
    const low = componentPlaces({branch: {pos: [0, -0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1]}});
    assert.ok(trunkShape(STEM, 10, jointOnTrunk(low)).length > 0);
});
