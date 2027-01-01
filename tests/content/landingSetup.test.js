// The approaches the landing setup offers: on a runway that is flat, clear of the terrain all the way in.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runwayApproach, approachGround, glideHeight } from '../../client/js/application/utils/LandingRunway.js';

const read = (path) => fs.readFileSync(new URL('../../data/' + path, import.meta.url));
const setup = JSON.parse(read('json/assets/game/landing/landing_setup.json')).data;
const doc = (id) => JSON.parse(read(`json/assets/world/terrain/${id}.json`)).data;
// Every terrain of the world, at its origin.
const terrains = JSON.parse(read('json/assets/world/world_main.json')).data.terrains.map(({ terrain, origin }) => {
	const grid = doc(doc(terrain).heights);
	const bytes = read(`assets/terrain/${grid.heights}.r32`);
	return { ...grid, origin, samples: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)) };
});

const HALF_WIDTH = 60;     // m to each side of the centreline
const FINAL = 600;         // m before the touchdown point, from where on it is close to the ground
const CLEARANCE = 25;      // m over the ground (its trees) or the sea before that

/** Height of the ground, or of the sea over it and between the terrains. */
function surfaceAt(x, z) {
	for (const { origin, spacing, width, height, samples } of terrains) {
		const i = Math.round((x - origin[0]) / spacing), j = Math.round((z - origin[1]) / spacing);
		if (i >= 0 && j >= 0 && i < width && j < height) return Math.max(0, samples[j * width + i]);
	}
	return 0;
}

const approaches = setup.runways.flatMap((runway) => runway.over.map((over) => ({ name: `${runway.label} over end ${over}`, runway, over, approach: runwayApproach(runway, over, setup.touchdown) })));

test('an approach comes in over its threshold and lands towards the other', () => {
	const runway = { ends: [[1000, 500], [3000, 500]] };
	const east = runwayApproach(runway, 0, 300);
	assert.deepEqual([east.aim, east.bearing, east.compass, east.length], [[1300, 500], 90, 'east', 2000]);
	assert.deepEqual(approachGround(east, 2000), [-700, 500]);
	const west = runwayApproach(runway, 1, 300);
	assert.deepEqual([west.aim, west.bearing, west.compass], [[2700, 500], 270, 'west']);
	assert.equal(runwayApproach({ ends: [[0, 0], [0, 1000]] }, 1, 0).compass, 'north');
	assert.ok(Math.abs(glideHeight(1000, 45) - 1000) < 1e-6);
});

test('the offered runways are on land', () => {
	for (const { name, approach } of approaches) assert.ok(surfaceAt(...approach.aim) > 1, name);
});

test('the offered runways are level from threshold to threshold', () => {
	for (const { name, approach } of approaches) {
		const y = surfaceAt(...approach.aim);
		for (let d = setup.touchdown; d >= setup.touchdown - approach.length; d -= 10) {
			assert.ok(Math.abs(surfaceAt(...approachGround(approach, d)) - y) < 1, `${name}: ${d} m`);
		}
	}
});

test('every offered approach is clear of the terrain', () => {
	const farthest = Math.max(...setup.distances);
	for (const { name, approach } of approaches) {
		const y = surfaceAt(...approach.aim);
		for (const glideslope of setup.glideslopes) {
			for (let d = FINAL; d <= farthest; d += 10) {
				const [x, z] = approachGround(approach, d);
				for (const side of [-HALF_WIDTH, 0, HALF_WIDTH]) {
					const clear = y + glideHeight(d, glideslope) - surfaceAt(x - approach.dir[1] * side, z + approach.dir[0] * side);
					assert.ok(clear > CLEARANCE, `${name}, ${glideslope} degrees: ${clear.toFixed(0)} m at ${d} m`);
				}
			}
		}
	}
});
