// The stories (data/json/assets/story): their three layers fit together, and every ending can be played.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStory } from '../../tools/story/storyChecks.js';
import { StoryMachine } from '../../client/js/game/story/StoryMachine.js';
import { alongRunway, nearerEnd } from '../../client/js/application/utils/LandingRunway.js';
import { FlightRoute } from '../../client/js/game/story/FlightRoute.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = path.join(ROOT, 'data/json/assets');
const read = (file) => JSON.parse(fs.readFileSync(path.join(ASSETS, file), 'utf8')).data;
const stories = fs.readdirSync(path.join(ASSETS, 'story/narratives')).map((file) => {
	const narrative = read('story/narratives/' + file);
	const details = read(`story/details/${narrative.details}.json`);
	return { concept: read(`story/concepts/${details.concept}.json`), details, narrative };
});
const training = stories.find(({ narrative }) => narrative.id === 'narrative_atoll_training');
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
	assert.match(broken(({ narrative }) => { narrative.checkpoints.push({ id: 'tea', label: '' }); }), /no state reaches the checkpoint "tea"/);
	assert.match(broken(({ narrative }) => { delete narrative.places[0].runway; }), /needs a place with a runway/);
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

test('the checks find what does not fit in carrying, targets and quests', () => {
	const broken = (change) => {
		const story = structuredClone(training);
		change(story.narrative, (id) => story.narrative.states.find((state) => state.id === id));
		return checkStory(story).map(({ text }) => text).join('\n');
	};
	assert.match(broken((narrative, state) => { state('carry').carry = 'hay'; }), /no cargo "hay"/);
	assert.match(broken((narrative, state) => { state('tunnan_take_off').enter.shift(); }), /nothing RAISEs the targets "tanks"/);
	assert.match(broken((narrative, state) => { state('range_quest').enter[0].quest = 'nap'; }), /no quest "nap"/);
	assert.match(broken((narrative, state) => { state('choose').triggers[0].unless = ['lunch']; }), /no checkpoint "lunch"/);
	assert.match(broken((narrative, state) => { state('tunnan_crashed').ending.retry = 'bed'; }), /no state "bed"/);
	assert.match(broken((narrative) => { delete narrative.places.find(({ id }) => id === 'enterprise').ship; narrative.places.at(-1).pos = [0, 0, 0]; }), /needs a place with a runway or a ship/);
});

/** Plays the training. What happens is 'TYPE' or 'TYPE of what', e.g. 'TALKED cliff'. */
function train(happenings, from = {}) {
	const visited = [];
	const machine = new StoryMachine(training.narrative, ({ id }) => visited.push(id), from.reached);
	machine.start(from.state);
	for (const happening of happenings) {
		const [type, of] = happening.split(' ');
		machine.update(type === 'TIMER' ? 1000 : 0.01, (trigger) => trigger.type === type
			&& (!of || [trigger.actor, trigger.piece, trigger.cargo, trigger.targets].includes(of)));
	}
	return { last: visited.at(-1), visited, reached: machine.reached, markers: machine.markers().map(({ target }) => target) };
}
const LOADED = ['DELIVERED', 'DELIVERED', 'TIMER'];
const RANGE = ['TALKED cliff', 'QUEST_ACCEPTED', 'TALKED cliff', 'HIT', 'HIT', 'HIT', 'HIT'];
const TUNNAN = ['TALKED gubben', 'QUEST_ACCEPTED', 'BOARDED', 'AIRBORNE', 'NEAR', 'HIT', 'LINED_UP', 'LANDED', 'TALKED gubben'];
const TO_SHIP = ['BOARDED', 'AIRBORNE', 'TIMER', 'TIMER', 'TIMER', 'TIMER', 'TIMER', 'NEAR', 'LANDED', 'TIMER'];

test('Training on the atoll: either training is enough, and the other can be done after', () => {
	assert.equal(train(LOADED).last, 'choose');
	assert.deepEqual(train(LOADED).markers, ['cliff', 'gubben']);
	for (const [first, second, left] of [[RANGE, TUNNAN, 'gubben'], [TUNNAN, RANGE, 'cliff']]) {
		const one = train([...LOADED, ...first, 'TIMER', 'TIMER']);
		assert.equal(one.last, 'waiting');
		assert.deepEqual(one.markers, ['tomcat', left]);
		const both = train([...LOADED, ...first, 'TIMER', 'TIMER', ...second, 'TIMER']);
		assert.equal(both.last, 'waiting', 'the admiral does not call again');
		assert.equal(both.visited.filter((id) => id === 'summons').length, 1);
		assert.deepEqual(both.markers, ['tomcat']);
		assert.equal(train([...LOADED, ...first, 'TIMER', 'TIMER', ...TO_SHIP]).last, 'to_be_continued');
	}
	assert.equal(train([...LOADED, 'TALKED cliff', 'QUEST_DECLINED', 'TALKED gubben']).last, 'tunnan_quest');
	assert.equal(train([...LOADED, ...RANGE, 'TIMER', 'TIMER', 'TALKED gubben', 'QUEST_DECLINED']).last, 'waiting');
});

test('Training on the atoll: a crash costs the flight, not what was done before', () => {
	const crash = train([...LOADED, ...TUNNAN.slice(0, 5), 'CRASHED']);
	assert.equal(crash.last, 'tunnan_crashed');
	const { ending } = training.narrative.states.find(({ id }) => id === crash.last);
	const again = { state: ending.retry, reached: [...crash.reached] };
	assert.equal(train([], again).last, 'tunnan_board');
	assert.ok(train([], again).reached.has('ammo_loaded'));
	const late = train([...LOADED, ...RANGE, 'TIMER', 'TIMER', ...TO_SHIP.slice(0, 4), 'CRASHED']);
	assert.equal(late.last, 'f14_crashed');
	assert.deepEqual(train([], { state: 'waiting', reached: [...late.reached] }).markers, ['tomcat', 'gubben']);
});

test('Defend the City: each way it can go', () => {
	const begin = ['TALKED', 'QUEST_ACCEPTED', 'BOARDED'];
	const kill = [...begin, 'AIRBORNE', 'NEAR', 'LINED_UP', 'DESTROYED', 'TIMER'];
	const ends = (happenings) => play(defend.narrative, happenings).ending?.result;
	const last = (happenings) => play(defend.narrative, happenings).visited.at(-1);
	assert.equal(last([...kill, 'LINED_UP', 'LANDED', 'TALKED', 'TIMER']), 'city_saved');
	assert.equal(last([...begin, 'AIRBORNE', 'DESTROYED', 'TIMER', 'LANDED', 'TALKED', 'TIMER']), 'city_saved', 'a long shot');
	assert.equal(last([...kill, 'ON_FOOT', 'TALKED', 'TIMER']), 'city_saved', 'down somewhere else');
	assert.equal(last([...kill, 'LINED_UP', 'CRASHED']), 'plane_lost');
	assert.equal(last([...begin, 'AIRBORNE', 'DESTROYED', 'CRASHED']), 'plane_lost');
	assert.equal(ends(kill), undefined, 'it is over after the debrief');
	assert.equal(ends([...begin, 'AIRBORNE', 'NEAR', 'BOMBS_DROPPED', 'TIMER']), 'FAIL');
	assert.equal(ends(['TALKED', 'QUEST_ACCEPTED', 'BOMBS_DROPPED', 'TIMER']), 'FAIL', 'the bomber does not wait');
	assert.equal(ends([...begin, 'CRASHED']), 'FAIL');
	assert.equal(ends([...begin, 'AIRBORNE', 'CRASHED']), 'FAIL');
	assert.deepEqual(play(defend.narrative, ['TALKED', 'QUEST_DECLINED', 'TALKED']).visited, ['meeting', 'quest', 'meeting', 'quest']);
	assert.deepEqual(play(defend.narrative, [...begin, 'ON_FOOT', 'BOARDED']).visited.slice(-3), ['take_off', 'choose_plane', 'take_off']);
});

test('Defend the City: the checkpoints are reached one after the other', () => {
	const machine = new StoryMachine(defend.narrative, () => {});
	machine.start();
	const reached = () => machine.checkpoints().filter((checkpoint) => checkpoint.reached).map(({ id }) => id);
	const order = defend.narrative.checkpoints.map(({ id }) => id);
	assert.deepEqual(order, ['take_off', 'target_approach', 'target_lineup', 'target_destroyed', 'runway_lineup', 'landed', 'debrief']);
	const steps = ['AIRBORNE', 'NEAR', 'LINED_UP', 'DESTROYED', 'LINED_UP', 'LANDED', 'TALKED'];
	const happen = (type) => machine.update(type === 'TIMER' ? 1000 : 0.01, (trigger) => trigger.type === type);
	for (const type of ['TALKED', 'QUEST_ACCEPTED', 'BOARDED']) happen(type);
	assert.deepEqual(reached(), []);
	steps.forEach((type, i) => {
		happen(type);
		assert.deepEqual(reached(), order.slice(0, i + 1));
		if (type === 'DESTROYED') happen('TIMER');
	});
});

test('the way in to a runway', () => {
	const { runway } = defend.narrative.places[0];
	const [[x, z], [far]] = runway.ends;
	assert.equal(nearerEnd(runway, x - 3000, z + 200), 0);
	assert.equal(nearerEnd(runway, far + 3000, z), 1);
	const east = alongRunway(runway, 0, x - 3000, z + 200);
	assert.deepEqual([east.before, east.aside, east.length], [3000, 200, far - x]);
	const west = alongRunway(runway, 1, far + 1000, z + 200);
	assert.ok(Math.abs(west.before - 1000) < 1e-6 && Math.abs(west.aside + 200) < 1e-6, 'from the other side it is to the left');
	assert.ok(alongRunway(runway, 0, x + 100, z).before < 0);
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
