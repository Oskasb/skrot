// The main menu (game:MainMenu) and its ground attack (game:AttackSetup): all it offers is there, and every run-in is
// clear of the terrain.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { approachGround, levelApproach, runwayApproach } from '../../client/js/application/utils/LandingRunway.js';
import { attackForm } from '../../client/js/application/ui/dom/AttackSetup.js';
import { landingForm } from '../../client/js/application/ui/dom/LandingSetup.js';
import { surfaceAt } from './worldHeights.js';

const game = new URL('../../data/json/assets/', import.meta.url);
const read = (path) => JSON.parse(fs.readFileSync(new URL(path, game))).data;
const menu = read('game/menu/main_menu.json');
const attack = read('game/attack/attack_setup.json');
const FOLDERS = { APPLY_SCENARIO: 'game/scenarios/', START_STORY: 'story/narratives/', LANDING: 'game/landing/', ATTACK: 'game/attack/' };

test('the sections, and something behind every entry', () => {
	assert.deepEqual(menu.sections.map(({ label }) => label), ['Carrier Ops', 'Airport Ops', 'Ground Attack', 'Story']);
	const entries = menu.sections.flatMap((section) => section.entries || [section]).concat(menu.tools);
	for (const { label, call, select, setup } of entries) {
		const file = FOLDERS[setup ? setup.kind : call] + (setup ? setup.id : select) + '.json';
		assert.ok(fs.existsSync(new URL(file, game)), `${label}: ${file}`);
	}
	assert.ok(menu.times.some(({ select }) => select === menu.time));
});

test('a form turns any stored choice into one the setup offers', () => {
	for (const [form, setup] of [[attackForm, attack], [landingForm, read('game/landing/landing_setup.json')]]) {
		const choice = form.validChoice(setup, { plane: 'Zeppelin', target: 'Moon', runway: 'Moon', distance: -1 });
		for (const { key, options } of form.rows(setup, choice)) assert.ok(options.some(({ value }) => value === choice[key]), key);
		assert.deepEqual(form.validChoice(setup, choice), choice);
		assert.ok(form.summary(setup, choice).length > 20);
		assert.equal(form.chosen(setup, choice).controllables[0].auto_launch, true);
	}
});

test('an attack has the chosen aircraft first, then every target with its armour', () => {
	const choice = attackForm.validChoice(attack, { target: 'Sherman tanks', plane: 'B52' });
	const { controllables: [player, ...targets], attack: mission } = attackForm.chosen(attack, choice);
	assert.equal(player.id, 'controllable_b52');
	assert.equal(mission.targets, targets.length);
	assert.ok(targets.length > 1 && targets.every(({ id, armour, auto_launch }) => id === 'controllable_sherman' && armour.strength > 0 && !auto_launch));
});

test('a bearing is the direction a runway has on the map', () => {
	const east = levelApproach([0, 0], 90), runway = runwayApproach({ ends: [[0, 0], [1000, 0]] }, 0, 0);
	assert.equal(runway.bearing, 90);
	assert.ok(Math.hypot(east.dir[0] - runway.dir[0], east.dir[1] - runway.dir[1]) < 1e-9);
});

test('targets stand on the ground, and every run-in is clear of it', () => {
	for (const { label, at, bearing, pieces } of attack.targets) {
		for (const { piece, pos } of pieces) {
			const above = pos[1] - surfaceAt(pos[0], pos[2]);
			assert.ok(surfaceAt(pos[0], pos[2]) > 1 && above > 0.3 && above < 6, `${label}: ${piece} ${above}`);
		}
		const approach = levelApproach(at, bearing), height = surfaceAt(...at) + attack.height;
		for (let d = -1500; d <= Math.max(...attack.distances); d += 25) {
			assert.ok(height - surfaceAt(...approachGround(approach, d)) > 250, `${label}: ${d} m`);
		}
	}
});
