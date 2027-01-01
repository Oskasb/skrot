// What the physics moved stays moved while a building is away, until its document changes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BuildingState } from '../../client/js/game/world/sites/BuildingState.js';
import { Object3D } from '../../libs/three/core/Object3D.js';

test('poses are copies, kept until forgotten', () => {
	const state = new BuildingState(), doc = {}, part = new Object3D();
	state.setDocument(doc);
	part.position.set(1, 2, 3);
	state.store('1_0', part, true);
	part.position.set(9, 9, 9); // the pooled shape is used for something else
	state.setDocument(doc); // the building comes back
	assert.deepEqual(state.poseOf('1_0').position.toArray(), [1, 2, 3]);
	assert.equal(state.poseOf('1_0').falling, true);
	state.store('1_0', part, false);
	state.store('10_0', part, false);
	state.store('11_0', part, false);
	state.forgetStructure(1);
	assert.deepEqual([...state.poses.keys()], ['10_0', '11_0']);
	state.forget('10_0');
	assert.ok(state.isDisturbed);
	state.setDocument({}); // edited
	assert.ok(!state.isDisturbed);
});
