import test from 'node:test';
import assert from 'node:assert/strict';
import {GameAudioAdapter, siteAssetUrl} from '../../client/js/game/audio/GameAudioAdapter.js';
import {DomAudioControls} from '../../client/js/application/ui/dom/DomAudioControls.js';

class FakeTarget {
	constructor() {
		this.listeners = new Map();
	}

	addEventListener(type, callback) {
		if (!this.listeners.has(type)) this.listeners.set(type, new Set());
		this.listeners.get(type).add(callback);
	}

	removeEventListener(type, callback) {
		this.listeners.get(type)?.delete(callback);
	}

	dispatch(type, event = {}) {
		for (const callback of this.listeners.get(type) ?? []) callback(event);
	}
}

class FakeEngine {
	constructor(unlockResults = [true]) {
		this.context = null;
		this.unlockResults = unlockResults;
		this.unlockCalls = 0;
		this.gains = new Map();
		this.plays = [];
		this.listeners = [];
		this.disposed = false;
	}

	setBusGain(bus, gain) {
		this.gains.set(bus, gain);
	}

	setListener(pose) {
		this.listeners.push(pose);
	}

	play(cue, options = {}) {
		const voice = {
			cue,
			position: options.position,
			gain: options.gain,
			playbackRate: options.playbackRate,
			stopped: false,
			gainChanges: [],
			setPosition(position) { this.position = position; },
			setGain(gain, duration = 0) { this.gain = gain; this.gainChanges.push([gain, duration]); },
			setPlaybackRate(rate) { this.playbackRate = rate; },
			stop(duration = 0) { this.stopped = true; this.stopDuration = duration; },
		};
		this.plays.push(voice);
		return voice;
	}

	async unlock() {
		this.unlockCalls++;
		if (!this.context || this.context.state === 'closed') this.context = {state: 'suspended'};
		const unlocked = this.unlockResults.length ? this.unlockResults.shift() : true;
		if (unlocked) this.context.state = 'running';
		return unlocked;
	}

	async dispose() {
		this.disposed = true;
		if (this.context) this.context.state = 'closed';
	}
}

class FakeElement {
	constructor(tagName) {
		this.tagName = tagName.toUpperCase();
		this.children = [];
		this.listeners = new Map();
		this.attributes = {};
		this.removed = false;
	}

	append(...nodes) {
		this.children.push(...nodes);
	}

	setAttribute(name, value) {
		this.attributes[name] = value;
	}

	addEventListener(type, callback) {
		this.listeners.set(type, callback);
	}

	remove() {
		this.removed = true;
	}
}

const engineCue = {
	assets: ['/data/assets/audio/jet/jetbase_loop.ogg'], bus: 'effects', loop: true, gain: 0.45,
	spatial: {refDistance: 25, maxDistance: 1800, rolloffFactor: 1},
	throttleResponse: {gainAtIdle: 0.35, gainAtFullThrottle: 1, playbackRateAtIdle: 0.75, playbackRateAtFullThrottle: 1.45},
};
const ambienceCue = {assets: ['/data/assets/audio/ambience/hangar_amb.ogg'], bus: 'effects', loop: true, gain: 0.3};
const uiCue = {assets: ['/data/assets/audio/ui/HudPing.ogg'], bus: 'ui', loop: false, gain: 0.4};
const tick = () => new Promise((resolve) => setImmediate(resolve));

function makeAdapter({unlockResults = [true], storage = null, loadDocument, selected = null, pieces = []} = {}) {
	const engine = new FakeEngine(unlockResults);
	const windowTarget = new FakeTarget();
	const documentTarget = new FakeTarget();
	const callbacks = {camera: new Set(), frame: new Set()};
	const frameCallbacks = {
		addCameraCallback: (callback) => callbacks.camera.add(callback),
		removeCameraCallback: (callback) => callbacks.camera.delete(callback),
		addPrerenderCallback: (callback) => callbacks.frame.add(callback),
		unregisterPrerenderCallback: (callback) => callbacks.frame.delete(callback),
	};
	const docs = new Map([
		['audio_ui_ping', uiCue],
		['audio_jet_engine', engineCue],
		['audio_hangar_ambience', ambienceCue],
		['scenario_walk_carrier', {ambienceSound: 'audio_hangar_ambience'}],
	]);
	const loader = loadDocument ?? ((id, apply, onMissing) => docs.has(id) ? apply(docs.get(id)) : onMissing?.());
	const adapter = new GameAudioAdapter({
		engine,
		loadDocument: loader,
		getSelectedPiece: () => selected,
		getPieces: () => pieces,
		storage,
		windowTarget,
		documentTarget,
		frameCallbacks,
	});
	return {adapter, engine, windowTarget, documentTarget, callbacks, docs};
}

test('preferences persist safely, map effects to UI, and mute without losing stored gains', async () => {
	const stored = {value: JSON.stringify({master: 0.6, effects: 0.4, music: 0.3, voice: 0.2, muted: true})};
	const storage = {
		getItem: () => stored.value,
		setItem: (_, value) => { stored.value = value; },
	};
	const {adapter, engine} = makeAdapter({storage});
	assert.equal(engine.gains.get('master'), 0);
	assert.equal(engine.gains.get('effects'), 0.4);
	assert.equal(engine.gains.get('ui'), 0.4);
	adapter.setMuted(false);
	assert.equal(engine.gains.get('master'), 0.6);
	adapter.setGain('music', 0.75);
	assert.equal(JSON.parse(stored.value).music, 0.75);
	await adapter.dispose();

	const blocked = makeAdapter({storage: {getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }}});
	assert.deepEqual(blocked.adapter.getPreferences(), {master: 1, effects: 1, music: 1, voice: 1, muted: false});
	assert.equal(blocked.adapter.setGain('effects', 0.5), true);
	await blocked.adapter.dispose();
});

test('unlock retries on trusted gestures and does not replay a locked UI one-shot', async () => {
	const {adapter, engine, windowTarget, documentTarget} = makeAdapter({unlockResults: [false, true]});
	assert.equal(adapter.playUi(), false);
	documentTarget.visibilityState = 'visible';
	documentTarget.dispatch('visibilitychange');
	await tick();
	assert.equal(engine.unlockCalls, 0);
	windowTarget.dispatch('pointerdown', {isTrusted: true});
	await tick();
	assert.equal(engine.unlockCalls, 1);
	assert.equal(engine.plays.length, 0);
	documentTarget.dispatch('visibilitychange');
	await tick();
	assert.equal(engine.unlockCalls, 1);
	windowTarget.dispatch('keydown', {isTrusted: true});
	await tick();
	assert.equal(engine.unlockCalls, 2);
	assert.equal(adapter.playUi(), true);
	assert.equal(engine.plays.length, 1);
	engine.context.state = 'suspended';
	documentTarget.dispatch('visibilitychange');
	await tick();
	assert.equal(engine.unlockCalls, 3);
	assert.equal(engine.context.state, 'running');
	await adapter.dispose();
});

test('selected vehicle loops follow spooled throttle, final camera pose, and piece lifetime', async () => {
	const piece = {
		closed: false,
		json: {engineSound: 'audio_jet_engine'},
		propulsion: {left: {state: {throttle: 0.2}}, right: {state: {throttle: 0.6}}},
		getPos: () => ({x: 10, y: 20, z: 30}),
	};
	const pieces = [piece];
	const fixture = makeAdapter({selected: piece, pieces});
	fixture.adapter.update();
	assert.equal(fixture.engine.plays.length, 0);
	fixture.windowTarget.dispatch('pointerdown', {isTrusted: true});
	await tick();
	const voice = fixture.engine.plays[0];
	assert.equal(voice.cue, engineCue);
	assert.deepEqual(voice.position, [10, 20, 30]);
	assert.ok(Math.abs(voice.gain - 0.45 * (0.35 + (1 - 0.35) * 0.4)) < 0.000001);
	assert.ok(Math.abs(voice.playbackRate - (0.75 + (1.45 - 0.75) * 0.4)) < 0.000001);
	const camera = {
		position: {x: 4, y: 5, z: 6},
		up: {x: 0, y: 1, z: 0},
		getWorldDirection(target) { return target.set(0, 0, -1); },
	};
	for (const callback of fixture.callbacks.camera) callback(camera);
	assert.deepEqual(fixture.engine.listeners[0], {position: [4, 5, 6], forward: [0, 0, -1], up: [0, 1, 0]});
	piece.propulsion.left.state.throttle = 0.8;
	piece.propulsion.right.state.throttle = 1;
	fixture.adapter.update();
	assert.deepEqual(voice.position, [10, 20, 30]);
	assert.ok(voice.playbackRate > 1.3);
	piece.closed = true;
	fixture.adapter.update();
	assert.equal(voice.stopped, true);
	await fixture.adapter.dispose();
	assert.equal(fixture.callbacks.camera.size, 0);
	assert.equal(fixture.callbacks.frame.size, 0);
	assert.equal(fixture.windowTarget.listeners.get('pointerdown').size, 0);
});

test('a replaced audio context stops stale loops before reconciling desired vehicle audio', async () => {
	const piece = {closed: false, json: {engineSound: 'audio_jet_engine'}, propulsion: {}, getPos: () => ({x: 1, y: 2, z: 3})};
	const fixture = makeAdapter({selected: piece, pieces: [piece]});
	fixture.windowTarget.dispatch('pointerdown', {isTrusted: true});
	await tick();
	const firstVoice = fixture.adapter.engineVoice;
	assert.ok(firstVoice);
	fixture.engine.context.state = 'closed';
	fixture.adapter.update();
	assert.equal(firstVoice.stopped, true);
	fixture.windowTarget.dispatch('pointerdown', {isTrusted: true});
	await tick();
	assert.equal(fixture.engine.plays.length, 2);
	assert.notEqual(fixture.adapter.engineVoice, firstVoice);
	await fixture.adapter.dispose();
});

test('scenario ambience follows the latest scenario and stops when its owner closes', async () => {
	const pending = new Map();
	const loadDocument = (id, apply, onMissing) => {
		if (id === 'audio_ui_ping') apply(uiCue);
		else if (id === 'audio_hangar_ambience') apply(ambienceCue);
		else if (id.startsWith('scenario_')) pending.set(id, apply);
		else onMissing?.();
	};
	const fixture = makeAdapter({loadDocument});
	fixture.windowTarget.dispatch('pointerdown', {isTrusted: true});
	await tick();
	fixture.adapter.setScenario('scenario_old');
	fixture.adapter.setScenario('scenario_walk_carrier');
	pending.get('scenario_old')({ambienceSound: 'audio_hangar_ambience'});
	assert.equal(fixture.engine.plays.length, 0);
	pending.get('scenario_walk_carrier')({ambienceSound: 'audio_hangar_ambience'});
	const voice = fixture.engine.plays[0];
	assert.equal(voice.cue, ambienceCue);
	fixture.adapter.setScenario(null);
	assert.equal(voice.stopped, true);
	await fixture.adapter.dispose();
});

test('cue paths start at the root of the site, also when it is in a folder of its host', () => {
	const path = '/data/assets/audio/ui/HudPing.ogg';
	assert.equal(siteAssetUrl(path, 'https://oskasb.github.io/skrot/'), 'https://oskasb.github.io/skrot/data/assets/audio/ui/HudPing.ogg');
	assert.equal(siteAssetUrl(path, 'http://localhost:5006/'), 'http://localhost:5006/data/assets/audio/ui/HudPing.ogg');
	assert.equal(siteAssetUrl('https://example.com/a.ogg', 'http://localhost:5006/'), 'https://example.com/a.ogg');
	assert.equal(siteAssetUrl(path), new URL('../../data/assets/audio/ui/HudPing.ogg', import.meta.url).href);
});

test('menu and scenario music crossfade and repeated scenario selections are idempotent', async () => {
	const menuCue = {assets: ['/menu.ogg'], bus: 'music', loop: true, gain: 0.3};
	const scenarioCue = {assets: ['/scenario.ogg'], bus: 'music', loop: true, gain: 0.25};
	const documents = new Map([
		['main_menu', {musicState: 'music_state_menu'}],
		['music_state_menu', {cue: 'audio_music_menu', fadeIn: 1.2, fadeOut: 1.1}],
		['audio_music_menu', menuCue],
		['scenario_walk_carrier', {musicState: 'music_state_carrier'}],
		['music_state_carrier', {cue: 'audio_music_carrier', fadeIn: 1.7, fadeOut: 2.1}],
		['audio_music_carrier', scenarioCue],
	]);
	const loadDocument = (id, apply, onMissing) => documents.has(id) ? apply(documents.get(id)) : onMissing?.();
	const fixture = makeAdapter({loadDocument});
	fixture.windowTarget.dispatch('pointerdown', {isTrusted: true});
	await tick();
	const menuVoice = fixture.engine.plays[0];
	assert.equal(menuVoice.cue, menuCue);
	assert.deepEqual(menuVoice.gainChanges, [[0.3, 1.2]]);
	fixture.adapter.setScenario('scenario_walk_carrier');
	const scenarioVoice = fixture.engine.plays[1];
	assert.equal(scenarioVoice.cue, scenarioCue);
	assert.equal(menuVoice.stopDuration, 1.1);
	assert.deepEqual(scenarioVoice.gainChanges, [[0.25, 1.7]]);
	fixture.adapter.setScenario('scenario_walk_carrier');
	assert.equal(fixture.engine.plays.length, 2);
	fixture.adapter.setScenario(null);
	assert.equal(scenarioVoice.stopDuration, 2.1);
	assert.equal(fixture.engine.plays.length, 3);
	assert.equal(fixture.engine.plays[2].cue, menuCue);
	await fixture.adapter.dispose();
});

test('late scenario and music-state documents cannot replace the newest music request', async () => {
	const pending = new Map();
	const scenarioCue = {assets: ['/latest.ogg'], bus: 'music', loop: true, gain: 0.2};
	const loadDocument = (id, apply, onMissing) => {
		if (id === 'audio_ui_ping') apply(uiCue);
		else if (['scenario_old', 'scenario_new', 'music_state_old', 'music_state_new'].includes(id)) pending.set(id, apply);
		else if (id === 'audio_music_new') apply(scenarioCue);
		else onMissing?.();
	};
	const fixture = makeAdapter({loadDocument});
	fixture.adapter.setScenario('scenario_old');
	pending.get('scenario_old')({musicState: 'music_state_old'});
	fixture.adapter.setScenario('scenario_new');
	pending.get('scenario_new')({musicState: 'music_state_new'});
	pending.get('music_state_old')({cue: 'audio_music_old', fadeIn: 1, fadeOut: 1});
	pending.get('music_state_new')({cue: 'audio_music_new', fadeIn: 0.8, fadeOut: 1});
	fixture.windowTarget.dispatch('pointerdown', {isTrusted: true});
	await tick();
	assert.equal(fixture.engine.plays.length, 1);
	assert.equal(fixture.engine.plays[0].cue, scenarioCue);
	assert.equal(fixture.adapter.musicStateId, 'music_state_new');
	await fixture.adapter.dispose();
});

test('audio controls expose labelled volume ranges and mute through injected callbacks', () => {
	const oldDocument = globalThis.document;
	globalThis.document = {
		createElement: (tag) => new FakeElement(tag),
		createTextNode: (text) => ({textContent: text}),
	};
	try {
		const parent = new FakeElement('div');
		const changes = [];
		const sounds = [];
		const controls = new DomAudioControls(parent, {
			getPreferences: () => ({master: 0.8, effects: 0.7, music: 0.6, voice: 0.5, muted: false}),
			onGainChange: (bus, gain) => changes.push([bus, gain]),
			onMuteChange: (muted) => changes.push(['muted', muted]),
			onUiSound: () => sounds.push(true),
		});
		const inputs = [];
		const visit = (element) => {
			if (element.tagName === 'INPUT') inputs.push(element);
			for (const child of element.children ?? []) if (child.tagName) visit(child);
		};
		visit(controls.root);
		assert.equal(inputs.length, 5);
		assert.equal(inputs[0].type, 'range');
		assert.equal(inputs[0].min, '0');
		assert.equal(inputs[0].max, '1');
		assert.equal(inputs[0].step, '0.01');
		assert.ok(controls.root.children.filter((child) => child.tagName === 'DIV').every((row) => row.children[0].htmlFor === row.children[1].id));
		inputs[1].value = '0.35';
		inputs[1].listeners.get('input')();
		inputs[1].listeners.get('change')();
		inputs[4].checked = true;
		inputs[4].listeners.get('change')();
		assert.deepEqual(changes, [['effects', 0.35], ['muted', true]]);
		assert.equal(sounds.length, 2);
		controls.dispose();
		assert.equal(controls.root.removed, true);
	} finally {
		if (oldDocument === undefined) delete globalThis.document;
		else globalThis.document = oldDocument;
	}
});