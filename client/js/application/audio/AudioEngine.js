const BUS_NAMES = ['effects', 'music', 'ui', 'voice'];
const MAX_PLAYBACK_RATE = 8;
const MIN_PLAYBACK_RATE = 0.125;

const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const vector = (value) => Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite) ? value.slice(0, 3) : null;
const integerLimit = (value, fallback, min = 0) => Number.isFinite(value) ? Math.max(min, Math.floor(value)) : fallback;

function setParam(param, value, context, timeConstant) {
	if (!param) return;
	const now = context.currentTime ?? 0;
	if (typeof param.setTargetAtTime === 'function' && timeConstant > 0) {
		param.setTargetAtTime(value, now, timeConstant);
	} else if (typeof param.setValueAtTime === 'function') {
		param.cancelScheduledValues?.(now);
		param.setValueAtTime(value, now);
	} else {
		param.value = value;
	}
}

function rampParam(param, value, context, duration, timeConstant) {
	if (!param || !Number.isFinite(duration) || duration <= 0) {
		setParam(param, value, context, timeConstant);
		return;
	}
	const now = context.currentTime ?? 0;
	if (typeof param.linearRampToValueAtTime !== 'function') {
		setParam(param, value, context, timeConstant);
		return;
	}
	if (typeof param.cancelAndHoldAtTime === 'function') {
		param.cancelAndHoldAtTime(now);
	} else {
		param.cancelScheduledValues?.(now);
		param.setValueAtTime?.(param.value, now);
	}
	param.linearRampToValueAtTime(value, now + duration);
}

function createAudioContext() {
	const AudioContextConstructor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
	return AudioContextConstructor ? new AudioContextConstructor() : null;
}

function noVoice() {
	return {
		setPosition() {},
		setGain() {},
		setPlaybackRate() {},
		stop() {},
	};
}

export class AudioEngine {
	constructor({ contextFactory = createAudioContext, fetchImpl = (url, options) => globalThis.fetch(url, options), maxActiveVoices = 48, maxCacheBytes = 32 * 1024 * 1024, maxCacheEntries = 64, rampTimeConstant = 0.04 } = {}) {
		this.contextFactory = contextFactory;
		this.fetchImpl = fetchImpl;
		this.maxActiveVoices = integerLimit(maxActiveVoices, 48, 1);
		this.maxCacheBytes = integerLimit(maxCacheBytes, 32 * 1024 * 1024);
		this.maxCacheEntries = integerLimit(maxCacheEntries, 64);
		this.rampTimeConstant = Number.isFinite(rampTimeConstant) ? Math.max(0, rampTimeConstant) : 0.04;
		this.context = null;
		this.masterNode = null;
		this.busNodes = new Map();
		this.busGains = new Map([['master', 1], ...BUS_NAMES.map((bus) => [bus, 1])]);
		this.listenerPose = null;
		this.cache = new Map();
		this.cacheBytes = 0;
		this.loads = new Map();
		this.voices = new Map();
		this.nextVoiceId = 1;
		this.disposed = false;
	}

	async unlock() {
		if (this.disposed) return false;
		if (this.context?.state === 'closed') {
			for (const record of [...this.voices.values()]) this._finishVoice(record, false);
			this.masterNode?.disconnect?.();
			for (const node of this.busNodes.values()) node.disconnect?.();
			this.masterNode = null;
			this.busNodes.clear();
			this.context = null;
		}
		if (!this.context || this.context.state === 'closed') {
			let context;
			try {
				context = this.contextFactory?.();
				if (!context) return false;
				this.context = context;
				this._createGraph();
			} catch {
				this.context = null;
				this.masterNode = null;
				this.busNodes.clear();
				try {
					await context?.close?.();
				} catch {
				}
				return false;
			}
		}
		try {
			if (this.context.state !== 'running') await this.context.resume();
			return this.context.state === 'running';
		} catch {
			return false;
		}
	}

	_createGraph() {
		const context = this.context;
		this.masterNode = context.createGain();
		this.masterNode.gain.value = this.busGains.get('master');
		this.masterNode.connect(context.destination);
		this.busNodes.clear();
		for (const bus of BUS_NAMES) {
			const node = context.createGain();
			node.gain.value = this.busGains.get(bus);
			node.connect(this.masterNode);
			this.busNodes.set(bus, node);
		}
		if (this.listenerPose) this._applyListenerPose(this.listenerPose);
	}

	setBusGain(bus, gain) {
		if (!this.busGains.has(bus)) return false;
		const value = clamp(gain, 0, 1, 1);
		this.busGains.set(bus, value);
		const node = bus === 'master' ? this.masterNode : this.busNodes.get(bus);
		if (node) setParam(node.gain, value, this.context, this.rampTimeConstant);
		return true;
	}

	setListener(pose) {
		const position = vector(pose?.position);
		const forward = vector(pose?.forward);
		const up = vector(pose?.up);
		if (!position || !forward || !up) return false;
		this.listenerPose = { position, forward, up };
		if (this.context?.listener) this._applyListenerPose(this.listenerPose);
		return true;
	}

	_applyListenerPose({ position, forward, up }) {
		const listener = this.context?.listener;
		if (!listener) return;
		if (listener.positionX) {
			[position[0], position[1], position[2]].forEach((value, index) => {
				setParam(listener[['positionX', 'positionY', 'positionZ'][index]], value, this.context, this.rampTimeConstant);
			});
		} else {
			listener.setPosition?.(...position);
		}
		if (listener.forwardX) {
			[forward, up].forEach((orientation, vectorIndex) => orientation.forEach((value, index) => {
				const property = vectorIndex === 0 ? ['forwardX', 'forwardY', 'forwardZ'][index] : ['upX', 'upY', 'upZ'][index];
				setParam(listener[property], value, this.context, this.rampTimeConstant);
			}));
		} else {
			listener.setOrientation?.(...forward, ...up);
		}
	}

	play(cue, options = {}) {
		const assets = Array.isArray(cue?.assets) ? cue.assets.filter((asset) => typeof asset === 'string' && asset.length > 0) : [];
		const bus = cue?.bus ?? 'effects';
		if (this.disposed || this.context?.state !== 'running' || this.voices.size >= this.maxActiveVoices || !assets.length || !this.busNodes.has(bus)) return noVoice();

		const record = {
			id: this.nextVoiceId++,
			cancelled: false,
			finished: false,
			stopping: false,
			pendingUrls: new Set(),
			source: null,
			gainNode: null,
			panner: null,
			gain: clamp(options.gain ?? cue.gain, 0, 1, 1),
			pendingGainRamp: null,
			playbackRate: clamp(options.playbackRate, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE, 1),
			position: vector(options.position),
		};
		this.voices.set(record.id, record);

		const handle = {
			setPosition: (position) => {
				if (record.finished) return;
				record.position = vector(position);
				this._applySourcePosition(record);
			},
			setGain: (gain, duration = 0) => {
				if (record.finished || record.stopping) return;
				const previousGain = record.gain;
				record.gain = clamp(gain, 0, 1, record.gain);
				if (record.gainNode) rampParam(record.gainNode.gain, record.gain, this.context, duration, this.rampTimeConstant);
				else if (Number.isFinite(duration) && duration > 0) {
					record.pendingGainRamp = {from: record.pendingGainRamp?.from ?? previousGain, duration};
				} else {
					record.pendingGainRamp = null;
				}
			},
			setPlaybackRate: (rate) => {
				if (record.finished) return;
				record.playbackRate = clamp(rate, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE, record.playbackRate);
				if (record.source) setParam(record.source.playbackRate, record.playbackRate, this.context, this.rampTimeConstant);
			},
			stop: (duration = 0) => {
				if (record.finished || record.stopping) return;
				if (Number.isFinite(duration) && duration > 0 && record.source && record.gainNode && this.context?.state !== 'closed') {
					record.stopping = true;
					rampParam(record.gainNode.gain, 0, this.context, duration, this.rampTimeConstant);
					try {
						record.source.stop((this.context.currentTime ?? 0) + duration);
					} catch {
						record.stopping = false;
						this._finishVoice(record, true);
					}
					return;
				}
				this._finishVoice(record, true);
			},
		};
		this._startVoice(record, cue, assets);
		return handle;
	}

	async _startVoice(record, cue, assets) {
		let buffer = null;
		for (const url of assets) {
			if (record.cancelled) break;
			record.pendingUrls.add(url);
			try {
				buffer = await this._acquireBuffer(url, record.id);
			} catch {
				buffer = null;
			} finally {
				record.pendingUrls.delete(url);
				this._releaseBuffer(url, record.id);
			}
			if (buffer) break;
		}
		if (record.cancelled || !buffer || this.context?.state !== 'running') {
			this._finishVoice(record, false);
			return;
		}
		try {
			const source = this.context.createBufferSource();
			const gainNode = this.context.createGain();
			const busNode = this.busNodes.get(cue.bus ?? 'effects');
			if (!busNode) {
				this._finishVoice(record, false);
				return;
			}
			source.buffer = buffer;
			source.loop = cue.loop === true;
			setParam(source.playbackRate, record.playbackRate, this.context, this.rampTimeConstant);
			gainNode.gain.value = record.pendingGainRamp?.from ?? record.gain;
			if (record.pendingGainRamp) rampParam(gainNode.gain, record.gain, this.context, record.pendingGainRamp.duration, this.rampTimeConstant);
			record.pendingGainRamp = null;
			source.connect(gainNode);
			if (cue.spatial && typeof cue.spatial === 'object') {
				const panner = this.context.createPanner();
				panner.panningModel = 'equalpower';
				panner.distanceModel = 'inverse';
				panner.refDistance = clamp(cue.spatial.refDistance, 0.01, 100000, 1);
				panner.maxDistance = clamp(cue.spatial.maxDistance, panner.refDistance, 1000000, Math.max(1000, panner.refDistance));
				panner.rolloffFactor = clamp(cue.spatial.rolloffFactor, 0, 100, 1);
				gainNode.connect(panner);
				panner.connect(busNode);
				record.panner = panner;
			} else {
				gainNode.connect(busNode);
			}
			record.source = source;
			record.gainNode = gainNode;
			source.onended = () => this._finishVoice(record, false);
			this._applySourcePosition(record);
			source.start();
		} catch {
			this._finishVoice(record, true);
		}
	}

	_applySourcePosition(record) {
		if (!record.panner || !record.position) return;
		const panner = record.panner;
		if (panner.positionX) {
			record.position.forEach((value, index) => {
				setParam(panner[['positionX', 'positionY', 'positionZ'][index]], value, this.context, this.rampTimeConstant);
			});
		} else {
			panner.setPosition?.(...record.position);
		}
	}

	_acquireBuffer(url, voiceId) {
		const cached = this.cache.get(url);
		if (cached) {
			this.cache.delete(url);
			this.cache.set(url, cached);
			return Promise.resolve(cached.buffer);
		}
		let load = this.loads.get(url);
		if (!load) {
			const controller = new AbortController();
			load = { controller, consumers: new Set(), settled: false, promise: null };
			load.promise = this._decodeAsset(url, controller.signal).then((buffer) => {
				load.settled = true;
				if (this.loads.get(url) === load) this.loads.delete(url);
				this._cacheBuffer(url, buffer);
				return buffer;
			}, (error) => {
				load.settled = true;
				if (this.loads.get(url) === load) this.loads.delete(url);
				throw error;
			});
			load.promise.catch(() => {});
			this.loads.set(url, load);
		}
		load.consumers.add(voiceId);
		return load.promise;
	}

	async _decodeAsset(url, signal) {
		if (typeof this.fetchImpl !== 'function') throw new Error('Audio fetch is unavailable');
		const context = this.context;
		const response = await this.fetchImpl(url, { signal });
		if (!response?.ok) throw new Error(`Could not load audio asset: ${url}`);
		const bytes = await response.arrayBuffer();
		if (signal.aborted || this.disposed) throw new Error('Audio asset load was cancelled');
		const buffer = await context.decodeAudioData(bytes);
		if (signal.aborted || this.disposed || context !== this.context) throw new Error('Audio asset load was cancelled');
		return buffer;
	}

	_cacheBuffer(url, buffer) {
		if (this.disposed || !this.maxCacheBytes || !this.maxCacheEntries) return;
		const bytes = Math.max(0, (buffer.length ?? 0) * (buffer.numberOfChannels ?? 1) * 4);
		if (bytes > this.maxCacheBytes) return;
		const previous = this.cache.get(url);
		if (previous) this.cacheBytes -= previous.bytes;
		this.cache.delete(url);
		while (this.cache.size && (this.cache.size >= this.maxCacheEntries || this.cacheBytes + bytes > this.maxCacheBytes)) {
			const oldestUrl = this.cache.keys().next().value;
			const oldest = this.cache.get(oldestUrl);
			this.cache.delete(oldestUrl);
			this.cacheBytes -= oldest.bytes;
		}
		this.cache.set(url, { buffer, bytes });
		this.cacheBytes += bytes;
	}

	_releaseBuffer(url, voiceId) {
		const load = this.loads.get(url);
		if (!load) return;
		load.consumers.delete(voiceId);
		if (!load.settled && load.consumers.size === 0) {
			load.controller.abort();
			this.loads.delete(url);
		}
	}

	_finishVoice(record, stopSource) {
		if (record.finished) return;
		record.finished = true;
		record.cancelled = true;
		this.voices.delete(record.id);
		for (const url of record.pendingUrls) this._releaseBuffer(url, record.id);
		record.pendingUrls.clear();
		if (record.source) {
			record.source.onended = null;
			if (stopSource && !record.stopping) {
				record.stopping = true;
				try {
					record.source.stop();
				} catch {
				}
			}
			record.source.disconnect?.();
		}
		record.gainNode?.disconnect?.();
		record.panner?.disconnect?.();
	}

	async dispose() {
		if (this.disposed) return;
		this.disposed = true;
		for (const record of [...this.voices.values()]) this._finishVoice(record, true);
		for (const load of this.loads.values()) load.controller.abort();
		this.loads.clear();
		this.cache.clear();
		this.cacheBytes = 0;
		this.masterNode?.disconnect?.();
		for (const node of this.busNodes.values()) node.disconnect?.();
		this.busNodes.clear();
		const context = this.context;
		this.context = null;
		this.masterNode = null;
		try {
			await context?.close?.();
		} catch {
		}
	}
}