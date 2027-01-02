// What the shapes of buildings take, and what is kept of it while a building is away.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitpointsOf, blastDamage, impactShare } from '../../client/js/game/world/sites/ShapeDamage.js';
import { BuildingState } from '../../client/js/game/world/sites/BuildingState.js';

test('bigger shapes take more, but not in proportion to their mass', () => {
	assert.equal(hitpointsOf({ x: 1, y: 1, z: 1 }, 200), 200);
	assert.equal(hitpointsOf({ x: 2, y: 2, z: -2 }, 200), 400);
});

test('a bomb breaks a wall near it, and not one at the edge of its blast', () => {
	const wall = hitpointsOf({ x: 12, y: 6, z: 0.5 }, 200);
	assert.ok(blastDamage(0.8, 600) > wall);
	assert.ok(blastDamage(0.2, 600) < wall);
	assert.equal(blastDamage(-1, 600), 0);
});

test('a small fall does no harm, a deep one breaks anything, going faster is no impact', () => {
	assert.equal(impactShare(2), 0);
	assert.ok(impactShare(8) > 0.3 && impactShare(8) < 1);
	assert.equal(impactShare(30), 1);
	assert.equal(impactShare(-20), 0);
});

test('damage adds up and broken shapes stay broken while the building is away', () => {
	const state = new BuildingState();
	assert.equal(state.damage('1_0', 40), 40);
	assert.equal(state.damage('1_0', 40), 80);
	assert.ok(!state.isDisturbed, 'it looks as built');
	assert.ok(state.isTouched, 'but is made whole when a scenario loads');
	state.breakShape('1_0');
	assert.ok(state.isBroken('1_0') && state.isDisturbed);
	state.forgetStructure(1);
	assert.ok(!state.isTouched);
});
