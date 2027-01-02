import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../../client/js/application/audio/AudioEngine.js';

class FakeParam {
	constructor(value = 0) {
		this.value = value;
		this.events = [];
	}

	setTargetAtTime(value, time, constant) {
		this.value = value;
		this.events.push([value, time, constant]);
	}

	setValueAtTime(value, time) {
		this.value = value;
		this.events.push([value, time]);
	}

	cancelAndHoldAtTime(time) {
		this.events.push(['hold', time]);
	}

	linearRampToValueAtTime(value, time) {
		this.value = value;
		this.events.push(['ramp', value, time]);
	}

	cancelScheduledValues() {}
}

class FakeNode {
	constructor() {
		this.connections = [];
		this.disconnected = false;
	}

	connect(node) {
		this.connections.push(node);
		return node;
	}

	disconnect() {
		this.disconnected = true;
	}
}

class FakeContext {
	constructor() {
		this.state = 'suspended';
		this.currentTime = 3;
		this.destination = new FakeNode();
		this.listener = {
			positionX: new FakeParam(), positionY: new FakeParam(), positionZ: new FakeParam(),
			forwardX: new FakeParam(), forwardY: new FakeParam(), forwardZ: new FakeParam(),
			upX: new FakeParam(), upY: new FakeParam(), upZ: new FakeParam(),
		};
		this.gains = [];
		this.sources = [];
		this.panners = [];
		this.closeCalls = 0;
	}

	createGain() {
		const node = new FakeNode();
		node.gain = new FakeParam(1);
		this.gains.push(node);
		return node;
	}

	createBufferSource() {
		const source = new FakeNode();
		source.playbackRate = new FakeParam(1);
		source.startCalls = 0;
		source.stopCalls = 0;
		source.start = () => { source.startCalls++; };
		source.stop = (time) => { source.stopCalls++; source.stopTime = time; };
		this.sources.push(source);
		return source;
	}

	createPanner() {
		const panner = new FakeNode();
		panner.positionX = new FakeParam();
		panner.positionY = new FakeParam();
		panner.positionZ = new FakeParam();
		this.panners.push(panner);
		return panner;
	}

	decodeAudioData(bytes) {
		return Promise.resolve({ length: 64, numberOfChannels: 1, bytes });
	}

	async resume() {
		this.state = 'running';
	}

	async close() {
		this.closeCalls++;
		this.state = 'closed';
	}
}

const cue = (overrides = {}) => ({ assets: ['/engine.ogg'], bus: 'effects', gain: 0.7, ...overrides });
const response = { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function waitFor(predicate) {
	for (let i = 0; i < 20; i++) {
		if (predicate()) return;
		await tick();
	}
	assert.ok(predicate(), 'condition did not become true');
}

test('unlock retries unavailable contexts and creates independent mixer buses', async () => {
	const context = new FakeContext();
	let attempts = 0;
	const engine = new AudioEngine({ contextFactory: () => {
		if (attempts++ === 0) throw new Error('not available');
		return context;
	} });
	engine.setBusGain('voice', 0.35);
	assert.equal(await engine.unlock(), false);
	assert.equal(await engine.unlock(), true);
	assert.equal(context.gains.length, 5);
	assert.equal(context.gains[4].gain.value, 0.35);
	assert.equal(engine.setBusGain('unknown', 0.5), false);
	await engine.dispose();
});

test('zero gain ramp scheduling falls back to an immediate AudioParam value', async () => {
	const context = new FakeContext();
	const engine = new AudioEngine({contextFactory: () => context, rampTimeConstant: 0});
	await engine.unlock();
	engine.setBusGain('music', 0.25);
	assert.deepEqual(context.gains[2].gain.events, [[0.25, context.currentTime]]);
	await engine.dispose();
});

test('simultaneous plays share a load but receive independent sources', async () => {
	const context = new FakeContext();
	let fetchCalls = 0;
	let finishFetch;
	const engine = new AudioEngine({
		contextFactory: () => context,
		fetchImpl: () => {
			fetchCalls++;
			return new Promise((resolve) => { finishFetch = resolve; });
		},
	});
	await engine.unlock();
	const first = engine.play(cue(), { position: [1, 2, 3] });
	const second = engine.play(cue(), { gain: 0.2 });
	assert.equal(fetchCalls, 1);
	finishFetch(response);
	await waitFor(() => context.sources.length === 2);
	assert.notEqual(context.sources[0], context.sources[1]);
	assert.equal(context.sources[0].buffer, context.sources[1].buffer);
	assert.equal(context.sources[0].startCalls, 1);
	assert.equal(context.gains.at(-2).gain.value, 0.7);
	assert.equal(context.gains.at(-1).gain.value, 0.2);
	first.stop();
	second.stop();
	await engine.dispose();
});

test('listener and source positions use authored spatial attenuation and smoothed controls', async () => {
	const context = new FakeContext();
	const engine = new AudioEngine({ contextFactory: () => context, fetchImpl: async () => response });
	await engine.unlock();
	assert.equal(engine.setListener({ position: [4, 5, 6], forward: [0, 0, -1], up: [0, 1, 0] }), true);
	const voice = engine.play(cue({ spatial: { refDistance: 12, maxDistance: 400, rolloffFactor: 0.5 } }), { position: [10, 0, 0] });
	await waitFor(() => context.panners.length === 1);
	const panner = context.panners[0];
	assert.equal(context.listener.positionX.value, 4);
	assert.equal(context.listener.forwardZ.value, -1);
	assert.equal(panner.refDistance, 12);
	assert.equal(panner.maxDistance, 400);
	assert.equal(panner.positionX.value, 10);
	voice.setPosition([20, 0, 0]);
	voice.setGain(0.25);
	voice.setPlaybackRate(1.5);
	assert.equal(panner.positionX.value, 20);
	assert.equal(context.gains.at(-1).gain.value, 0.25);
	assert.equal(context.sources[0].playbackRate.value, 1.5);
	voice.stop();
	await engine.dispose();
});

test('the default fetch is not called as a method of the engine, which browsers refuse', async () => {
	const context = new FakeContext();
	const oldFetch = globalThis.fetch;
	let receiver = null;
	globalThis.fetch = async function () { receiver = this; return response; };
	try {
		const engine = new AudioEngine({ contextFactory: () => context });
		await engine.unlock();
		engine.play(cue());
		await waitFor(() => context.sources.length === 1);
		assert.equal(receiver, globalThis);
		await engine.dispose();
	} finally {
		globalThis.fetch = oldFetch;
	}
});

test('voice gain fades and stops are scheduled on the audio clock', async () => {
	const context = new FakeContext();
	const engine = new AudioEngine({ contextFactory: () => context, fetchImpl: async () => response });
	await engine.unlock();
	const voice = engine.play(cue());
	await waitFor(() => context.sources.length === 1);
	voice.setGain(0.2, 1.5);
	const gain = context.gains.at(-1).gain;
	assert.deepEqual(gain.events.slice(-2), [['hold', context.currentTime], ['ramp', 0.2, context.currentTime + 1.5]]);
	voice.stop(2);
	assert.equal(context.sources[0].stopTime, context.currentTime + 2);
	assert.deepEqual(gain.events.slice(-2), [['hold', context.currentTime], ['ramp', 0, context.currentTime + 2]]);
	voice.stop();
	assert.equal(context.sources[0].stopCalls, 1);
	await engine.dispose();
});

test('a fade requested before decoding is applied when its source starts', async () => {
	const context = new FakeContext();
	let finishFetch;
	const engine = new AudioEngine({
		contextFactory: () => context,
		fetchImpl: () => new Promise((resolve) => { finishFetch = resolve; }),
	});
	await engine.unlock();
	const voice = engine.play(cue(), {gain: 0});
	voice.setGain(0.7, 1.25);
	finishFetch(response);
	await waitFor(() => context.sources.length === 1);
	const gain = context.gains.at(-1).gain;
	assert.deepEqual(gain.events.slice(-2), [['hold', context.currentTime], ['ramp', 0.7, context.currentTime + 1.25]]);
	await engine.dispose();
});

test('stopping a pending voice aborts its last shared request and is idempotent', async () => {
	const context = new FakeContext();
	let signal;
	let failFetch;
	const engine = new AudioEngine({
		contextFactory: () => context,
		fetchImpl: (_, options) => {
			signal = options.signal;
			return new Promise((_, reject) => { failFetch = reject; });
		},
	});
	await engine.unlock();
	const voice = engine.play(cue());
	assert.equal(engine.voices.size, 1);
	voice.stop();
	voice.stop();
	assert.equal(signal.aborted, true);
	assert.equal(engine.voices.size, 0);
	failFetch(new Error('aborted'));
	await tick();
	assert.equal(context.sources.length, 0);
	await engine.dispose();
});

test('stopping one pending voice preserves the shared request for its other consumer', async () => {
	const context = new FakeContext();
	let signal;
	let finishFetch;
	const engine = new AudioEngine({
		contextFactory: () => context,
		fetchImpl: (_, options) => {
			signal = options.signal;
			return new Promise((resolve) => { finishFetch = resolve; });
		},
	});
	await engine.unlock();
	const first = engine.play(cue());
	const second = engine.play(cue());
	first.stop();
	assert.equal(signal.aborted, false);
	finishFetch(response);
	await waitFor(() => context.sources.length === 1);
	assert.equal(engine.voices.size, 1);
	second.stop();
	await engine.dispose();
});

test('decoded buffers are reused and the cache remains bounded', async () => {
	const context = new FakeContext();
	let fetchCalls = 0;
	const engine = new AudioEngine({
		contextFactory: () => context,
		fetchImpl: async () => { fetchCalls++; return response; },
		maxCacheEntries: 1,
	});
	await engine.unlock();
	engine.play(cue());
	await waitFor(() => context.sources.length === 1);
	context.sources[0].onended();
	engine.play(cue());
	await waitFor(() => context.sources.length === 2);
	assert.equal(fetchCalls, 1);
	context.sources[1].onended();
	engine.play(cue({ assets: ['/second.ogg'] }));
	await waitFor(() => context.sources.length === 3);
	assert.equal(fetchCalls, 2);
	assert.equal(engine.cache.size, 1);
	assert.equal(engine.cacheBytes, 256);
	await engine.dispose();
});

test('disposing the engine aborts pending requests and prevents late sources', async () => {
	const context = new FakeContext();
	let signal;
	let failFetch;
	const engine = new AudioEngine({
		contextFactory: () => context,
		fetchImpl: (_, options) => {
			signal = options.signal;
			return new Promise((_, reject) => { failFetch = reject; });
		},
	});
	await engine.unlock();
	engine.play(cue());
	await engine.dispose();
	assert.equal(signal.aborted, true);
	failFetch(new Error('aborted'));
	await tick();
	assert.equal(context.sources.length, 0);
	assert.equal(engine.voices.size, 0);
});

test('failed assets, voice limits, natural cleanup, and disposal stay bounded', async () => {
	const context = new FakeContext();
	const engine = new AudioEngine({
		contextFactory: () => context,
		fetchImpl: async (url) => url === '/bad.ogg' ? { ok: false } : response,
		maxActiveVoices: 1,
	});
	await engine.unlock();
	engine.play(cue({ assets: ['/bad.ogg'] }));
	await waitFor(() => engine.voices.size === 0);
	const voice = engine.play(cue());
	await waitFor(() => context.sources.length === 1);
	engine.play(cue());
	assert.equal(context.sources.length, 1);
	context.sources[0].onended();
	assert.equal(engine.voices.size, 0);
	voice.stop();
	await engine.dispose();
	assert.equal(context.state, 'closed');
	assert.equal(context.closeCalls, 1);
});