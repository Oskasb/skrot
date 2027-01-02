// The pilot of the hunt mode (HuntSpeed.js) with the numbers of flight_assist.json: it comes to its place behind the
// target and stays there. A plane on a line that begins at the target's speed, and slows down no harder than the numbers
// count on.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { speedBehind } from '../../client/js/game/player/HuntSpeed.js';

const { hunt, view, fine, modes } = JSON.parse(fs.readFileSync(new URL('../../data/json/assets/game/flight/flight_assist.json', import.meta.url), 'utf8')).data;
const STEP = 0.02, TARGET_SPEED = 180;

/** Flies for some minutes from ahead m short of its place; gives the nearest it came to the target and where it ended. */
function chase(ahead, hasBrake) {
	let speed = TARGET_SPEED;
	const slows = hasBrake ? hunt.slowing.brake.by : hunt.slowing.none.by;
	let nearest = Infinity;
	for (let time = 0; time < 400; time += STEP) {
		const off = speedBehind(hunt, ahead, Math.abs(ahead), TARGET_SPEED, hasBrake) - speed;
		speed += Math.max(-slows * STEP, Math.min(4 * STEP, off));
		ahead += (TARGET_SPEED - speed) * STEP;
		nearest = Math.min(nearest, ahead + hunt.behind);
	}
	return { nearest, ahead, speed };
}

for (const hasBrake of [true, false]) {
	test(`hunt settles behind the target, ${hasBrake ? 'with' : 'without'} a brake`, () => {
		for (const start of [400, 1500, 5000, 12000]) {
			const { nearest, ahead, speed } = chase(start, hasBrake);
			assert.ok(Math.abs(ahead) < 5, `from ${start} m it ends ${ahead.toFixed(0)} m off its place`);
			assert.ok(Math.abs(speed - TARGET_SPEED) < 2, `from ${start} m it ends at ${speed.toFixed(0)} m/s`);
			assert.ok(nearest > hunt.behind - 10, `from ${start} m it comes ${nearest.toFixed(0)} m near the target`);
		}
	});
}

test('what begins and what ends do not meet', () => {
	assert.ok(view.seen < view.lost && hunt.brake.off < hunt.brake.on && fine.within < fine.until);
	assert.ok(hunt.roll_answer.min <= hunt.roll_answer.start && hunt.roll_answer.start <= hunt.roll_answer.max);
	assert.equal(Object.keys(modes).length, 4);
});
