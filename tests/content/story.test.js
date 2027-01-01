// The stories (data/json/assets/story): their three layers fit together, and every ending can be played.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStory } from '../../tools/story/storyChecks.js';
import { StoryMachine } from '../../client/js/game/story/StoryMachine.js';
import { FlightRoute } from '../../client/js/game/story/FlightRoute.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = path.join(ROOT, 'data/json/assets');
const read = (file) => JSON.parse(fs.readFileSync(path.join(ASSETS, file), 'utf8')).data;
const stories = fs.readdirSync(path.join(ASSETS, 'story/narratives')).map((file) => {
	const narrative = read('story/narratives/' + file);
	const details = read(`story/details/${narrative.details}.json`);
	return { concept: read(`story/concepts/${details.concept}.json`), details, narrative };
});
const defend = stories.find(({ narrative }) => narrative.id === 'narrative_defend_city');

for (const story of stories) {
	test(`the layers of ${story.narrative.id} fit together`, () => assert.deepEqual(checkStory(story), []));
}

test('the checks find what does not fit', () => {
	const broken = (change) => {
		const story = structuredClone(defend);
		change(story);
		return checkStory(story).map(({ text }) => text).join('\n');
	};
	assert.match(broken(({ narrative }) => { narrative.states[0].triggers[0].goto = 'nowhere'; }), /no state "nowhere"/);
	assert.match(broken(({ concept }) => { concept.outcomes.push({ id: 'draw', result: 'FAIL', title: '', description: '' }); }), /no beat leads to the outcome "draw"/);
	assert.match(broken(({ narrative }) => { narrative.states = narrative.states.filter(({ id }) => id !== 'crashed'); }), /no state plays the beat "crash"/);
	assert.match(broken(({ narrative }) => { narrative.states.find(({ id }) => id === 'city_saved').ending.result = 'FAIL'; }), /ends with FAIL/);
	assert.match(broken(({ details }) => { details.beats[0].next = [{ when: '', beat: 'crash' }]; }), /does not lead to "quest"/);
});

/** Plays a story with what happens in turn: trigger types, each true for one look. Returns the states. */
function play(narrative, happenings) {
	const visited = [];
	const machine = new StoryMachine(narrative, ({ id }) => visited.push(id));
	machine.start();
	for (const type of happenings) machine.update(type === 'TIMER' ? 1000 : 0.01, (trigger) => trigger.type === type);
	return { visited, ending: machine.state.ending };
}

test('Defend the City: each way it can go', () => {
	const begin = ['TALKED', 'QUEST_ACCEPTED', 'BOARDED'];
	const ends = (happenings) => play(defend.narrative, happenings).ending?.result;
	assert.equal(ends([...begin, 'AIRBORNE', 'DESTROYED', 'TIMER']), 'SUCCESS');
	assert.equal(ends([...begin, 'AIRBORNE', 'BOMBS_DROPPED', 'TIMER']), 'FAIL');
	assert.equal(ends(['TALKED', 'QUEST_ACCEPTED', 'BOMBS_DROPPED', 'TIMER']), 'FAIL', 'the bomber does not wait');
	assert.equal(ends([...begin, 'CRASHED']), 'FAIL');
	assert.equal(ends([...begin, 'AIRBORNE', 'CRASHED']), 'FAIL');
	assert.deepEqual(play(defend.narrative, ['TALKED', 'QUEST_DECLINED', 'TALKED']).visited, ['meeting', 'quest', 'meeting', 'quest']);
	assert.deepEqual(play(defend.narrative, [...begin, 'ON_FOOT', 'BOARDED']).visited.slice(-3), ['take_off', 'choose_plane', 'take_off']);
	assert.equal(play(defend.narrative, [...begin, 'AIRBORNE', 'DESTROYED', 'CRASHED']).visited.at(-1), 'falling', 'beaten is beaten');
});

test('the B-52 passes over its target in time, high enough over the ground', () => {
	const { route, bombs } = defend.narrative.aircraft[0];
	const flight = new FlightRoute(route.points, route.speed);
	const heights = read('world/terrain/terrain_heights_w01_20.json');
	const file = fs.readFileSync(path.join(ROOT, 'data/assets/terrain', heights.heights + '.r32'));
	const grid = new Float32Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
	const ground = () => {
		const i = Math.round(flight.x / heights.spacing), j = Math.round(flight.z / heights.spacing);
		return i < 0 || j < 0 || i >= heights.width || j >= heights.height ? 0 : grid[j * heights.width + i];
	};
	let closest = Infinity, when = 0, clear = Infinity;
	for (let t = 0; t < 500; t += 0.1) {
		flight.step(0.1);
		const distance = Math.hypot(flight.x - bombs.target[0], flight.z - bombs.target[1]);
		if (distance < closest) [closest, when] = [distance, t];
		clear = Math.min(clear, flight.y - ground());
	}
	assert.ok(closest < 450, `passes ${closest} m from it`);
	assert.ok(when > 240 && when < 420, `after ${when} s`);
	assert.ok(clear > 200, `${clear} m over the ground`);
});
