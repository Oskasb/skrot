// Effects: view and tune the particle effects (effects:ParticleEffect -> ParticleSpawner -> ParticleGeometry) on an
// emitter that moves and rotates like the objects effects are attached to in the game.
//
// The emitter is the same kind of thing the client attaches effects to: a point object the particle spawners read
// every frame (getObj3d() for position and orientation, getVel() for the velocity particles inherit). Here it rides
// on a moving object: a path (static, straight line, orbit, sway) plus an optional spin, with the emitter offset from
// the object's centre so rotation also moves it. Continuous effects run through NodeParticleEmitter with a gain, as
// DynamicEffect does for engines; bursts go through activateWorldEffects, as splashes and hits do.
//
// The scene is centred on the world origin (start of every path).

import { Color, Euler, GridHelper, Object3D, Quaternion, Timer, Vector3 } from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { startEngine } from '../../client/js/startup/Engine.js';
import { poolFetch } from '../../client/js/application/utils/PoolUtils.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { activateWorldEffects } from '../../client/js/3d/three/assets/WorldEffect.js';
import { listDocIds } from '../shared/contentClient.js';
import { askConflict, keepPlace, keptView, placeOf, setPlace } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { EffectEditor } from './effectEditor.js';
import { initThreeScene, requestFrameRender } from '../../client/js/3d/three/ThreeAPI.js';
import { addToScene, getSetup, updateCamera, updateSceneMatrixWorld } from '../../client/js/3d/three/ThreeContext.js';

const STATE_KEY = 'skrot.effects.state';
const BASE = new Vector3(0, 0, 0);
const BACKGROUNDS = { sky: 0x6f9fd6, dusk: 0x3a3550, dark: 0x111827, grey: 0x6b7280 };

const settings = {
	effect: 'particles_jet_exhaust',
	emission: 'continuous',
	gain: 0.6,
	burstSpeed: 10,
	burstInterval: 0.8,
	burstRepeat: true,
	offset: [0, 0, -8],
	emitYaw: 180,
	emitPitch: 0,
	motion: 'linear',
	speed: 120,
	radius: 300,
	bank: true,
	amplitude: 6,
	frequency: 0.5,
	spinAxis: 'none',
	spinRate: 90,
	follow: true,
	gizmo: true,
	background: 'sky',
};

function loadSettings() {
	try {
		Object.assign(settings, JSON.parse(localStorage.getItem(STATE_KEY) || '{}'));
	} catch (e) { /* defaults */ }
	const hash = decodeURIComponent(location.hash.slice(1));
	if (hash) settings.effect = hash;
}

function saveSettings() {
	try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------------------------- the moving emitter

/** The point interface the particle spawners use (as DynamicPoint provides it in the game). */
class EmitterPoint {
	constructor() {
		this.obj3d = new Object3D();
		this.obj3d.userData.gain = 0;
		this.velocity = new Vector3();
	}
	getObj3d() { return this.obj3d; }
	updateDynamicPoint() { /* moved by the tool before the spawners run */ }
	getVel() { return this.velocity; }
}

const rig = new Object3D(); // the moving object
const motion = { distance: 0, angle: 0, phase: 0, spin: 0, started: false };
const prevEmitterPos = new Vector3();
const tmpQuat = new Quaternion();
const tmpVec = new Vector3();
const tmpVec2 = new Vector3();
const AXES = { yaw: new Vector3(0, 1, 0), pitch: new Vector3(1, 0, 0), roll: new Vector3(0, 0, 1) };
const emitEuler = new Euler(0, 0, 0, 'YXZ');

let point = new EmitterPoint();
let emitter = null;
let burstClock = 0;

function resetMotion() {
	Object.assign(motion, { distance: 0, angle: 0, phase: 0, spin: 0, started: false });
}

/** Advance the moving object and place the emitter on it. Vehicles face +Z, so forward is +Z here too. */
function updateMotion(dt) {
	const heading = new Quaternion();
	rig.position.copy(BASE);
	switch (settings.motion) {
		case 'linear':
			motion.distance += settings.speed * dt;
			rig.position.z += motion.distance;
			break;
		case 'orbit': {
			const r = Math.max(1, settings.radius);
			motion.angle += (settings.speed / r) * dt;
			const a = motion.angle;
			rig.position.x += r * (1 - Math.cos(a));
			rig.position.z += r * Math.sin(a);
			// Forward follows the path tangent (sin a, 0, cos a): a turn to the left (+X), centre at x = r.
			heading.setFromAxisAngle(AXES.yaw, a);
			if (settings.bank && settings.speed > 0) {
				const bankAngle = Math.atan((settings.speed * settings.speed) / (r * 9.81));
				heading.multiply(tmpQuat.setFromAxisAngle(AXES.roll, -bankAngle));
			}
			break;
		}
		case 'oscillate':
			motion.phase += Math.PI * 2 * settings.frequency * dt;
			rig.position.x += settings.amplitude * Math.sin(motion.phase);
			heading.setFromAxisAngle(AXES.roll, 0.15 * Math.sin(motion.phase + Math.PI / 2) * Math.min(1, settings.amplitude / 10));
			break;
		default:
			break;
	}
	if (settings.spinAxis !== 'none') {
		motion.spin += (settings.spinRate * Math.PI / 180) * dt;
		heading.multiply(tmpQuat.setFromAxisAngle(AXES[settings.spinAxis], motion.spin));
	}
	rig.quaternion.copy(heading);

	// Emitter: offset from the centre, turned by the emit yaw / pitch.
	const obj3d = point.getObj3d();
	tmpVec.fromArray(settings.offset).applyQuaternion(rig.quaternion);
	obj3d.position.copy(rig.position).add(tmpVec);
	emitEuler.set(-settings.emitPitch * Math.PI / 180, settings.emitYaw * Math.PI / 180, 0, 'YXZ');
	obj3d.quaternion.copy(rig.quaternion).multiply(tmpQuat.setFromEuler(emitEuler));

	// Velocity from the emitter's actual motion (path, spin and lever arm together).
	if (motion.started && dt > 0) point.velocity.subVectors(obj3d.position, prevEmitterPos).divideScalar(dt);
	else point.velocity.set(0, 0, 0);
	prevEmitterPos.copy(obj3d.position);
	motion.started = true;
}

// ---------------------------------------------------------------------------------------------- effects

function stopEmitter() {
	if (emitter) {
		emitter.call.setEmitterStateValue(0);
		emitter.detachNodeParticleEmitter();
		emitter = null;
	}
	point.getObj3d().userData.gain = 0;
}

function startEmitter() {
	stopEmitter();
	point = new EmitterPoint(); // a fresh emitter object, so the old one is dropped by the particle system
	emitter = poolFetch('NodeParticleEmitter');
	emitter.initNodeParticleEmitter(point, [settings.effect]);
}

function fireBurst() {
	const src = point.getObj3d();
	const trx = new Object3D();
	trx.position.copy(src.position);
	trx.quaternion.copy(src.quaternion);
	// WorldEffect passes "up" on as the emitter velocity: the moving emitter's velocity plus the burst speed along
	// the emit direction.
	trx.up.set(0, 0, settings.burstSpeed).applyQuaternion(src.quaternion).add(point.velocity);
	activateWorldEffects(trx, [settings.effect]);
}

function applyEmission() {
	document.querySelectorAll('#emission button').forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.emission));
	document.querySelector('.fx-continuous').hidden = settings.emission !== 'continuous';
	document.querySelector('.fx-burst').hidden = settings.emission !== 'burst';
	if (settings.emission === 'continuous') startEmitter();
	else stopEmitter();
	burstClock = 0;
}

// ---------------------------------------------------------------------------------------------- gizmo

const lineEvt = { from: new Vector3(), to: new Vector3(), color: 'WHITE' };
const crossEvt = { pos: new Vector3(), size: 0.4, color: 'YELLOW' };
const trail = [];

function line(from, to, color) {
	lineEvt.from.copy(from);
	lineEvt.to.copy(to);
	lineEvt.color = color;
	evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt);
}

function drawGizmo() {
	const obj3d = point.getObj3d();
	// Object: forward axis and a small body outline.
	line(rig.position, tmpVec.set(0, 0, 6).applyQuaternion(rig.quaternion).add(rig.position), 'WHITE');
	line(rig.position, tmpVec.set(3, 0, 0).applyQuaternion(rig.quaternion).add(rig.position), 'GREY');
	line(rig.position, tmpVec.set(0, 2, 0).applyQuaternion(rig.quaternion).add(rig.position), 'GREY');
	line(rig.position, obj3d.position, 'GREY');
	// Emitter: position, emit direction, velocity.
	crossEvt.pos.copy(obj3d.position);
	evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, crossEvt);
	line(obj3d.position, tmpVec.set(0, 0, 4).applyQuaternion(obj3d.quaternion).add(obj3d.position), 'ORANGE');
	const speed = point.velocity.length();
	if (speed > 0.01) {
		tmpVec2.copy(point.velocity).multiplyScalar(Math.min(10, 1 + speed * 0.02) / speed).add(obj3d.position);
		line(obj3d.position, tmpVec2, 'CYAN');
	}
	// Path: the object's recent track.
	trail.push(rig.position.clone());
	if (trail.length > 240) trail.shift();
	for (let i = 1; i < trail.length; i += 2) line(trail[i - 1], trail[i], 'MAGENTA');
}

// ---------------------------------------------------------------------------------------------- sidebar

function formatValue(el, v) {
	const unit = el.dataset.unit ? ` ${el.dataset.unit}` : '';
	return `${(+v).toFixed(el.dataset.step < 1 ? 2 : 0)}${unit}`;
}

function buildSliders() {
	document.querySelectorAll('#sidebar .slider').forEach((el) => {
		const key = el.dataset.key;
		el.innerHTML = `<div class="head"><span>${el.dataset.label}</span><span class="value muted"></span></div>` +
			`<input type="range" min="${el.dataset.min}" max="${el.dataset.max}" step="${el.dataset.step}" aria-label="${el.dataset.label}">`;
		const range = el.querySelector('input');
		const value = el.querySelector('.value');
		range.value = settings[key];
		value.textContent = formatValue(el, settings[key]);
		range.addEventListener('input', () => {
			settings[key] = +range.value;
			value.textContent = formatValue(el, settings[key]);
			saveSettings();
		});
	});
	document.querySelectorAll('#sidebar .vec3').forEach((el) => {
		const key = el.dataset.key;
		el.innerHTML = `<span class="label">${el.dataset.label}</span>` +
			[0, 1, 2].map((i) => `<input type="number" step="${el.dataset.step}" data-i="${i}" value="${settings[key][i]}" aria-label="${el.dataset.label} ${'xyz'[i]}">`).join('') +
			`<span class="note">${el.dataset.note}</span>`;
		el.querySelectorAll('input').forEach((input) => input.addEventListener('input', () => {
			const v = parseFloat(input.value);
			if (!isFinite(v)) return;
			settings[key][+input.dataset.i] = v;
			saveSettings();
		}));
	});
}

function bindSelect(id, key, onChange) {
	const el = document.getElementById(id);
	el.value = settings[key];
	el.addEventListener('change', () => {
		settings[key] = el.value;
		saveSettings();
		if (onChange) onChange();
	});
}

function bindCheck(id, key, onChange) {
	const el = document.getElementById(id);
	el.checked = !!settings[key];
	el.addEventListener('change', () => {
		settings[key] = el.checked;
		saveSettings();
		if (onChange) onChange();
	});
}

function showMotionFields() {
	for (const m of ['linear', 'orbit', 'oscillate']) {
		document.querySelectorAll(`.fx-${m}`).forEach((el) => {
			el.hidden = !el.classList.contains(`fx-${settings.motion}`);
		});
	}
	document.querySelector('.fx-spin').hidden = settings.spinAxis === 'none';
}

let editor = null;

async function listEffects() {
	const ids = await listDocIds((id) => id.startsWith('particles_'));
	if (!ids.includes(settings.effect)) settings.effect = ids[0];
	const select = document.getElementById('effect');
	select.innerHTML = ids.map((id) => `<option value="${id}">${id.replace('particles_', '')}</option>`).join('');
	select.value = settings.effect;
}

/** Spawners changed on disk: the particles follow already, the panel does here. */
async function follow(change) {
	if (change.any((id) => id.startsWith('particles_'))) await listEffects();
	const ids = editor ? editor.docIds().filter(change.has) : [];
	if (!ids.length) return [];
	const take = () => keepPlace(document.getElementById('sidebar'), () => editor.load());
	if (editor.hasUnsavedChanges()) askConflict({ ids, take });
	else await take();
	return ids;
}

/** The view and the opened parts of the panel, over a new start. */
const view = () => ({
	camera: store.camera.position.clone().sub(rig.position).toArray(),
	target: controls.target.clone().sub(rig.position).toArray(),
	sidebar: placeOf(document.getElementById('sidebar')),
});

async function buildEffectList() {
	const select = document.getElementById('effect');
	await listEffects();
	select.addEventListener('change', () => {
		if (editor && editor.hasUnsavedChanges() && !confirm('Discard the unsaved effect changes?')) {
			select.value = settings.effect;
			return;
		}
		settings.effect = select.value;
		saveSettings();
		location.hash = encodeURIComponent(settings.effect);
		selectEffect();
	});
}

function selectEffect() {
	trail.length = 0;
	applyEmission();
	editor = new EffectEditor(document.getElementById('effect-editor'), settings.effect, (info) => {
		document.getElementById('effect-info').textContent = info;
	});
	return editor.load().catch((e) => {
		document.getElementById('effect-editor').innerHTML = `<div class="se-status small" data-kind="error">${e.message}</div>`;
	});
}

function buildSidebar() {
	buildSliders();
	document.querySelectorAll('#emission button').forEach((b) => b.addEventListener('click', () => {
		settings.emission = b.dataset.mode;
		saveSettings();
		applyEmission();
	}));
	bindCheck('burst-repeat', 'burstRepeat');
	document.getElementById('burst-fire').addEventListener('click', fireBurst);
	bindSelect('motion', 'motion', () => { resetMotion(); trail.length = 0; showMotionFields(); });
	bindSelect('spin-axis', 'spinAxis', () => { motion.spin = 0; showMotionFields(); });
	bindCheck('bank', 'bank');
	bindCheck('follow', 'follow');
	bindCheck('gizmo', 'gizmo');
	bindSelect('background', 'background', applyBackground);
	document.getElementById('reset-motion').addEventListener('click', () => { resetMotion(); trail.length = 0; });
	showMotionFields();
}

// ---------------------------------------------------------------------------------------------- scene and loop

let store = null;
let controls = null;
let grid = null;

function applyBackground() {
	if (store) store.scene.background = new Color(BACKGROUNDS[settings.background] || BACKGROUNDS.sky);
}

function initScene() {
	store = initThreeScene(document.getElementById('viewport'), 1, true);
	const { camera, renderer } = store;
	applyBackground();
	grid = new GridHelper(400, 40, 0x9aa7bd, 0x55617a);
	grid.position.copy(BASE).y -= 20;
	addToScene(grid);
	new DebugLines();

	camera.position.set(30, BASE.y + 12, -40);
	controls = new OrbitControls(camera, renderer.domElement);
	controls.target.copy(BASE);
	controls.enableDamping = true;
	controls.update();

	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});
}

function startLoop() {
	const timer = new Timer();
	const frame = getFrame();
	const lastTarget = new Vector3().copy(BASE);
	let infoClock = 0;

	function tick() {
		requestAnimationFrame(tick);
		timer.update();
		frame.tpf = MATH.clamp(timer.getDelta(), 0, 0.1);
		frame.elapsedTime = timer.getElapsed();
		frame.frame++;
		frame.avgTpf = getSetup().avgTpf || frame.tpf;
		frame.gameTime = frame.systemTime;
		frame.systemTime += frame.tpf;

		updateMotion(frame.tpf);

		if (settings.emission === 'continuous') {
			// Applied every frame: the spawners load asynchronously and ignore a gain until they have their config.
			if (emitter) emitter.call.setEmitterStateValue(settings.gain);
		} else if (settings.burstRepeat) {
			burstClock += frame.tpf;
			if (burstClock >= settings.burstInterval) {
				burstClock = 0;
				fireBurst();
			}
		}

		const anchor = point.getObj3d().position;
		if (settings.follow) {
			tmpVec.copy(rig.position).sub(lastTarget);
			controls.target.add(tmpVec);
			store.camera.position.add(tmpVec);
		}
		lastTarget.copy(rig.position);
		grid.position.set(Math.round(rig.position.x / 10) * 10, BASE.y - 20, Math.round(rig.position.z / 10) * 10);
		if (settings.gizmo) drawGizmo();
		controls.update();

		infoClock += frame.tpf;
		if (infoClock > 0.25) {
			infoClock = 0;
			const v = point.velocity.length();
			document.getElementById('motion-info').textContent =
				`Emitter ${v.toFixed(1)} m/s (${(v * 3.6).toFixed(0)} km/h) · ${anchor.distanceTo(BASE).toFixed(0)} m from start`;
		}

		updateCamera();
		requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		updateSceneMatrixWorld();
	}
	tick();
}

window.addEventListener('beforeunload', (e) => {
	if (editor && editor.hasUnsavedChanges()) {
		e.preventDefault();
		e.returnValue = '';
	}
});

// ---------------------------------------------------------------------------------------------- boot

function setLoadState(text) {
	document.getElementById('load-state').textContent = text;
}

loadSettings();
buildSidebar();

startEngine({
	setState: setLoadState,
	async onReady() {
		initScene();
		startLoop();
		await buildEffectList();
		const kept = keptView();
		if (kept) {
			store.camera.position.fromArray(kept.camera).add(rig.position);
			controls.target.fromArray(kept.target).add(rig.position);
		}
		await selectEffect();
		if (kept) setPlace(document.getElementById('sidebar'), kept.sidebar);
		setLoadState('Running');
		followGame({ update: follow, unsaved: () => !!editor && editor.hasUnsavedChanges(), view });
	},
});
