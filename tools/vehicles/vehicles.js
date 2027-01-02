// Vehicle viewer and editor: runs a real ControllablePiece (model, physics body, controls, effects, lights) over the
// game's ocean and sky, without the game world, in one of three states:
//
//   flight  in the air. Hold flies it straight at the set speed and attitude; Free releases it to the flight model
//   water   floating on the ocean with the game's buoyancy and waves. Hold drives it at the set speed and turn rate
//   ground  on a flat concrete pad, on its wheels (or hull). Hold drives it, or keeps it parked at speed 0
//
// Editors: lights and cockpit screens (lightEditor.js), collision shapes, buoyancy and splash points (shapeEditor.js),
// dynamic points (pointEditor.js), particle effects (the effects tool's EffectEditor). Everything applies live and is
// saved to the content documents.
//
// The toolbar across the top (testBar.js) tries out what the vehicle does: its controls, systems and weapons, and the
// pilot walking aboard (walkAboard.js).
//
// Vehicles face +Z with the left wing at +X and up at +Y.

import { Box3, BoxGeometry, Euler, GridHelper, Mesh, MeshStandardNodeMaterial, Quaternion, Timer, Vector3 } from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { startEngine } from '../../client/js/startup/Engine.js';
import { poolFetch } from '../../client/js/application/utils/PoolUtils.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { ThreeShadows } from '../../client/js/3d/three/fx/ThreeShadows.js';
import { bodyTransformToObj3d, getBodyVelocity } from '../../client/js/application/utils/PhysicsUtils.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { debugDrawControllable } from '../../client/js/application/utils/DebugUtils.js';
import { updateKeyboardFrame } from '../../client/js/application/ui/input/KeyboardState.js';
import { EffectEditor } from '../effects/effectEditor.js';
import { docPath, fetchDoc, loadIndex } from '../shared/contentClient.js';
import { keptView, placeOf, setPlace } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { LightEditor } from './lightEditor.js';
import { PointEditor } from './pointEditor.js';
import { ShapeEditor } from './shapeEditor.js';
import { TestBar } from './testBar.js';
import { VehicleControls } from './vehicleControls.js';
import { WalkAboard } from './walkAboard.js';
import {
	initEnvironment, initThreeScene, requestFrameRender
} from '../../client/js/3d/three/ThreeAPI.js';
import {
	addToScene, getEnvironment, getSetup, updateCamera as updateRenderCamera, updateSceneMatrixWorld
} from '../../client/js/3d/three/ThreeContext.js';
import { addPostrenderCallback } from '../../client/js/application/utils/FrameCallbacks.js';

const DEFAULT_VEHICLE = 'controllable_f14';
const STATE_KEY = 'skrot.vehicles.state';
const WATER_EFFECTS = ['particles_splash_water', 'particles_splash_water_linger'];
const PAD = { top: 20, size: 1200, thickness: 10 }; // m; above the waves
const WRAP = 20000; // m from the origin at which a held vehicle is put back
const RAD = Math.PI / 180;

const SLIDERS = {
	flight: [
		['speed', 'Airspeed', 0, 700, 1, 'm/s'],
		['altitude', 'Altitude', 30, 12000, 10, 'm'],
		['pitch', 'Nose up', -30, 45, 0.5, '°'],
		['roll', 'Right wing down', -180, 180, 1, '°'],
	],
	water: [
		['speed', 'Speed', -10, 40, 0.5, 'm/s'],
		['turn', 'Turn rate', -5, 5, 0.1, '°/s'],
	],
	ground: [
		['speed', 'Speed', -10, 100, 0.5, 'm/s'],
		['turn', 'Turn rate', -30, 30, 0.5, '°/s'],
	],
};

// ---------------------------------------------------------------------------------------------- settings

const settings = {
	vehicle: DEFAULT_VEHICLE,
	state: 'flight',
	hold: true,
	freeze: false,
	tab: 'lights',
	environment: '',
	showPoints: false,
	showCollision: false,
	showBuoyancy: false,
	showUi: false,
	shapeKind: 'collision',
	flight: { speed: 150, altitude: 300, pitch: 4, roll: 0 },
	water: { speed: 15, turn: 0 },
	ground: { speed: 0, turn: 0 },
};

function loadSettings() {
	try {
		const saved = JSON.parse(localStorage.getItem(STATE_KEY) || '{}') || {};
		for (const s of Object.keys(SLIDERS)) saved[s] = { ...settings[s], ...(saved[s] || {}) };
		Object.assign(settings, saved);
	} catch (e) { /* private window or blocked storage: defaults */ }
	if (!SLIDERS[settings.state]) settings.state = 'flight';
	const hashVehicle = decodeURIComponent(location.hash.slice(1));
	if (hashVehicle) settings.vehicle = hashVehicle;
}

function saveSettings() {
	try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

const el = (id) => document.getElementById(id);
const setLoadState = (text) => { el('load-state').textContent = text; };

// ---------------------------------------------------------------------------------------------- physics states

let AmmoLib = null;
let physicsWorld = null;
let btTransform = null;
let btVec = null;
let btQuat = null;

let piece = null;
let body = null;
let pad = null; // { body, mesh, grid, active }
const bounds = new Box3(new Vector3(-5, -2, -5), new Vector3(5, 2, 5)); // of the vehicle, in its own axes

let placePending = false; // put the vehicle at the start of its state on the next step
let releasePending = false; // flight, Free: hand over at the held speed and attitude
let frozenAt = null; // { pos, quat } while motion is frozen
// After a jump the body is held for a few rendered frames: the flight model takes surface and engine attitudes from the
// drawn model, which only follows the body after the next render, and would otherwise apply huge forces to the old pose.
// For the same reason physics only steps after a new render (startLoop): nothing is drawn while the renderer starts.
const SETTLE_FRAMES = 4;
let renders = 0; // frames drawn
let steppedRender = 0; // the drawn frame physics last stepped after
const settle = { until: -1, pos: new Vector3(), quat: new Quaternion(), vel: new Vector3() };

function jumpTo(pos, quat, vel) {
	if (walk) walk.keepPlace();
	settle.pos.copy(pos);
	settle.quat.copy(quat);
	settle.vel.copy(vel);
	settle.until = renders + SETTLE_FRAMES;
	holdSettle();
}

function holdSettle() {
	setBodyPose(settle.pos, settle.quat);
	setVelocity(settle.vel.x, settle.vel.y, settle.vel.z);
	setSpin(0, 0, 0);
}

const pose = { position: new Vector3(), quaternion: new Quaternion() };
const euler = new Euler(0, 0, 0, 'YXZ');
const vec = new Vector3();
const vel = new Vector3();

function setBodyPose(pos, quat) {
	btTransform.setIdentity();
	btTransform.getOrigin().setValue(pos.x, pos.y, pos.z);
	btQuat.setValue(quat.x, quat.y, quat.z, quat.w);
	btTransform.setRotation(btQuat);
	body.setWorldTransform(btTransform);
	body.getMotionState().setWorldTransform(btTransform);
}

function setVelocity(x, y, z) {
	btVec.setValue(x, y, z);
	body.setLinearVelocity(btVec);
}

function setSpin(x, y, z) {
	btVec.setValue(x, y, z);
	body.setAngularVelocity(btVec);
}

function flightAttitude(out) {
	// Facing +Z: a negative X rotation lifts the nose, a positive Z rotation puts the right wing down.
	return out.setFromEuler(euler.set(-settings.flight.pitch * RAD, 0, settings.flight.roll * RAD));
}

function place() {
	placePending = false;
	frozenAt = null;
	// Bullet switches a body off when its position stops being a number; activate() does not switch it on again.
	body.clearForces();
	body.forceActivationState(1); // ACTIVE_TAG
	if (settings.state === 'flight') {
		vec.set(0, settings.flight.altitude, 0);
		flightAttitude(pose.quaternion);
	} else {
		// On the water the origin is the design water line; on the pad the lowest part starts just above it.
		vec.set(0, settings.state === 'ground' ? PAD.top - bounds.min.y + 0.5 : 0, 0);
		pose.quaternion.identity();
	}
	jumpTo(vec, pose.quaternion, vel.set(0, 0, settings[settings.state].speed));
	usePad(settings.state === 'ground');
}

// Registered before the vehicle is fetched from its pool, so it runs before the piece's force processor.
function stateStep(dt) {
	if (!body) return;
	body.activate(true);
	if (placePending) place();
	if (renders < settle.until) {
		holdSettle();
		return;
	}
	bodyTransformToObj3d(body, pose);
	if (!isFinite(pose.position.lengthSq() + pose.quaternion.lengthSq() + getBodyVelocity(body).lengthSq())) {
		console.warn('The physics of the vehicle broke down (NaN); starting its state again.');
		place();
		return;
	}

	if (settings.freeze || [shapeEditor, pointEditor].some((e) => e && e.editing)) {
		if (!frozenAt) frozenAt = { pos: pose.position.clone(), quat: pose.quaternion.clone() };
		setBodyPose(frozenAt.pos, frozenAt.quat);
		setVelocity(0, 0, 0);
		setSpin(0, 0, 0);
		return;
	}
	if (frozenAt) {
		frozenAt = null;
		releasePending = true;
	}

	const s = settings[settings.state];
	const limit = settings.state === 'ground' ? PAD.size * 0.3 : WRAP;
	if (settings.hold && Math.hypot(pose.position.x, pose.position.z) > limit) {
		vec.set(0, pose.position.y, 0);
		jumpTo(vec, pose.quaternion, vel.copy(getBodyVelocity(body)));
		return;
	}

	if (settings.state === 'flight') {
		if (!settings.hold && !releasePending) return;
		vec.set(pose.position.x, settings.flight.altitude, pose.position.z);
		if (!settings.hold) {
			// Release at the set speed and attitude, from where the vehicle is.
			releasePending = false;
			vec.y = pose.position.y;
			jumpTo(vec, flightAttitude(pose.quaternion), vel.set(0, 0, s.speed));
			return;
		}
		setBodyPose(vec, flightAttitude(pose.quaternion));
		setVelocity(0, 0, s.speed);
		setSpin(0, 0, 0);
	} else if (settings.hold) {
		// Speed along the heading and the turn rate are given; heave, pitch and roll stay with the physics.
		const v = body.getLinearVelocity();
		const w = body.getAngularVelocity();
		vec.set(0, 0, 1).applyQuaternion(pose.quaternion).setY(0).normalize().multiplyScalar(s.speed);
		setVelocity(vec.x, v.y(), vec.z);
		// A positive turn rate turns right, towards -X.
		setSpin(w.x(), -s.turn * RAD, w.z());
	}
}

function usePad(on) {
	if (!pad) {
		if (!on) return;
		const half = new AmmoLib.btVector3(PAD.size / 2, PAD.thickness / 2, PAD.size / 2);
		const shape = new AmmoLib.btBoxShape(half);
		const trx = new AmmoLib.btTransform();
		trx.setIdentity();
		trx.getOrigin().setValue(0, PAD.top - PAD.thickness / 2, 0);
		const inertia = new AmmoLib.btVector3(0, 0, 0);
		const padBody = new AmmoLib.btRigidBody(new AmmoLib.btRigidBodyConstructionInfo(0, new AmmoLib.btDefaultMotionState(trx), shape, inertia));
		padBody.setFriction(0.9);

		const material = new MeshStandardNodeMaterial({ color: 0x74777a, roughness: 0.95, metalness: 0 });
		const mesh = new Mesh(new BoxGeometry(PAD.size, PAD.thickness, PAD.size), material);
		mesh.position.y = PAD.top - PAD.thickness / 2;
		mesh.receiveShadow = true;
		const grid = new GridHelper(PAD.size, PAD.size / 10, 0x50545a, 0x62666b);
		grid.position.y = PAD.top + 0.02;
		addToScene(mesh);
		addToScene(grid);
		pad = { body: padBody, mesh, grid, active: false };
	}
	if (pad.active !== on) {
		pad.active = on;
		if (on) physicsWorld.addRigidBody(pad.body);
		else physicsWorld.removeRigidBody(pad.body);
	}
	pad.mesh.visible = pad.grid.visible = on;
}

const isSettled = () => !placePending && renders > settle.until;

function setState(state) {
	settings.state = state;
	placePending = true;
	setGear(state === 'ground');
	showState();
	saveSettings();
}

// ---------------------------------------------------------------------------------------------- sidebar

function slider(label, min, max, step, unit, value, onSet) {
	const box = document.createElement('div');
	box.className = 'slider';
	box.innerHTML = `<div class="head"><span>${label}${unit ? ` <span class="muted">(${unit})</span>` : ''}</span><input type="number" min="${min}" max="${max}" step="${step}"></div>` +
		`<input type="range" min="${min}" max="${max}" step="${step}">`;
	const [num, range] = box.querySelectorAll('input');
	num.setAttribute('aria-label', label);
	range.setAttribute('aria-label', label);
	const show = (v) => { range.value = v; num.value = +(+v).toFixed(3); };
	const set = (v) => {
		v = parseFloat(v);
		if (!isFinite(v)) return;
		v = MATH.clamp(v, min, max);
		show(v);
		onSet(v);
	};
	range.addEventListener('input', () => set(range.value));
	num.addEventListener('change', () => set(num.value));
	show(value);
	return { box, set };
}

function showState() {
	if (testBar) testBar.show();
	document.querySelectorAll('#state button').forEach((b) => b.classList.toggle('active', b.dataset.state === settings.state));
	document.querySelectorAll('#hold button').forEach((b) => b.classList.toggle('active', (b.dataset.hold === '1') === settings.hold));
	el('freeze').checked = settings.freeze;
	const box = el('state-sliders');
	box.innerHTML = '';
	const values = settings[settings.state];
	for (const [key, label, min, max, step, unit] of SLIDERS[settings.state]) {
		box.appendChild(slider(label, min, max, step, unit, values[key], (v) => { values[key] = v; saveSettings(); }).box);
	}
}

function showTab(tab) {
	if (tab === 'water') tab = 'shapes'; // its name in settings saved before the collision shapes
	if (!document.querySelector(`[data-panel="${tab}"]`)) tab = 'lights';
	settings.tab = tab;
	document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
	document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
	saveSettings();
}

let lights = null;
let lightEditor = null;
let shapeEditor = null;
let pointEditor = null;
let effectEditor = null;
let leaving = false;
const kept = keptView() || {}; // what keepView() gave before the page started again
let vehicleControls = null; // the vehicle's own on-screen controls (Show vehicle controls)
let testBar = null;
let walk = null; // the pilot aboard
const unsaved = () => [lightEditor, shapeEditor, pointEditor, effectEditor].some((e) => e && e.hasUnsavedChanges());

function setHold(on) {
	settings.hold = on;
	releasePending = !on;
	showState();
	saveSettings();
}

/** The vehicle's controls make way for the pilot's. */
function showVehicleControls(on) {
	settings.showUi = on;
	saveSettings();
	el('show-ui').checked = on;
	vehicleControls.setShown(on && !(walk && walk.on));
	if (testBar) testBar.show();
}

function startTestBar() {
	walk = new WalkAboard(piece, {
		controls, isSettled,
		status: el('walk-status'),
		lowest: () => (settings.state === 'ground' ? PAD.top - 8 : 0.5),
		onChange: walkChanged,
	});
	const bar = el('testbar');
	testBar = new TestBar(bar, piece, walk, {
		setInput: (id, value) => inputSliders[id].set(value),
		controlsShown: () => vehicleControls.shown,
		hasControl: () => vehicleControls.shown && !settings.hold,
		takeControl(on) {
			walk.leave();
			setHold(!on);
			showVehicleControls(on);
		},
		reset: () => { placePending = true; },
	});
	new ResizeObserver(() => document.body.style.setProperty('--bar-height', `${bar.offsetHeight}px`)).observe(bar);
	if (kept.walk && piece.getDynamicPoint(kept.walk)) walk.goTo(kept.walk);
}

let viewBefore = null; // the view of the vehicle, while the pilot has the camera
function walkChanged() {
	if (walk.on && !viewBefore) {
		viewBefore = vehicleView();
		if (view) {
			el('view').value = '';
			setView('');
		}
		controls.enablePan = false;
		// A ship is walked on where it belongs.
		if (settings.state === 'flight') setState('water');
	} else if (!walk.on && viewBefore) {
		const before = viewBefore;
		viewBefore = null;
		controls.enablePan = true;
		controls.minDistance = 0;
		controls.maxDistance = MAX_ORBIT;
		lastTarget.copy(piece.getObj3d().position);
		store.camera.position.fromArray(before.camera).add(lastTarget);
		controls.target.fromArray(before.target).add(lastTarget);
		if (before.viewPoint) {
			el('view').value = before.viewPoint;
			setView(before.viewPoint);
		}
	}
	showVehicleControls(settings.showUi);
}

function buildSidebar() {
	document.querySelectorAll('#state button').forEach((b) => b.addEventListener('click', () => setState(b.dataset.state)));
	document.querySelectorAll('#hold button').forEach((b) => b.addEventListener('click', () => setHold(b.dataset.hold === '1')));
	el('freeze').addEventListener('change', () => { settings.freeze = el('freeze').checked; saveSettings(); });
	el('reset').addEventListener('click', () => { placePending = true; });
	document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
	el('show-points').checked = settings.showPoints;
	el('show-points').addEventListener('change', () => { settings.showPoints = el('show-points').checked; saveSettings(); });
	for (const [id, key] of [['show-collision', 'showCollision'], ['show-buoyancy', 'showBuoyancy']]) {
		el(id).checked = settings[key];
		el(id).addEventListener('change', () => { settings[key] = el(id).checked; saveSettings(); });
	}
	vehicleControls = new VehicleControls(el('ui-status'), () => el('reset-inputs').click(), 'In Ground and Water, pick Free to drive with them.');
	el('show-ui').checked = settings.showUi;
	el('show-ui').addEventListener('change', () => showVehicleControls(el('show-ui').checked));
	el('view').add(new Option('Orbit', ''));
	el('view').addEventListener('change', () => {
		const id = el('view').value;
		if (walk) walk.leave();
		el('view').value = id;
		setView(id);
	});
	showState();
	showTab(settings.tab);
}

async function listVehicles() {
	const select = el('vehicle');
	const index = await loadIndex();
	const ids = Object.keys(index.json || index).filter((k) => k.startsWith('controllable_') && !k.includes('__')).sort();
	if (!ids.includes(settings.vehicle)) settings.vehicle = DEFAULT_VEHICLE;
	select.replaceChildren(...ids.map((id) => new Option(id.replace('controllable_', ''), id)));
	select.value = settings.vehicle;
}

async function buildVehicleList() {
	const select = el('vehicle');
	await listVehicles();
	// Pieces own physics bodies and step callbacks that are not torn down, so a new vehicle starts a fresh page.
	select.addEventListener('change', () => {
		if (unsaved() && !confirm('Discard the unsaved changes?')) {
			select.value = settings.vehicle;
			return;
		}
		leaving = true;
		settings.vehicle = select.value;
		saveSettings();
		location.hash = encodeURIComponent(select.value);
		location.reload();
	});
}

const inputSliders = {};
let gearToSet = null; // the gear input a loading vehicle gets in a moment

function buildInputs() {
	const box = el('inputs');
	const ids = Object.keys(piece.inputs);
	box.innerHTML = ids.length ? '' : '<div class="muted small">This vehicle has no inputs.</div>';
	for (const id of ids) {
		const st = piece.inputs[id].state;
		const s = slider(id.replace(/^INPUT_/, ''), st.min, st.max, (st.max - st.min) / 200, '', st.value, (v) => piece.setInputTargetState(id, v));
		inputSliders[id] = { set: s.set, center: st.min < 0 ? 0 : st.value, get: () => parseFloat(s.box.querySelector('input').value) };
		box.appendChild(s.box);
	}
	el('reset-inputs').addEventListener('click', () => {
		for (const id in inputSliders) if (id !== 'INPUT_GEAR') inputSliders[id].set(inputSliders[id].center);
	});
}

function setGear(down) {
	if (inputSliders.INPUT_GEAR) inputSliders.INPUT_GEAR.set(down ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------- time of day

function buildEnvironments() {
	const select = el('environment');
	const status = getEnvironment().getStatusMap();
	if (!status.configIds || !status.configIds.length) { // the list loads on its own
		setTimeout(buildEnvironments, 100);
		return;
	}
	const ids = (status.configIds || []).filter((id) => id !== 'current');
	for (const id of ids) select.add(new Option(id.replace(/_/g, ' '), id));
	// Sent as an event: the ENVIRONMENT_INDEX setting would also change the game's saved time of day.
	const apply = (time) => evt.dispatch(ENUMS.Event.ADVANCE_ENVIRONMENT, { envId: settings.environment, time });
	if (!ids.includes(settings.environment)) settings.environment = ids.includes('sunny_day') ? 'sunny_day' : ids[0];
	select.value = settings.environment;
	select.addEventListener('change', () => { settings.environment = select.value; apply(1.5); saveSettings(); });
	setTimeout(() => apply(0.5), 500); // after the environment has taken its start value
}

// ---------------------------------------------------------------------------------------------- vehicle

/** Particle effects the vehicle's control dynamics emit, then the shared water effects. */
async function vehicleEffects() {
	const found = new Set();
	const vehicle = (await fetchDoc(piece.json.controllable)).doc.data;
	await Promise.all((vehicle.control_dynamics || []).map(async (id) => {
		const entry = (await fetchDoc(id)).doc.data;
		const dynamic = (await fetchDoc(entry.file)).doc.data;
		for (const t of dynamic.targets || []) for (const e of t.emitters || []) for (const p of e.particles || []) found.add(p);
	}));
	const own = [...found].filter((id) => docPath(id));
	return { own, all: [...own, ...WATER_EFFECTS] };
}

async function startEffects() {
	const select = el('effect');
	const { own, all } = await vehicleEffects();
	for (const id of all) select.add(new Option(id.replace('particles_', '').replace(/_/g, ' '), id));
	const open = async (id) => {
		effectEditor = null;
		const root = el('effect-editor');
		root.innerHTML = '';
		const next = new EffectEditor(root, id);
		await next.load();
		if (select.value === id) effectEditor = next;
	};
	let shown = all.includes(kept.effect) ? kept.effect : settings.state === 'water' || !own.length ? WATER_EFFECTS[0] : own[0];
	const show = (id) => open(id).catch((e) => { el('effect-editor').textContent = `Could not load ${id}: ${e.message}`; });
	select.value = shown;
	select.addEventListener('change', () => {
		if (effectEditor && effectEditor.hasUnsavedChanges() && !confirm('Leave this effect without saving? The changes stay visible until you reload.')) {
			select.value = shown;
			return;
		}
		shown = select.value;
		show(shown);
	});
	await show(shown);
}

function startLights() {
	if (!piece.lights) {
		el('lights').innerHTML = '<div class="muted small">This vehicle has no lights texture, so there are no lamps to edit. The F-14 and the Enterprise have one.</div>';
		return;
	}
	return new Promise((resolve) => piece.lights.whenReady((lt) => {
		lights = lt;
		const editor = new LightEditor(el('lights'), lt, { approach: viewApproach });
		editor.load().then(() => { lightEditor = editor; }, (e) => { el('lights').textContent = `Could not load the lights: ${e.message}`; }).then(resolve);
	}));
}

/** The 3D view, for the editors with a gizmo. */
const editorView = () => ({ camera: store.camera, dom: store.renderer.domElement, setOrbit: (on) => { controls.enabled = on && !atViewPoint(); } });

function startShapes() {
	const editor = new ShapeEditor(el('shapes'), piece, bounds, editorView(), settings);
	for (const kind in kept.shapes || {}) editor.lists[kind].selected = kept.shapes[kind];
	return editor.load().then(() => { shapeEditor = editor; }, (e) => { el('shapes').textContent = `Could not load the shapes: ${e.message}`; });
}

function startPoints() {
	const editor = new PointEditor(el('points'), piece, bounds, editorView());
	editor.selected = kept.point || null;
	return editor.load().then(() => { pointEditor = editor; }, (e) => { el('points').textContent = `Could not load the points: ${e.message}`; });
}

function loadVehicle() {
	setLoadState(`Loading ${settings.vehicle.replace('controllable_', '')}…`);
	piece = poolFetch('ControllablePiece');
	piece.initControllable(settings.vehicle, (loaded) => {
		loaded.addToScene();
		// The body is made once its physical document (and any collision mesh) has loaded.
		const ready = setInterval(() => {
			if (!loaded.getAmmoBody()) return;
			clearInterval(ready);
			vehicleReady(loaded);
		}, 50);
	}, [0, settings.flight.altitude, 0], [0, 0, 0]);
}

function vehicleReady(loaded) {
	const obj3d = loaded.getObj3d();
	const measured = new Box3();
	// Measured in the vehicle's own axes.
	const pos = obj3d.position.clone(), quat = obj3d.quaternion.clone();
	obj3d.position.set(0, 0, 0);
	obj3d.quaternion.identity();
	obj3d.updateMatrixWorld(true);
	measured.setFromObject(obj3d);
	obj3d.position.copy(pos);
	obj3d.quaternion.copy(quat);
	obj3d.updateMatrixWorld(true);
	if (!measured.isEmpty()) bounds.copy(measured);

	body = loaded.getAmmoBody();
	placePending = true;
	buildInputs();
	vehicleControls.attach(loaded).then(() => showVehicleControls(settings.showUi));
	// The model loads with its gear down while the input says up, and the joints only move when the input changes:
	// lower it first, then raise it for the states without wheels on the ground.
	setGear(true);
	const gear = kept.inputs?.INPUT_GEAR ?? (settings.state === 'ground' ? 1 : 0);
	gearToSet = gear;
	setTimeout(() => {
		gearToSet = null;
		setGear(gear);
	}, 3000);
	for (const id in kept.inputs || {}) if (id !== 'INPUT_GEAR' && inputSliders[id]) inputSliders[id].set(kept.inputs[id]);
	const panels = [startLights(), startShapes(), startPoints(),
		startEffects().catch((e) => { el('effect-editor').textContent = `Could not list the effects: ${e.message}`; })];
	Promise.all(panels).then(() => { if (kept.sidebar) setPlace(el('sidebar'), kept.sidebar); });
	const size = bounds.getSize(new Vector3());
	frameVehicle(size.length());
	if (kept.camera) {
		store.camera.position.fromArray(kept.camera).add(lastTarget);
		controls.target.fromArray(kept.target).add(lastTarget);
	}
	el('vehicle-info').textContent = `${loaded.getLabel()} · ${(loaded.getMass() || 0).toLocaleString()} kg · ${size.z.toFixed(1)} × ${size.x.toFixed(1)} × ${size.y.toFixed(1)} m`;
	setLoadState('Running');
	setTimeout(() => { // points load after the vehicle
		buildViews();
		startTestBar();
	}, 1000);
	// A vehicle is put together once: what it is made of shows after a new start, which keeps the view.
	followGame({ update: followList, unsaved, view: keepView });
}

/** The camera, as seen from the vehicle. */
function vehicleView() {
	return {
		camera: store.camera.position.clone().sub(lastTarget).toArray(),
		target: controls.target.clone().sub(lastTarget).toArray(),
		viewPoint: el('view').value,
	};
}

/** What the page shows, over a new start; places are seen from the vehicle. */
function keepView() {
	const inputs = {};
	for (const id in inputSliders) inputs[id] = inputSliders[id].get();
	if (gearToSet !== null) inputs.INPUT_GEAR = gearToSet;
	const shapes = {};
	if (shapeEditor) for (const kind in shapeEditor.lists) shapes[kind] = shapeEditor.lists[kind].selected;
	return {
		inputs, shapes,
		...(viewBefore || vehicleView()),
		walk: walk && walk.place,
		effect: el('effect').value,
		point: pointEditor && pointEditor.selected,
		sidebar: placeOf(el('sidebar')),
	};
}

async function followList(change) {
	if (change.any((id) => id.startsWith('controllable_'))) await listVehicles();
}

// ---------------------------------------------------------------------------------------------- camera

let store = null;
let controls = null;
let view = null; // DynamicPoint the camera sits on, or null for orbit
const atViewPoint = () => view !== null;
const look = { yaw: 0, pitch: 0 };
const lastTarget = new Vector3();
const lookQuat = new Quaternion();
const ORBIT_FOV = 45;
const MAX_ORBIT = 5000; // m

function frameVehicle(size) {
	const obj3d = piece.getObj3d();
	lastTarget.copy(obj3d.position);
	controls.target.copy(obj3d.position);
	store.camera.position.set(0.75, 0.3, 0.8).multiplyScalar(size * 1.2).add(obj3d.position);
}

function buildViews() {
	const points = piece.assetInstance.dynamicPoints.filter((p) => /VIEW/.test(p.id));
	for (const p of points) el('view').add(new Option(p.id.replace(/_/g, ' ').toLowerCase(), p.id));
	if (points.some((p) => p.id === kept.viewPoint)) {
		el('view').value = kept.viewPoint;
		setView(kept.viewPoint);
	}
}

function setView(id) {
	view = id ? piece.assetInstance.call.getPointById(id) : null;
	look.yaw = look.pitch = 0;
	const { camera } = store;
	camera.fov = view ? 60 : ORBIT_FOV;
	camera.updateProjectionMatrix();
	controls.enabled = !view;
	if (!view) frameVehicle(bounds.getSize(new Vector3()).length());
}

/** Orbit view from the approach to a carrier: metres before the landing aid, degrees off its glideslope. */
function viewApproach(distance, error) {
	if (walk) walk.leave();
	el('view').value = '';
	setView('');
	const aid = lights.landingAid, ship = piece.getObj3d();
	controls.target.copy(aid.lens).applyQuaternion(ship.quaternion).add(ship.position);
	aid.approachPoint(ship, distance, error, 0, store.camera.position);
	controls.update();
}

/** On a view point: drag looks around, the wheel zooms. */
function bindLook(dom) {
	let drag = false;
	dom.addEventListener('pointerdown', () => { drag = true; });
	window.addEventListener('pointerup', () => { drag = false; });
	window.addEventListener('pointermove', (e) => {
		if (!view || !drag) return;
		const speed = 0.003 * store.camera.fov / 60;
		look.yaw += e.movementX * speed;
		look.pitch = MATH.clamp(look.pitch + e.movementY * speed, -1.5, 1.5);
	});
	dom.addEventListener('wheel', (e) => {
		if (!view) return;
		store.camera.fov = MATH.clamp(store.camera.fov * (1 + e.deltaY * 0.001), 8, 90);
		store.camera.updateProjectionMatrix();
	}, { passive: true });
}

function updateCamera() {
	if (walk && walk.updateCamera()) return;
	const obj3d = piece.getObj3d();
	if (view) {
		view.updateDynamicPoint();
		const p = view.getObj3d();
		store.camera.position.copy(p.position);
		store.camera.quaternion.copy(p.quaternion).multiply(lookQuat.setFromEuler(euler.set(look.pitch, look.yaw, 0)));
		return;
	}
	// Follow the vehicle without fighting the orbit.
	vec.copy(obj3d.position).sub(lastTarget);
	controls.target.add(vec);
	store.camera.position.add(vec);
	lastTarget.copy(obj3d.position);
	controls.update();
}

// ---------------------------------------------------------------------------------------------- scene and loop

function initScene() {
	store = initThreeScene(el('viewport'), 1, true);
	const { camera, renderer } = store;
	new DebugLines();
	camera.position.set(28, settings.flight.altitude + 10, 26);
	controls = new OrbitControls(camera, renderer.domElement);
	controls.target.set(0, settings.flight.altitude, 0);
	controls.maxDistance = MAX_ORBIT;
	controls.camera = camera; // as the game's camera functions expect it
	controls.enableDamping = true;
	bindLook(renderer.domElement);
	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});
}

let infoAt = 0;
function updateInfo(now) {
	if (now - infoAt < 250) return;
	infoAt = now;
	const p = piece.getObj3d().position;
	const speed = getBodyVelocity(body).length();
	const status = piece.assetInstance.status;
	const on = status.getStatus(ENUMS.InstanceStatus.WEIGHT_ON_WHEELS) ? ' · on wheels' : status.getStatus(ENUMS.InstanceStatus.WEIGHT_ON_WATER) ? ' · in water' : '';
	el('state-info').textContent = `${speed.toFixed(1)} m/s (${(speed * 3.6).toFixed(0)} km/h, ${(speed * 1.94384).toFixed(0)} kn) · height ${p.y.toFixed(1)} m${on}`;
}

function startLoop() {
	const timer = new Timer();
	const frame = getFrame();
	addPostrenderCallback(() => { renders++; });

	function tick() {
		requestAnimationFrame(tick);
		timer.update();
		frame.tpf = MATH.clamp(timer.getDelta(), 0, 0.1);
		frame.elapsedTime = timer.getElapsed();
		frame.frame++;
		frame.avgTpf = getSetup().avgTpf || frame.tpf;
		frame.gameTime = frame.systemTime;
		frame.systemTime += frame.tpf;

		if (renders !== steppedRender) {
			steppedRender = renders;
			window.AmmoAPI.updatePhysicsSimulation(frame.tpf);
		}

		if (piece && body) {
			const now = performance.now();
			if (walk) walk.update(now);
			updateCamera();
			updateInfo(now);
			updateKeyboardFrame(frame.frame);
			vehicleControls.update(now);
			if (testBar) testBar.update();
			if (settings.showPoints) debugDrawControllable(piece);
			if (shapeEditor) shapeEditor.update(now, settings.tab === 'shapes');
			if (pointEditor) pointEditor.update(settings.tab === 'points');
			if (settings.tab === 'lights' && lightEditor) lightEditor.draw(frame.systemTime);
		} else {
			controls.update();
		}

		updateRenderCamera();
		requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		updateSceneMatrixWorld();
	}
	tick();
}

window.addEventListener('beforeunload', (e) => {
	if (!leaving && unsaved()) {
		e.preventDefault();
		e.returnValue = '';
	}
});

// ---------------------------------------------------------------------------------------------- boot

loadSettings();
buildSidebar();
const listed = buildVehicleList().catch((e) => setLoadState(`Could not list the vehicles: ${e.message}`));

startEngine({
	setState: setLoadState,
	onPhysics(world, lib) {
		physicsWorld = world;
		AmmoLib = lib;
		btTransform = new lib.btTransform();
		btVec = new lib.btVector3(0, 0, 0);
		btQuat = new lib.btQuaternion(0, 0, 0, 1);
		window.AmmoAPI.registerPhysicsStepCallback(stateStep);
	},
	async onReady() {
		await listed;
		initScene();
		startLoop();
		setLoadState('Loading sky and ocean…');
		initEnvironment(store, () => {
			buildEnvironments();
			loadVehicle();
		});
		new ThreeShadows(store);
	},
});

// For the browser console and automated checks.
window.vehicleTool = {
	settings, setState, setView,
	get piece() { return piece; },
	get body() { return body; },
	get lights() { return lights; },
	get editors() { return { lights: lightEditor, shapes: shapeEditor, points: pointEditor, effects: effectEditor }; },
	get camera() { return store.camera; },
	get controls() { return controls; },
	get walk() { return walk; },
};
