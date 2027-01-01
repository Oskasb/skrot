// Amber Atoll as it is in the documents: what stands on land stands on land, what stands in the water reaches it, and
// every site is on a terrain of its own.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodePng, encodePng } from '../../tools/content/png.js';

const url = (path) => new URL('../../data/' + path, import.meta.url);
const WORLD = 'json/assets/world/';
const doc = (path) => JSON.parse(fs.readFileSync(url(WORLD + path), 'utf8')).data;
const grid = doc('terrain/terrain_heights_atoll.json');
const bytes = fs.readFileSync(url(`assets/terrain/${grid.heights}.r32`));
const heights = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const heightAt = (x, z) => heights[Math.round(z / grid.spacing) * grid.width + Math.round(x / grid.spacing)];
const sites = fs.readdirSync(url(WORLD + 'sites')).filter((f) => f.endsWith('.json')).map((f) => doc(`sites/${f}`));
const atoll = sites.filter((s) => s.terrain === 'terrain_atoll');

test('every site names a terrain that exists', () => {
	for (const s of sites) assert.ok(fs.existsSync(url(`${WORLD}terrain/${s.terrain}.json`)), s.id);
	assert.ok(atoll.length >= 6);
});

test('the sea surrounds the atoll to the edge of its terrain', () => {
	for (let i = 0; i < grid.width; i++) {
		for (const k of [i, i * grid.width, i * grid.width + grid.width - 1, (grid.height - 1) * grid.width + i]) assert.ok(heights[k] < -150);
	}
});

test('its buildings stand on land, or in water their posts reach the bottom of', () => {
	const POSTS = -7; // m: the lower ends in atollBuildings.js
	for (const site of atoll) {
		for (const id of site.buildings) {
			const b = doc(`sites/${site.id}/${id}.json`);
			const ground = heightAt(site.pos[0] + b.pos[0], site.pos[2] + b.pos[2]);
			if (b.pos[1] === 0) assert.ok(ground > 0.2, `${id}: ground at ${ground.toFixed(1)} m`);
			else {
				assert.equal(site.pos[1] + b.pos[1], 0, `${id} is placed from sea level`);
				assert.ok(ground > POSTS, `${id}: bottom at ${ground.toFixed(1)} m`);
				if (b.entry_id === 'building_stilt_hut') assert.ok(ground < 1.5, `${id}: ground at ${ground.toFixed(1)} m`);
			}
		}
	}
});

test('a PNG that is written reads the same', () => {
	const rgba = Uint8Array.from({ length: 5 * 3 * 4 }, (_, i) => (i * 37) % 256);
	const back = decodePng(encodePng(5, 3, rgba));
	assert.deepEqual([back.width, back.height, [...back.rgba]], [5, 3, [...rgba]]);
});
