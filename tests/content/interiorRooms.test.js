// The rooms aboard the carrier (tools/content/interiors): the pilot gets from each to every other on foot, and the boxes
// that carry them stay out of the body's inertia.

import test from 'node:test';
import assert from 'node:assert/strict';
import { walkRooms } from '../../tools/content/interiors/interiorCheck.mjs';
import { readDoc } from '../../tools/content/interiors/shipMesh.mjs';

test('every room of the Enterprise is reached on foot, with nothing to fall from', () => {
	const { rooms, missing, edges } = walkRooms('vehicle_enterprise');
	assert.ok(rooms.length >= 2);
	assert.deepEqual(missing, []);
	assert.deepEqual(edges, []);
});

test('the boxes of rooms are named, and one shape of the ship still gives its inertia', () => {
	const { children } = readDoc('physical_enterprise').shapes[0];
	assert.equal(children.filter(({ shape, part }) => shape === 'box' && !part).length, 1);
	assert.ok(children.every(({ shape, part }) => shape === 'box' || !part));
});

test('scenarios that start aboard name a room there is', () => {
	const rooms = readDoc('points_cvn65_rooms').items.map((id) => readDoc(id).entry_id);
	for (const id of readDoc('scenario_walk_carrier').controllables) assert.ok(rooms.includes(readDoc(id).aboard));
});
