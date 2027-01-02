// Where a collapsed building comes to lie.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layRubble } from '../../client/js/game/world/sites/Rubble.js';
import { Object3D, Vector3 } from '../../libs/three/Three.Core.js';

/** A tower of floors with walls around them. */
function tower(floors) {
	const shapes = [];
	const add = (x, y, z, w, h, d) => {
		const shape = new Object3D();
		shape.position.set(1000 + x, 50 + y, 2000 + z);
		shape.scale.set(w, h, d);
		shapes.push(shape);
	};
	for (let i = 0; i < floors; i++) {
		add(0, i * 7, 0, 20, 1, 20);
		for (const side of [-1, 1]) {
			add(side * 10, i * 7 + 3.5, 0, 0.5, 6, 12);
			add(0, i * 7 + 3.5, side * 10, 12, 6, 0.5);
		}
	}
	return shapes;
}

function seeded() {
	let seed = 1;
	return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

test('all of it lies flat on a low pile where it stood, and what does not fit breaks', () => {
	const shapes = tower(20);
	const places = layRubble(shapes, () => 50, seeded());
	const kept = places.filter(({ breaks }) => !breaks);
	assert.equal(places.length, shapes.length);
	assert.ok(kept.length > 5 && kept.length < shapes.length / 2, `${kept.length} kept`);
	for (const { rest } of kept) {
		assert.ok(rest.position.y > 50 && rest.position.y < 58, `${rest.position.y}`);
		assert.ok(Math.hypot(rest.position.x - 1000, rest.position.z - 2000) < 20);
		const { x, y, z } = rest.scale;
		const thin = new Vector3(+(x < y && x < z), +(y < x && y < z), +(z < x && z < y)).applyQuaternion(rest.quaternion);
		assert.ok(Math.abs(thin.y) > 0.95, 'its thin side is up');
	}
});

test('higher shapes start to fall later', () => {
	const places = layRubble(tower(20), () => 50, seeded());
	assert.ok(places.at(-1).delay > places[0].delay + 1);
});
