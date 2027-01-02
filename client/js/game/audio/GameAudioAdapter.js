import {AudioEngine} from '../../application/audio/AudioEngine.js';
import {addCameraCallback, addPrerenderCallback, removeCameraCallback, unregisterPrerenderCallback} from '../../application/utils/FrameCallbacks.js';
import {getGamePlayer} from '../../application/utils/GameUtils.js';
import {activePieces} from '../pieces/ActivePieces.js';
import {Vector3} from '../../../../libs/three/Three.Core.js';

const SITE_ROOT = new URL('../../../../', import.meta.url).href;
const STORAGE_KEY = 'skrot_audio_preferences';
const VOLUME_BUSES = ['master', 'effects', 'music', 'voice'];
const DEFAULT_PREFERENCES = {master: 1, effects: 1, music: 1, voice: 1, muted: false};
const clamp = (value) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
const fadeDuration = (value) => Number.isFinite(value) ? Math.min(30, Math.max(0, value)) : 0;

/** A cue's /data/... path from the site's own root: the published site is in a folder of its host. */
function siteAssetUrl(url, root = SITE_ROOT) {
	return new URL(url.replace(/^\/(?!\/)/, ''), root).href;
}

function loadConfiguredDocument(id, apply, onMissing) {
	import('../../application/load/ConfigDocs.js').then(({loadDoc}) => loadDoc(id, apply, onMissing)).catch(() => onMissing?.());
}

function browserStorage() {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

function loadPreferences(storage) {
	try {
		const saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}');
		return {
			master: clamp(saved.master),
			effects: clamp(saved.effects),
			music: clamp(saved.music),
			voice: clamp(saved.voice),
			muted: saved.muted === true,
		};
	} catch {
		return {...DEFAULT_PREFERENCES};
	}
}

function piecePosition(piece) {
	try {
		const position = piece?.getPos?.() ?? piece?.getObj3d?.()?.position;
		if ([position?.x, position?.y, position?.z].every(Number.isFinite)) return [position.x, position.y, position.z];
	} catch {
	}
	return null;
}

function throttleOf(piece) {
	const states = Object.values(piece?.propulsion ?? {}).map((propulsion) => propulsion?.state).filter((state) => Number.isFinite(state?.throttle));
	if (!states.length) return 0;
	return Math.min(1, Math.max(0, states.reduce((sum, state) => sum + state.throttle, 0) / states.length));
}

class GameAudioAdapter {
	constructor({
		engine = new AudioEngine({fetchImpl: (url, options) => fetch(siteAssetUrl(url), options)}),
		loadDocument = loadConfiguredDocument,
		getSelectedPiece = () => {
			try {
				return getGamePlayer()?.call.getPlayerControllable() ?? null;
			} catch {
				return null;
			}
		},
		getPieces = () => activePieces,
		storage,
		windowTarget = typeof window === 'undefined' ? null : window,
		documentTarget = typeof document === 'undefined' ? null : document,
		frameCallbacks = {addCameraCallback, addPrerenderCallback, removeCameraCallback, unregisterPrerenderCallback},
	} = {}) {
		this.engine = engine;
		this.loadDocument = loadDocument;
		this.getSelectedPiece = getSelectedPiece;
		this.getPieces = getPieces;
		this.storage = storage === undefined ? browserStorage() : storage;
		this.windowTarget = windowTarget;
		this.documentTarget = documentTarget;
		this.frameCallbacks = frameCallbacks;
		this.preferences = loadPreferences(this.storage);
		this.cueStates = new Map();
		this.observedContext = null;
		this.disposed = false;
		this.unlocking = null;
		this.everUnlocked = false;
		this.scenarioId = null;
		this.scenarioVersion = 0;
		this.scenarioUnsubscribe = null;
		this.menuMusicStateId = null;
		this.musicStateId = null;
		this.musicVersion = 0;
		this.musicStateUnsubscribe = null;
		this.musicCueUnsubscribe = null;
		this.musicCueId = null;
		this.musicCue = null;
		this.musicState = null;
		this.activeMusicCueId = null;
		this.activeMusicCue = null;
		this.activeMusicState = null;
		this.musicVoice = null;
		this.ambienceCueId = null;
		this.ambienceCue = null;
		this.ambienceUnsubscribe = null;
		this.ambienceVoice = null;
		this.vehiclePiece = null;
		this.engineCueId = null;
		this.engineCue = null;
		this.engineCueUnsubscribe = null;
		this.engineVoice = null;
		this.forward = new Vector3();
		this.updateListener = (camera) => this._updateListener(camera);
		this.updateFrame = () => this.update();
		this.onGesture = (event) => {
			if (event?.isTrusted === false) return;
			this._tryUnlock();
		};
		this.onVisibilityChange = () => {
			const state = this.engine.context?.state;
			if (this.everUnlocked && this.documentTarget?.visibilityState === 'visible' && ['suspended', 'interrupted'].includes(state)) this._tryUnlock();
		};
		this.onPageHide = () => this.dispose();
		this.listenerOptions = {capture: true, passive: true};
		this._applyMixer();
		this._watchCue('audio_ui_ping', (cue) => { this.uiCue = cue; });
		this._loadMenuMusic();
		this.frameCallbacks.addPrerenderCallback(this.updateFrame);
		this.frameCallbacks.addCameraCallback(this.updateListener);
		this.windowTarget?.addEventListener?.('pointerdown', this.onGesture, this.listenerOptions);
		this.windowTarget?.addEventListener?.('keydown', this.onGesture, this.listenerOptions);
		this.windowTarget?.addEventListener?.('pagehide', this.onPageHide);
		this.documentTarget?.addEventListener?.('visibilitychange', this.onVisibilityChange);
	}

	_loadMenuMusic() {
		const apply = (menu) => {
			if (this.disposed) return;
			this.menuMusicStateId = typeof menu?.musicState === 'string' ? menu.musicState : null;
			if (!this.scenarioId) this._setMusicState(this.menuMusicStateId);
		};
		try {
			this.loadDocument('main_menu', apply, () => apply(null));
		} catch {
			apply(null);
		}
	}

	_watchCue(id, callback) {
		let state = this.cueStates.get(id);
		if (!state) {
			state = {data: null, loaded: false, requested: false, listeners: new Set()};
			this.cueStates.set(id, state);
		}
		state.listeners.add(callback);
		if (state.loaded) callback(state.data);
		if (!state.requested) {
			state.requested = true;
			const apply = (data) => {
				if (this.disposed || this.cueStates.get(id) !== state) return;
				state.data = data && Array.isArray(data.assets) ? data : null;
				state.loaded = true;
				for (const listener of [...state.listeners]) listener(state.data);
			};
			try {
				this.loadDocument(id, apply, () => apply(null));
			} catch {
				apply(null);
			}
		}
		return () => state.listeners.delete(callback);
	}

	_applyMixer() {
		this.engine.setBusGain('master', this.preferences.muted ? 0 : this.preferences.master);
		this.engine.setBusGain('effects', this.preferences.effects);
		this.engine.setBusGain('ui', this.preferences.effects);
		this.engine.setBusGain('music', this.preferences.music);
		this.engine.setBusGain('voice', this.preferences.voice);
	}

	_savePreferences() {
		try {
			this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.preferences));
		} catch {
		}
	}

	setGain(bus, gain) {
		if (!VOLUME_BUSES.includes(bus) || this.disposed) return false;
		this.preferences[bus] = clamp(gain);
		this._savePreferences();
		this._applyMixer();
		return true;
	}

	setMuted(muted) {
		if (this.disposed) return false;
		this.preferences.muted = muted === true;
		this._savePreferences();
		this._applyMixer();
		return true;
	}

	getPreferences() {
		return {...this.preferences};
	}

	getUiCallbacks() {
		return {
			getPreferences: () => this.getPreferences(),
			onGainChange: (bus, gain) => this.setGain(bus, gain),
			onMuteChange: (muted) => this.setMuted(muted),
			onUiSound: () => this.playUi(),
		};
	}

	async _tryUnlock() {
		if (this.disposed || this.engine.context?.state === 'running') return true;
		if (this.unlocking) return this.unlocking;
		let unlockPromise;
		try {
			unlockPromise = this.engine.unlock();
		} catch {
			return false;
		}
		this.unlocking = Promise.resolve(unlockPromise).then((unlocked) => {
			if (unlocked && !this.disposed) {
				this.everUnlocked = true;
				this._applyMixer();
				this.update();
			}
			return unlocked;
		}).catch(() => false).finally(() => { this.unlocking = null; });
		return this.unlocking;
	}

	playUi() {
		if (this.disposed || this.engine.context?.state !== 'running' || !this.uiCue) return false;
		this.engine.play(this.uiCue);
		return true;
	}

	_updateListener(camera) {
		if (this.disposed || !camera?.position || !camera?.up || typeof camera.getWorldDirection !== 'function') return;
		camera.getWorldDirection(this.forward);
		this.engine.setListener({
			position: [camera.position.x, camera.position.y, camera.position.z],
			forward: [this.forward.x, this.forward.y, this.forward.z],
			up: [camera.up.x, camera.up.y, camera.up.z],
		});
	}

	setScenario(id) {
		if (this.disposed || id === this.scenarioId) return;
		this.scenarioId = id || null;
		const version = ++this.scenarioVersion;
		this.scenarioUnsubscribe?.();
		this.scenarioUnsubscribe = null;
		this._setAmbienceCue(null);
		if (!this.scenarioId) {
			this._setMusicState(this.menuMusicStateId);
			return;
		}
		const scenarioId = this.scenarioId;
		const apply = (scenario) => {
			if (this.disposed || version !== this.scenarioVersion || scenarioId !== this.scenarioId) return;
			this._setAmbienceCue(scenario?.ambienceSound ?? null);
			this._setMusicState(scenario?.musicState ?? null);
		};
		try {
			this.loadDocument(scenarioId, apply, () => apply(null));
		} catch {
			apply(null);
		}
	}

	_setMusicState(id) {
		const musicStateId = typeof id === 'string' ? id : null;
		if (musicStateId === this.musicStateId) return;
		const version = ++this.musicVersion;
		this.musicStateUnsubscribe?.();
		this.musicStateUnsubscribe = null;
		this.musicCueUnsubscribe?.();
		this.musicCueUnsubscribe = null;
		this.musicStateId = musicStateId;
		this.musicCueId = null;
		this.musicCue = null;
		this.musicState = null;
		if (!musicStateId) {
			this._stopMusic();
			return;
		}
		const apply = (state) => {
			if (this.disposed || version !== this.musicVersion || musicStateId !== this.musicStateId) return;
			if (typeof state?.cue !== 'string') {
				this._stopMusic();
				return;
			}
			this.musicCueId = state.cue;
			this.musicState = state;
			const cueId = this.musicCueId;
			this.musicCueUnsubscribe?.();
			this.musicCueUnsubscribe = this._watchCue(cueId, (cue) => {
				if (this.disposed || version !== this.musicVersion || cueId !== this.musicCueId) return;
				if (!cue) {
					this._stopMusic();
					return;
				}
				this._selectMusicCue(cueId, cue, state);
			});
		};
		try {
			this.loadDocument(musicStateId, apply, () => apply(null));
		} catch {
			apply(null);
		}
	}

	_selectMusicCue(cueId, cue, state) {
		if (this.musicVoice && this.activeMusicCueId === cueId && this.activeMusicCue === cue) {
			this.musicCue = cue;
			this.musicState = state;
			this.activeMusicState = state;
			return;
		}
		this.musicVoice?.stop(fadeDuration(this.activeMusicState?.fadeOut));
		this.musicVoice = null;
		this.activeMusicCueId = null;
		this.activeMusicCue = null;
		this.musicCueId = cueId;
		this.musicCue = cue;
		this.musicState = state;
		this._syncMusic();
	}

	_stopMusic(fadeOut = fadeDuration(this.activeMusicState?.fadeOut)) {
		this.musicVoice?.stop(fadeOut);
		this.musicVoice = null;
		this.activeMusicCueId = null;
		this.activeMusicCue = null;
		this.activeMusicState = null;
		this.musicCueId = null;
		this.musicCue = null;
		this.musicState = null;
	}

	_setAmbienceCue(id) {
		if (id === this.ambienceCueId) return;
		this.ambienceVoice?.stop();
		this.ambienceVoice = null;
		this.ambienceUnsubscribe?.();
		this.ambienceUnsubscribe = null;
		this.ambienceCueId = typeof id === 'string' ? id : null;
		this.ambienceCue = null;
		if (!this.ambienceCueId) return;
		const cueId = this.ambienceCueId;
		this.ambienceUnsubscribe = this._watchCue(cueId, (cue) => {
			if (this.disposed || this.ambienceCueId !== cueId) return;
			this.ambienceVoice?.stop();
			this.ambienceVoice = null;
			this.ambienceCue = cue;
			this._syncAmbience();
		});
	}

	_selectVehicle(piece) {
		if (piece === this.vehiclePiece) return;
		this.engineVoice?.stop();
		this.engineVoice = null;
		this.engineCueUnsubscribe?.();
		this.engineCueUnsubscribe = null;
		this.vehiclePiece = piece;
		this.engineCueId = piece?.json?.engineSound ?? null;
		this.engineCue = null;
		if (!this.engineCueId) return;
		const pieceOwner = piece;
		const cueId = this.engineCueId;
		this.engineCueUnsubscribe = this._watchCue(cueId, (cue) => {
			if (this.disposed || this.vehiclePiece !== pieceOwner || this.engineCueId !== cueId) return;
			this.engineVoice?.stop();
			this.engineVoice = null;
			this.engineCue = cue;
			this._syncEngine();
		});
	}

	_syncEngine() {
		const piece = this.vehiclePiece;
		const cue = this.engineCue;
		if (this.disposed || !piece || piece.closed || !cue || this.engine.context?.state !== 'running') return;
		if (!this.engineVoice) this.engineVoice = this.engine.play(cue, {position: piecePosition(piece)});
		const throttle = throttleOf(piece);
		const response = cue.throttleResponse;
		const gainFactor = response ? response.gainAtIdle + (response.gainAtFullThrottle - response.gainAtIdle) * throttle : 1;
		const playbackRate = response ? response.playbackRateAtIdle + (response.playbackRateAtFullThrottle - response.playbackRateAtIdle) * throttle : 1;
		this.engineVoice.setPosition(piecePosition(piece));
		this.engineVoice.setGain((cue.gain ?? 1) * gainFactor);
		this.engineVoice.setPlaybackRate(playbackRate);
	}

	_syncAmbience() {
		if (this.disposed || !this.ambienceCue || this.engine.context?.state !== 'running') return;
		if (!this.ambienceVoice) this.ambienceVoice = this.engine.play(this.ambienceCue);
	}

	_syncMusic() {
		if (this.disposed || !this.musicCue || !this.musicState || this.engine.context?.state !== 'running' || this.musicVoice) return;
		this.musicVoice = this.engine.play(this.musicCue, {gain: 0});
		this.musicVoice.setGain(clamp(this.musicCue.gain), fadeDuration(this.musicState.fadeIn));
		this.activeMusicCueId = this.musicCueId;
		this.activeMusicCue = this.musicCue;
		this.activeMusicState = this.musicState;
	}

	_reconcileContext() {
		const context = this.engine.context ?? null;
		if (context === this.observedContext && context?.state !== 'closed') return;
		this.engineVoice?.stop();
		this.engineVoice = null;
		this.ambienceVoice?.stop();
		this.ambienceVoice = null;
		this.musicVoice?.stop();
		this.musicVoice = null;
		this.activeMusicCueId = null;
		this.activeMusicCue = null;
		this.activeMusicState = null;
		this.observedContext = context;
	}

	update() {
		if (this.disposed) return;
		this._reconcileContext();
		let piece = null;
		try {
			const selected = this.getSelectedPiece();
			const pieces = this.getPieces();
			if (selected && !selected.closed && selected.json?.engineSound && pieces?.includes(selected)) piece = selected;
		} catch {
		}
		this._selectVehicle(piece);
		this._syncEngine();
		this._syncAmbience();
		this._syncMusic();
	}

	async dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.windowTarget?.removeEventListener?.('pointerdown', this.onGesture, this.listenerOptions);
		this.windowTarget?.removeEventListener?.('keydown', this.onGesture, this.listenerOptions);
		this.windowTarget?.removeEventListener?.('pagehide', this.onPageHide);
		this.documentTarget?.removeEventListener?.('visibilitychange', this.onVisibilityChange);
		this.frameCallbacks.unregisterPrerenderCallback(this.updateFrame);
		this.frameCallbacks.removeCameraCallback(this.updateListener);
		this.scenarioVersion++;
		this.musicVersion++;
		this.scenarioUnsubscribe?.();
		this.scenarioUnsubscribe = null;
		this.musicStateUnsubscribe?.();
		this.musicStateUnsubscribe = null;
		this.musicCueUnsubscribe?.();
		this.musicCueUnsubscribe = null;
		this._stopMusic(0);
		this._setAmbienceCue(null);
		this.engineVoice?.stop();
		this.engineVoice = null;
		this.engineCueUnsubscribe?.();
		this.engineCueUnsubscribe = null;
		this.vehiclePiece = null;
		for (const state of this.cueStates.values()) state.listeners.clear();
		this.cueStates.clear();
		await this.engine.dispose();
	}
}

export {GameAudioAdapter, siteAssetUrl};