// Windtunnel: runs a vehicle's real flight model (ControllablePiece + ControllableForceProcessor on Ammo) against a
// configurable airflow, without the game world, and draws the per-surface aerodynamic forces.
//
// The flight model has no wind input: it reads airspeed from the rigid body's own velocity. The tunnel therefore
// moves the body through still air: every physics step, before the force processor runs, it puts the body back on
// the mount and sets its velocity to -airflow (Fixed), or keeps the rotation the forces produced (Gimbal). In Free
// mode the vehicle is released at the airflow velocity and flies on its own.
//
// Vehicles face +Z (nose/cannon at +Z, engines and tail at -Z, left wing at +X; engine points are turned 180° so
// their local -Z thrust pushes along +Z). Air therefore flows along -Z through the tunnel, from nose to tail.

import {
	Color, DirectionalLight, DoubleSide, Euler, GridHelper, HemisphereLight, Mesh, MeshBasicNodeMaterial, Object3D, PlaneGeometry,
	Quaternion, Timer, Vector3
} from 'three';
import { texture as textureNode, uv, vec2 } from 'three/tsl';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { startEngine } from '../../client/js/startup/Engine.js';
import { poolFetch } from '../../client/js/application/utils/PoolUtils.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { bodyTransformToObj3d, getBodyVelocity } from '../../client/js/application/utils/PhysicsUtils.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { debugDrawControllable } from '../../client/js/application/utils/DebugUtils.js';
import { listDocIds } from '../shared/contentClient.js';
import { keptView, placeOf, setPlace } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { SurfaceEditor } from './surfaceEditor.js';
import { setParticleFrameVelocity } from '../../client/js/3d/three/fx/ParticleNodes.js';
import { engineState, throttleForStage } from '../../client/js/application/utils/EngineEnvelope.js';
import { initThreeScene, requestFrameRender } from '../../client/js/3d/three/ThreeAPI.js';
import { addToScene, getSetup, updateCamera, updateSceneMatrixWorld } from '../../client/js/3d/three/ThreeContext.js';

const DEFAULT_VEHICLE = 'controllable_f14';
const STATE_KEY = 'skrot.windtunnel.state';

// ---------------------------------------------------------------------------------------------- settings

const DEBUG_VIEWS = [
	{ key: 'plates', label: 'Surface plates', color: 'GREY', css: '#9ca3af', on: true },
	{ key: 'lift', label: 'Lift (surface Y)', color: 'YELLOW', css: '#ffff66', on: true },
	{ key: 'side', label: 'Side force (surface X)', color: 'GREEN', css: '#00ff00', on: true },
	{ key: 'drag', label: 'Drag (induced + base)', color: 'RED', css: '#ff0000', on: true },
	{ key: 'flow', label: 'Local airflow per surface', color: 'CYAN', css: '#80ffff', on: false },
	{ key: 'normal', label: 'Surface normals', color: 'BLUE', css: '#3b82f6', on: false },
	{ key: 'thrust', label: 'Engine thrust', color: 'ORANGE', css: '#ffcc4d', on: true },
	{ key: 'total', label: 'Total aero force at CoM', color: 'WHITE', css: '#ffffff', on: true },
	{ key: 'torque', label: 'Aero torque (axis)', color: 'MAGENTA', css: '#ff00ff', on: false },
	{ key: 'points', label: 'Dynamic points', color: null, css: null, on: false },
	{ key: 'streaks', label: 'Flow streaks', color: 'AQUA', css: '#00ffff', on: true },
	{ key: 'hud', label: 'HUD: net force and torque', color: null, css: null, on: true },
];

const settings = {
	vehicle: DEFAULT_VEHICLE,
	speed: 120,
	aoa: 4,
	slip: 0,
	roll: 0,
	altitude: 1000,
	mount: 'fixed',
	gravity: false,
	vectorScale: -1.3, // log10 of metres per kN
	debug: Object.fromEntries(DEBUG_VIEWS.map((d) => [d.key, d.on])),
	hudCollapsed: { force: false, torque: false },
	lights: { systems: {}, displays: {}, lampTest: false, preview: false },
};

function loadSettings() {
	try {
		const saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
		if (saved) Object.assign(settings, saved, {
			debug: { ...settings.debug, ...(saved.debug || {}) },
			hudCollapsed: { ...settings.hudCollapsed, ...(saved.hudCollapsed || {}) },
			lights: { systems: {}, displays: {}, lampTest: false, preview: false, ...(saved.lights || {}) },
		});
	} catch (e) { /* private window or blocked storage: defaults */ }
	const hashVehicle = decodeURIComponent(location.hash.slice(1));
	if (hashVehicle) settings.vehicle = hashVehicle;
}

function saveSettings() {
	try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------------------------- tunnel state

let AmmoLib = null;
let physicsWorld = null;
let piece = null;
let editor = null; // SurfaceEditor, once the vehicle and its mirrored surfaces have loaded
let body = null;
let btTransform = null;
let btVec = null;
let btQuat = null;

const mountPos = new Vector3();
const mountQuat = new Quaternion();
const mountEuler = new Euler(0, 0, 0, 'YXZ');
const bodyObj = new Object3D();
// Where the vehicle is drawn this frame: its visual's pose (aligned to the body in a postrender callback). Everything
// drawn on the vehicle (force vectors, plates, streaks) uses it, so it sits on the rendered model; readouts use bodyObj.
const drawFrame = new Object3D();
const airVel = new Vector3(); // velocity of the body through the air (= -airflow)
let releaseFree = true; // apply the release state on the next step (entering Free, or Reset)

// What the force processor applied this step (captured from AmmoAPI.applyForceAndTorqueToBody; see hookForceCapture).
const captured = {
	calls: 0,
	thrust: new Vector3(), // N (world)
	thrustTorque: new Vector3(),
	aero: new Vector3(), // N (world)
	aeroTorque: new Vector3(), // N·m (world)
};

function updateMount() {
	mountPos.set(0, settings.altitude, 0);
	// Facing +Z: a negative X rotation lifts the nose (+AoA); a positive Y rotation turns the nose to the left
	// (+X), so the air arrives from the right (+sideslip); a positive Z rotation lifts the left wing, i.e. right
	// wing down (+roll).
	const rad = Math.PI / 180;
	mountEuler.set(-settings.aoa * rad, settings.slip * rad, settings.roll * rad, 'YXZ');
	mountQuat.setFromEuler(mountEuler);
	airVel.set(0, 0, settings.speed);
}

function setBodyPose(pos, quat) {
	btTransform.setIdentity();
	btTransform.getOrigin().setValue(pos.x, pos.y, pos.z);
	btQuat.setValue(quat.x, quat.y, quat.z, quat.w);
	btTransform.setRotation(btQuat);
	body.setWorldTransform(btTransform);
	body.getMotionState().setWorldTransform(btTransform);
}

function setBodyLinearVelocity(v) {
	btVec.setValue(v.x, v.y, v.z);
	body.setLinearVelocity(btVec);
}

function setBodyAngularVelocity(x, y, z) {
	btVec.setValue(x, y, z);
	body.setAngularVelocity(btVec);
}

// Registered before the vehicle is fetched from its pool, so it runs before the piece's ControllableForceProcessor.
function tunnelStep() {
	captured.calls = 0;
	if (!body) return;
	body.activate(true);

	if (settings.mount === 'fixed') {
		setBodyPose(mountPos, mountQuat);
		setBodyLinearVelocity(airVel);
		setBodyAngularVelocity(0, 0, 0);
	} else if (settings.mount === 'gimbal') {
		bodyTransformToObj3d(body, bodyObj);
		if (releaseFree) {
			bodyObj.quaternion.copy(mountQuat);
			setBodyAngularVelocity(0, 0, 0);
			releaseFree = false;
		}
		setBodyPose(mountPos, bodyObj.quaternion);
		setBodyLinearVelocity(airVel);
	} else if (releaseFree) {
		// Free: release once at the airflow velocity and the mount attitude, then let it fly.
		setBodyPose(mountPos, mountQuat);
		setBodyLinearVelocity(airVel);
		setBodyAngularVelocity(0, 0, 0);
		releaseFree = false;
	}
}

// The processor applies propulsion first, then the summed surface forces, each as an impulse (force * stepTime).
function hookForceCapture() {
	const apply = window.AmmoAPI.applyForceAndTorqueToBody;
	window.AmmoAPI.applyForceAndTorqueToBody = function (force, torque, targetBody) {
		if (targetBody === body) {
			const dt = window.AmmoAPI.getStepTime();
			if (captured.calls === 0) {
				captured.thrust.copy(force).divideScalar(dt);
				captured.thrustTorque.copy(torque);
			} else if (captured.calls === 1) {
				captured.aero.copy(force).divideScalar(dt);
				captured.aeroTorque.copy(torque);
			}
			captured.calls++;
		}
		return apply.call(this, force, torque, targetBody);
	};
}

function applyGravity() {
	if (!physicsWorld || !AmmoLib) return;
	const g = new AmmoLib.btVector3(0, settings.gravity ? -9.81 : 0, 0);
	physicsWorld.setGravity(g);
	if (body) body.setGravity(g);
	AmmoLib.destroy(g);
}

// ---------------------------------------------------------------------------------------------- force readout

const tmp = new Vector3();
const tmp2 = new Vector3();
const tmpQuat = new Quaternion();
const corner = new Vector3();
const lineEvt = { from: new Vector3(), to: new Vector3(), color: 'WHITE' };
const crossEvt = { pos: new Vector3(), size: 0.15, color: 'RED' };

function airDensity() {
	const elevation = piece.getStatus(ENUMS.ControllableStatus.STATUS_ELEVATION) || mountPos.y;
	return MATH.valueFromCurve(elevation, MATH.curves['densityByAlt']);
}

/** Per-surface forces as the processor computed them in the last step, in world space (N). */
function readSurfaceForces() {
	const rho = airDensity();
	const rows = [];
	for (const id in piece.surfaces) {
		const s = piece.surfaces[id];
		if (!piece.getDynamicPoint(id)) continue;
		const pos = s.trxLocalObj.position.clone().applyQuaternion(drawFrame.quaternion).add(drawFrame.position);
		const liftX = s.getStatus(ENUMS.SurfaceStatus.LIFT_X) || 0;
		const liftY = s.getStatus(ENUMS.SurfaceStatus.LIFT_Y) || 0;
		const lift = new Vector3(0, liftY, 0).applyQuaternion(drawFrame.quaternion);
		const side = new Vector3(liftX, 0, 0).applyQuaternion(drawFrame.quaternion);
		const speedSq = s.velocity.lengthSq();
		const induced = s.getStatus(ENUMS.SurfaceStatus.DRAG_N) || 0;
		const base = s.scale.x > 0 ? s.scale.x * s.scale.y * speedSq * rho * 0.1 : 0;
		const drag = s.velocity.clone().normalize().multiplyScalar(-(induced + base));
		rows.push({
			id, s, pos, lift, side, drag, liftX, liftY, induced, base,
			speed: Math.sqrt(speedSq),
			aoaX: (s.getStatus(ENUMS.SurfaceStatus.AOA_X) || 0) * 180 / Math.PI,
			aoaY: (s.getStatus(ENUMS.SurfaceStatus.AOA_Y) || 0) * 180 / Math.PI,
		});
	}
	return rows;
}

// ---------------------------------------------------------------------------------------------- debug drawing

function drawLine(from, to, color) {
	lineEvt.from.copy(from);
	lineEvt.to.copy(to);
	lineEvt.color = color;
	evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt);
}

function drawVector(from, vec, metresPerN, color) {
	if (!isFinite(vec.x + vec.y + vec.z) || vec.lengthSq() === 0) return;
	tmp.copy(vec).multiplyScalar(metresPerN).add(from);
	drawLine(from, tmp, color);
	crossEvt.pos.copy(tmp);
	crossEvt.size = 0.08;
	crossEvt.color = color;
	evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, crossEvt);
}

const PLATE_EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const plateCorners = Array.from({ length: 8 }, () => new Vector3());

function drawPlate(row) {
	const { s } = row;
	tmpQuat.copy(drawFrame.quaternion).multiply(s.quat);
	for (let i = 0; i < 8; i++) {
		corner.set((i & 1 ? 0.5 : -0.5) * s.scale.x, (i & 2 ? 0.5 : -0.5) * s.scale.y, (i & 4 ? 0.5 : -0.5) * s.scale.z);
		plateCorners[i].copy(corner).applyQuaternion(tmpQuat).add(row.pos);
	}
	const color = editor && editor.highlighted().includes(row.id) ? 'ORANGE' : 'GREY';
	for (const [a, b] of PLATE_EDGES) drawLine(plateCorners[a], plateCorners[b], color);
}

// Flow streaks: short dashes around the vehicle, carried along the air's motion relative to the body (-Z on the
// mount; against the flight path in Free) at a scaled-down speed so they stay readable.
const streaks = Array.from({ length: 90 }, () => new Vector3(Math.random(), Math.random(), Math.random()));
const TUNNEL = { w: 36, h: 18, l: 90 };
const flowDir = new Vector3(0, 0, -1); // direction the air moves relative to the body, world space
const flowQuat = new Quaternion();
const AXIS_Z = new Vector3(0, 0, 1);
let airSpeed = 0;

function updateFlow() {
	const v = getBodyVelocity(body);
	airSpeed = v.length();
	if (airSpeed > 0.01) flowDir.copy(v).multiplyScalar(-1 / airSpeed);
	else flowDir.set(0, 0, -1);
	flowQuat.setFromUnitVectors(AXIS_Z, flowDir);
}

function drawStreaks(dt) {
	const visualSpeed = Math.min(airSpeed, 400) * 0.25;
	const dash = 1 + airSpeed * 0.01;
	for (const p of streaks) {
		p.z = (p.z + (visualSpeed * dt) / TUNNEL.l) % 1;
		tmp.set((p.x - 0.5) * TUNNEL.w, (p.y - 0.5) * TUNNEL.h, (p.z - 0.5) * TUNNEL.l).applyQuaternion(flowQuat).add(drawFrame.position);
		tmp2.copy(flowDir).multiplyScalar(dash).add(tmp);
		drawLine(tmp, tmp2, 'AQUA');
	}
}

function drawDebug(rows, dt) {
	const d = settings.debug;
	const metresPerN = Math.pow(10, settings.vectorScale) / 1000;

	for (const row of rows) {
		crossEvt.pos.copy(row.pos);
		crossEvt.size = 0.15;
		crossEvt.color = 'RED';
		evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, crossEvt);
		if (d.plates || (editor && editor.highlighted().includes(row.id))) drawPlate(row);
		if (d.lift) drawVector(row.pos, row.lift, metresPerN, 'YELLOW');
		if (d.side) drawVector(row.pos, row.side, metresPerN, 'GREEN');
		if (d.drag) drawVector(row.pos, row.drag, metresPerN, 'RED');
		if (d.flow && row.speed > 0) {
			// Air relative to the surface, drawn arriving at the surface point.
			tmp2.copy(row.s.velocity).normalize().multiplyScalar(Math.min(6, 1 + row.speed * 0.02));
			tmp.copy(row.pos).add(tmp2);
			drawLine(tmp, row.pos, 'CYAN');
		}
		if (d.normal) {
			tmp2.copy(row.s.normal).applyQuaternion(drawFrame.quaternion).multiplyScalar(2);
			drawLine(row.pos, tmp.copy(row.pos).add(tmp2), 'BLUE');
		}
	}

	if (d.thrust) {
		for (const id in piece.propulsion) {
			const point = piece.getDynamicPoint(id);
			const ctrl = piece.getControlByName(id);
			if (!point || !ctrl) continue;
			// Thrust of the engine state (dry power / afterburner stage, see EngineEnvelope).
			const thrust = piece.propulsion[id].state ? piece.propulsion[id].state.thrust : 0;
			tmp2.set(0, 0, -thrust).applyQuaternion(point.getObj3d().quaternion);
			drawVector(point.getObj3d().position, tmp2, metresPerN, 'ORANGE');
		}
	}
	if (d.total) drawVector(drawFrame.position, captured.aero, metresPerN, 'WHITE');
	if (d.torque) drawVector(drawFrame.position, captured.aeroTorque, metresPerN * 0.1, 'MAGENTA');
	if (d.points) debugDrawControllable(piece);
	if (d.streaks) drawStreaks(dt);
}

// ---------------------------------------------------------------------------------------------- readouts

const fmtN = (n) => {
	if (!isFinite(n)) return 'NaN';
	const a = Math.abs(n);
	if (a >= 1e6) return (n / 1e6).toFixed(2) + ' MN';
	if (a >= 1e3) return (n / 1e3).toFixed(1) + ' kN';
	return n.toFixed(0) + ' N';
};
const fmt1 = (n) => (isFinite(n) ? n.toFixed(1) : 'NaN');

let lastReadout = 0;

// ---------------------------------------------------------------------------------------------- HUD

// Net (integrated) force and torque: everything the flight model applied to the body in the last step, aero plus
// engines, in body axes. Positive: forward / up / right, and nose up / nose right / right wing down.
const HUD_FORCE = [
	{ key: 'forward', label: 'Forward', short: 'Fwd' },
	{ key: 'up', label: 'Up', short: 'Up' },
	{ key: 'right', label: 'Right', short: 'Rgt' },
];
const HUD_TORQUE = [
	{ key: 'pitch', label: 'Pitch', short: 'Pit' },
	{ key: 'yaw', label: 'Yaw', short: 'Yaw' },
	{ key: 'roll', label: 'Roll', short: 'Rol' },
];
const hudRows = {};
const hudScale = { force: 0, torque: 0 };
const netForce = new Vector3();
const netTorque = new Vector3();
let lastHud = 0;

function buildHud() {
	const make = (box, defs, group) => {
		for (const d of defs) {
			const row = document.createElement('div');
			row.className = 'hud-row';
			row.innerHTML = `<span class="hud-label">${d.label}</span><span class="hud-short">${d.short}</span>` +
				'<div class="hud-bar"><div class="hud-fill"></div></div>' +
				'<span class="hud-value"></span><span class="hud-gap"></span><span class="hud-split"></span>';
			box.appendChild(row);
			hudRows[group + d.key] = {
				row, label: d.label,
				fill: row.querySelector('.hud-fill'), value: row.querySelector('.hud-value'), split: row.querySelector('.hud-split'),
			};
		}
	};
	make(document.getElementById('hud-force'), HUD_FORCE, 'f');
	make(document.getElementById('hud-torque'), HUD_TORQUE, 't');

	// Each panel collapses to its three bars; the state is remembered with the other tunnel settings.
	const hud = document.getElementById('hud');
	const showCollapsed = () => {
		hud.querySelectorAll('.hud-group').forEach((g) => {
			const collapsed = !!settings.hudCollapsed[g.dataset.group];
			g.classList.toggle('collapsed', collapsed);
			g.querySelector('.hud-title').setAttribute('aria-expanded', String(!collapsed));
		});
		hud.classList.toggle('compact', settings.hudCollapsed.force && settings.hudCollapsed.torque);
	};
	hud.querySelectorAll('.hud-group').forEach((g) => {
		g.querySelector('.hud-title').addEventListener('click', () => {
			settings.hudCollapsed[g.dataset.group] = !settings.hudCollapsed[g.dataset.group];
			showCollapsed();
			saveSettings();
		});
	});
	showCollapsed();
}

// Auto range: jumps up to the largest value at once, eases back down over a few seconds.
function hudRange(group, values, dt, floor) {
	const peak = Math.max(floor, ...values.map((v) => (isFinite(v) ? Math.abs(v) : 0))) * 1.15;
	hudScale[group] = peak > hudScale[group] ? peak : hudScale[group] + (peak - hudScale[group]) * Math.min(1, dt * 0.6);
	return hudScale[group];
}

function setHudRow(id, value, scale, split, unit) {
	const row = hudRows[id];
	const frac = isFinite(value) ? Math.min(1, Math.abs(value) / scale) : 0;
	row.fill.style.width = (frac * 50) + '%';
	row.fill.style.left = value >= 0 ? '50%' : (50 - frac * 50) + '%';
	row.fill.classList.toggle('neg', value < 0);
	row.value.textContent = unit(value);
	row.split.textContent = split;
	row.row.title = `${row.label}: ${unit(value)} (${split})`;
}

const fmtNm = (v) => fmtN(v).replace(/N$/, 'N·m');

function updateHud(now) {
	const hud = document.getElementById('hud');
	hud.classList.toggle('hidden', !settings.debug.hud);
	if (!settings.debug.hud || now - lastHud < 100) return;
	const dt = lastHud ? (now - lastHud) / 1000 : 0.1;
	lastHud = now;

	const q = bodyObj.quaternion;
	const axes = {
		forward: new Vector3(0, 0, 1).applyQuaternion(q),
		up: new Vector3(0, 1, 0).applyQuaternion(q),
		right: new Vector3(-1, 0, 0).applyQuaternion(q),
	};
	const torqueAxes = { pitch: axes.right, yaw: axes.up.clone().negate(), roll: axes.forward };

	netForce.copy(captured.aero).add(captured.thrust);
	netTorque.copy(captured.aeroTorque).add(captured.thrustTorque);

	const mass = piece.getMass() || 0;
	const weight = mass * 9.81;

	const fVals = HUD_FORCE.map((d) => netForce.dot(axes[d.key]));
	const fScale = hudRange('force', fVals, dt, weight * 0.1 || 1000);
	HUD_FORCE.forEach((d, i) => {
		const ax = axes[d.key];
		const g = weight ? ` · ${(fVals[i] / weight).toFixed(2)} g` : '';
		setHudRow('f' + d.key, fVals[i], fScale, `aero ${fmtN(captured.aero.dot(ax))} · thrust ${fmtN(captured.thrust.dot(ax))}${g}`, fmtN);
	});

	const tVals = HUD_TORQUE.map((d) => netTorque.dot(torqueAxes[d.key]));
	const tScale = hudRange('torque', tVals, dt, 1000);
	HUD_TORQUE.forEach((d, i) => {
		const ax = torqueAxes[d.key];
		setHudRow('t' + d.key, tVals[i], tScale, `aero ${fmtNm(captured.aeroTorque.dot(ax))} · engines ${fmtNm(captured.thrustTorque.dot(ax))}`, fmtNm);
	});

	document.getElementById('hud-force-scale').textContent = `±${fmtN(fScale)}`;
	document.getElementById('hud-torque-scale').textContent = `±${fmtNm(tScale)}`;
	const total = netForce.length();
	document.getElementById('hud-foot').textContent =
		`|F| ${fmtN(total)}${weight ? ` (${(total / weight).toFixed(2)} g)` : ''} · |τ| ${fmtNm(netTorque.length())}. Positive: forward, up, right; nose up, nose right, right wing down.`;
}

function updateReadouts(rows, now) {
	if (now - lastReadout < 200) return;
	lastReadout = now;

	// Body axes for a vehicle facing +Z: up +Y, right -X, forward +Z. Lift along body up, drag along the airflow,
	// side force along body right. Torque components are signed nose up / nose right / right wing down.
	const up = new Vector3(0, 1, 0).applyQuaternion(bodyObj.quaternion);
	const right = new Vector3(-1, 0, 0).applyQuaternion(bodyObj.quaternion);
	const forward = new Vector3(0, 0, 1).applyQuaternion(bodyObj.quaternion);
	const a = captured.aero;
	const mass = piece.getMass() || 0;
	const weight = mass * 9.81;
	const lift = a.dot(up);
	const totals = [
		['Mount AoA / sideslip', `${settings.aoa}° / ${settings.slip}°`],
		['Airspeed', `${airSpeed.toFixed(1)} m/s`],
		['Lift (body up)', fmtN(lift)],
		['Aero force along airflow', fmtN(a.dot(flowDir)),
			'Total aero force projected on the airflow direction (wind-axis drag). The flight model\'s lift points along ' +
			'the body up axis, not square to the airflow, so at an angle of attack part of it lands here too. ' +
			'The surface drag alone is the Drag column below, and the HUD Forward bar in body axes.'],
		['Side (body right)', fmtN(a.dot(right))],
		['Lift / weight', weight ? (lift / weight).toFixed(2) : '–'],
		['Thrust', fmtN(captured.thrust.length())],
		['Torque pitch / yaw / roll', [right, up.clone().negate(), forward]
			.map((ax) => fmtN(captured.aeroTorque.dot(ax)).replace(' N', ' N·m').replace('kN', 'kN·m').replace('MN', 'MN·m')).join(' / ')],
		['Mass', mass ? `${mass.toLocaleString()} kg` : '–'],
	];
	document.getElementById('totals').innerHTML = totals
		.map(([k, v, tip]) => `<tr${tip ? ` title="${tip}"` : ''}><td class="muted">${k}${tip ? ' <span class="hint">ⓘ</span>' : ''}</td><td>${v}</td></tr>`).join('');

	const head = '<tr><th>Surface</th><th title="Flight model AoA (AOA_X)">AoA°</th><th title="Flight model sideslip (AOA_Y)">Slip°</th><th>Lift</th><th>Side</th><th>Drag</th><th>m/s</th></tr>';
	document.getElementById('surface-table').innerHTML = head + rows.map((r) =>
		`<tr class="${Math.abs(r.aoaX) > 11.5 ? 'stall' : ''}" title="Induced ${fmtN(r.induced)}, base ${fmtN(r.base)}">` +
		`<td>${r.id}</td><td>${fmt1(r.aoaX)}</td><td>${fmt1(r.aoaY)}</td><td>${fmtN(r.liftY)}</td>` +
		`<td>${fmtN(r.liftX)}</td><td>${fmtN(r.induced + r.base)}</td><td>${fmt1(r.speed)}</td></tr>`).join('');

	const rho = airDensity();
	document.getElementById('density-info').textContent =
		`Air density ${rho.toFixed(3)} kg/m³ · dynamic pressure ${fmtN(0.5 * rho * settings.speed * settings.speed).replace('N', 'Pa')}`;
}

// ---------------------------------------------------------------------------------------------- sidebar

function buildSlider(el) {
	const key = el.dataset.key;
	const fmt = el.dataset.format === 'scale'
		? (v) => `${Math.pow(10, v).toPrecision(2)} m/kN`
		: (v) => `${v} ${el.dataset.unit}`.trim();
	el.innerHTML = `<div class="head"><span>${el.dataset.label}</span>` +
		(el.dataset.format === 'scale' ? '<span class="value muted"></span>' : '<input type="number">') +
		`</div><input type="range" min="${el.dataset.min}" max="${el.dataset.max}" step="${el.dataset.step}">`;
	const range = el.querySelector('input[type=range]');
	const num = el.querySelector('input[type=number]');
	const label = el.querySelector('.value');
	const show = (v) => {
		range.value = v;
		if (num) num.value = v;
		if (label) label.textContent = fmt(v);
	};
	const set = (v) => {
		v = Math.min(+el.dataset.max, Math.max(+el.dataset.min, +v));
		if (!isFinite(v)) return;
		settings[key] = v;
		show(v);
		onSettingsChanged(key);
	};
	range.addEventListener('input', () => set(range.value));
	if (num) num.addEventListener('change', () => set(num.value));
	show(settings[key]);
}

function onSettingsChanged(key) {
	updateMount();
	if (key === 'speed') updateSpeedInfo();
	saveSettings();
}

function updateSpeedInfo() {
	const v = settings.speed;
	document.getElementById('speed-info').textContent = `${(v * 3.6).toFixed(0)} km/h · ${(v * 1.94384).toFixed(0)} kn · Mach ${(v / 340).toFixed(2)}`;
}

function buildSidebar() {
	document.querySelectorAll('#sidebar .slider').forEach(buildSlider);
	updateSpeedInfo();

	const mountButtons = document.querySelectorAll('#mount button');
	const showMount = () => mountButtons.forEach((b) => b.classList.toggle('active', b.dataset.mount === settings.mount));
	mountButtons.forEach((b) => b.addEventListener('click', () => {
		settings.mount = b.dataset.mount;
		releaseFree = true;
		showMount();
		saveSettings();
	}));
	showMount();

	const gravity = document.getElementById('gravity');
	gravity.checked = settings.gravity;
	gravity.addEventListener('change', () => {
		settings.gravity = gravity.checked;
		applyGravity();
		saveSettings();
	});

	document.getElementById('reset-mount').addEventListener('click', () => { releaseFree = true; });

	const toggles = document.getElementById('debug-toggles');
	for (const d of DEBUG_VIEWS) {
		const label = document.createElement('label');
		label.className = 'check';
		label.innerHTML = `<input type="checkbox"> <span class="swatch" style="background:${d.css || 'transparent'}"></span> ${d.label}`;
		const box = label.querySelector('input');
		box.checked = !!settings.debug[d.key];
		box.addEventListener('change', () => {
			settings.debug[d.key] = box.checked;
			saveSettings();
		});
		toggles.appendChild(label);
	}

	document.getElementById('legend').innerHTML =
		'Air flows along -Z (nose to tail). Vectors: ' +
		DEBUG_VIEWS.filter((d) => d.css && d.key !== 'plates' && d.key !== 'streaks')
			.map((d) => `<span style="color:${d.css}">■</span> ${d.label.split(' (')[0]}`).join(' · ');
}

async function followList(change) {
	if (change.any((id) => id.startsWith('controllable_'))) await listVehicles();
}

async function listVehicles() {
	const select = document.getElementById('vehicle');
	let ids = [];
	try {
		ids = await listDocIds((id) => id.startsWith('controllable_'));
	} catch (e) {
		ids = [DEFAULT_VEHICLE];
	}
	if (!ids.includes(settings.vehicle)) ids.unshift(settings.vehicle);
	select.innerHTML = ids.map((id) => `<option value="${id}">${id.replace('controllable_', '')}</option>`).join('');
	select.value = settings.vehicle;
}

async function buildVehicleList() {
	const select = document.getElementById('vehicle');
	await listVehicles();
	// Pieces own physics bodies and step callbacks that are not torn down, so a new vehicle starts a fresh page.
	select.addEventListener('change', () => {
		if (editor && editor.hasUnsavedChanges() && !confirm('Discard the unsaved surface changes?')) {
			select.value = settings.vehicle;
			return;
		}
		if (editor) editor.dirty.clear();
		settings.vehicle = select.value;
		saveSettings();
		location.hash = encodeURIComponent(select.value);
		location.reload();
	});
}

const kept = keptView() || {}; // what keepView() gave before the page started again
const inputSliders = [];

/** What the page shows, over a new start; places are seen from the vehicle. */
function keepView() {
	return {
		camera: store.camera.position.clone().sub(controls.target).toArray(),
		target: controls.target.clone().sub(piece.getObj3d().position).toArray(),
		inputs: Object.fromEntries(inputSliders.map((s) => [s.id, s.get()])),
		surface: editor && editor.selected,
		sidebar: placeOf(document.getElementById('sidebar')),
	};
}

function buildInputs() {
	const box = document.getElementById('inputs');
	const ids = Object.keys(piece.inputs);
	if (!ids.length) {
		box.innerHTML = '<div class="muted small">This vehicle has no inputs.</div>';
		return;
	}
	const sliders = inputSliders;
	for (const id of ids) {
		const st = piece.inputs[id].state;
		const el = document.createElement('div');
		el.className = 'slider';
		const step = (st.max - st.min) / 200;
		el.innerHTML = `<div class="head"><span>${id.replace(/^INPUT_/, '')}</span><span class="value muted"></span></div>` +
			`<input type="range" min="${st.min}" max="${st.max}" step="${step}" value="${st.value}">`;
		const range = el.querySelector('input');
		const value = el.querySelector('.value');
		const set = (v) => {
			range.value = v;
			value.textContent = (+v).toFixed(2);
			piece.setInputTargetState(id, +v);
		};
		range.addEventListener('input', () => set(range.value));
		value.textContent = (+st.value).toFixed(2);
		sliders.push({ id, set, get: () => +range.value, center: st.min < 0 ? 0 : st.value });
		box.appendChild(el);
		if (id === 'INPUT_POWER') addThrottleStages(box, set);
	}
	document.getElementById('reset-inputs').addEventListener('click', () => sliders.forEach((s) => s.set(s.center)));
}

// ---------------------------------------------------------------------------------------------- lights and screens

let lights = null;
let lightPreview = null;

/** A panel beside the vehicle showing the drawn texture as it is (atlas layout, top up). */
function setLightPreview(lt, on) {
	if (on && !lightPreview) {
		const material = new MeshBasicNodeMaterial({ side: DoubleSide });
		material.colorNode = textureNode(lt.lightTexture.texture, vec2(uv().x, uv().y.oneMinus())).rgb;
		lightPreview = new Mesh(new PlaneGeometry(3, 3), material);
		addToScene(lightPreview);
	}
	if (lightPreview) lightPreview.visible = on;
}

let lightValuesAt = 0;
/** The flight values the screens show, a few times a second. */
function updateLightValues(now) {
	const el = document.getElementById('light-values');
	if (!el || now - lightValuesAt < 250) return;
	lightValuesAt = now;
	const v = lights.values, d = (r) => (r * 180 / Math.PI).toFixed(1);
	el.textContent = `Screens: pitch ${d(v.pitch)}° · roll ${d(v.roll)}° · heading ${d(v.heading)}° · aoa ${d(v.aoa)}° · ` +
		`${v.altitude.toFixed(0)} m · ${v.speed.toFixed(0)} m/s · climb ${v.climb.toFixed(1)} m/s`;
	const drivers = lights.config.drivers || [];
	if (drivers.length) el.textContent += ' · Lamps: ' + drivers.map((dr) => `${dr.lamp} ${lights.lightTexture.getLamp(dr.lamp).toFixed(2)}`).join(' · ');
}

function updateLightPreview() {
	if (!lightPreview || !lightPreview.visible) return;
	// Pinned to the view: lower right, 10 m in front of the camera, facing it.
	const cam = store.camera;
	lightPreview.quaternion.copy(cam.quaternion);
	lightPreview.position.set(4.3, -1.6, -10).applyQuaternion(cam.quaternion).add(cam.position);
}

/** The piece's lights texture (lamps and cockpit screens drawn on the GPU), with its controls in the sidebar. */
function startLights(loaded) {
	const box = document.getElementById('lights');
	if (!loaded.lights) {
		box.innerHTML = '<div class="muted small">This vehicle has no lights texture.</div>';
		return;
	}
	loaded.lights.whenReady((lt) => {
		lights = lt;
		buildLights(lt);
	});
}

function lightSlider(box, label, value, max, onSet) {
	const el = document.createElement('div');
	el.className = 'slider';
	el.innerHTML = `<div class="head"><span>${label}</span><span class="value muted"></span></div>` +
		`<input type="range" min="0" max="${max}" step="0.01" value="${value}">`;
	const range = el.querySelector('input');
	const shown = el.querySelector('.value');
	const set = (v) => { shown.textContent = (+v).toFixed(2); onSet(+v); };
	range.addEventListener('input', () => { set(range.value); saveSettings(); });
	set(value);
	box.appendChild(el);
}

function buildLights(lt) {
	const box = document.getElementById('lights');
	box.innerHTML = '';
	const cfg = lt.config;
	const head = document.createElement('div');
	head.className = 'muted small';
	head.textContent = `${cfg.label || cfg.id} · ${cfg.lamps.length} lamps · ${(cfg.displays || []).length} screens`;
	box.appendChild(head);
	const values = document.createElement('div');
	values.className = 'muted small';
	values.id = 'light-values';
	box.appendChild(values);

	lt.systems.forEach((system, index) => {
		if (!system) return;
		const saved = settings.lights.systems[system.id];
		lightSlider(box, `${system.label} (${system.curve}, ${system.cycleTime} s)`, saved ?? 1, 1, (v) => {
			settings.lights.systems[system.id] = v;
			lt.setSystemMaster(index, v);
		});
	});
	for (const d of cfg.displays || []) {
		const saved = settings.lights.displays[d.id];
		lightSlider(box, `Screen: ${d.label || d.id}`, saved ?? d.intensity ?? 0.7, 2, (v) => {
			settings.lights.displays[d.id] = v;
			lt.lightTexture.setDisplayIntensity(d.id, v);
		});
	}

	const test = document.createElement('label');
	test.className = 'check';
	test.innerHTML = '<input type="checkbox"> Lamp test (every lamp on)';
	const box2 = test.querySelector('input');
	const applyTest = () => {
		lt.clearLampOverrides();
		if (settings.lights.lampTest) for (const lamp of cfg.lamps) lt.setLampOverride(lamp.id, 1);
	};
	box2.checked = !!settings.lights.lampTest;
	box2.addEventListener('change', () => { settings.lights.lampTest = box2.checked; applyTest(); saveSettings(); });
	applyTest();
	box.appendChild(test);

	const preview = document.createElement('label');
	preview.className = 'check';
	preview.innerHTML = '<input type="checkbox"> Texture preview beside the vehicle';
	const box3 = preview.querySelector('input');
	box3.checked = !!settings.lights.preview;
	box3.addEventListener('change', () => { settings.lights.preview = box3.checked; setLightPreview(lt, box3.checked); saveSettings(); });
	setLightPreview(lt, box3.checked);
	box.appendChild(preview);
}

// ---------------------------------------------------------------------------------------------- engines

function firstEnvelope() {
	for (const id in piece.propulsion) if (piece.propulsion[id].envelope) return piece.propulsion[id].envelope;
	return null;
}

/** Stage buttons under the throttle (Idle, MIL, afterburner stages), when the engines have an envelope. */
function addThrottleStages(box, set) {
	const row = document.createElement('div');
	row.className = 'segmented';
	row.id = 'throttle-stages';
	box.appendChild(row);
	const info = document.createElement('div');
	info.className = 'muted small';
	info.id = 'engine-info';
	box.appendChild(info);
	const build = (tries) => {
		const envelope = firstEnvelope();
		if (!envelope) {
			if (tries < 50) setTimeout(() => build(tries + 1), 100);
			else row.remove();
			return;
		}
		const stages = [['Idle', 0], ['MIL', 'military'], ...envelope.afterburner.map((st, i) => [String(i + 1), i + 1])];
		for (const [label, stage] of stages) {
			const b = document.createElement('button');
			b.textContent = label;
			b.title = stage === 0 ? 'Idle' : stage === 'military' ? 'Military power' : (envelope.afterburner[stage - 1].label || 'Afterburner ' + stage);
			b.dataset.stage = String(stage);
			b.addEventListener('click', () => set(throttleForStage(envelope, stage)));
			row.appendChild(b);
		}
	};
	build(0);
}

let engineInfoAt = 0;
const commanded = {};
/** Commanded and actual engine states, a few times a second. */
function updateEngineInfo(now) {
	const el = document.getElementById('engine-info');
	if (!el || now - engineInfoAt < 250) return;
	engineInfoAt = now;
	const envelope = firstEnvelope();
	if (!envelope) return;
	engineState(envelope, piece.getInputState('INPUT_POWER'), commanded);
	const target = commanded.stage === 0 ? (commanded.dry >= 0.999 ? 'military' : (commanded.throttle < 0.001 ? '0' : null)) : String(commanded.stage);
	document.querySelectorAll('#throttle-stages button').forEach((b) => b.classList.toggle('active', b.dataset.stage === target));
	const parts = [];
	for (const id in piece.propulsion) {
		const st = piece.propulsion[id].state;
		parts.push(`${id.replace('ENGINE_', '')} ${st.label} ${(st.thrust / 1000).toFixed(1)} kN`);
	}
	el.textContent = `Commanded ${commanded.label} · ${parts.join(' · ')}`;
}

function setLoadState(text) {
	document.getElementById('load-state').textContent = text;
}

// ---------------------------------------------------------------------------------------------- scene and loop

let controls = null;
let store = null;

function initScene() {
	store = initThreeScene(document.getElementById('viewport'), 1, true);
	const { scene, camera, renderer } = store;
	scene.background = new Color(0x1b2433);

	const hemi = new HemisphereLight(0xdde6ff, 0x30343c, 2.2);
	const sun = new DirectionalLight(0xffffff, 2.5);
	sun.position.set(-40, 80, 30);
	sun.target.position.copy(mountPos);
	addToScene(hemi);
	addToScene(sun);
	addToScene(sun.target);

	const grid = new GridHelper(200, 40, 0x5b6b85, 0x2c3647);
	grid.position.set(0, mountPos.y - 8, 0);
	addToScene(grid);

	new DebugLines();

	camera.position.set(28, mountPos.y + 10, 26); // front left quarter
	controls = new OrbitControls(camera, renderer.domElement);
	controls.target.copy(mountPos);
	controls.enableDamping = true;
	controls.update();

	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});

	return grid;
}

function startLoop(grid) {
	const timer = new Timer();
	const frame = getFrame();
	const lastTarget = new Vector3().copy(mountPos);

	function tick() {
		requestAnimationFrame(tick);
		timer.update();
		frame.tpf = MATH.clamp(timer.getDelta(), 0, 0.5);
		frame.elapsedTime = timer.getElapsed();
		frame.frame++;
		frame.avgTpf = getSetup().avgTpf || frame.tpf;
		frame.gameTime = frame.systemTime;
		frame.systemTime += frame.tpf;

		window.AmmoAPI.updatePhysicsSimulation(frame.tpf);

		if (piece && body) {
			bodyTransformToObj3d(body, bodyObj);
			drawFrame.position.copy(piece.getObj3d().position);
			drawFrame.quaternion.copy(piece.getObj3d().quaternion);
			// Fixed / Gimbal hold the vehicle still with its body moving through the air: draw particles in the
			// vehicle's frame, so exhaust trails behind as in flight. Free flies for real: world frame.
			if (settings.mount === 'free') setParticleFrameVelocity(0, 0, 0);
			else {
				const v = getBodyVelocity(body);
				setParticleFrameVelocity(-v.x, -v.y, -v.z);
			}
			updateFlow();
			// Follow the vehicle (altitude changes, Free flight) without fighting the orbit. Follows the vehicle's visual,
			// as the game camera does: the visual is aligned to the body in a postrender callback, so in this frame it
			// is where the render shows it. Following the body (bodyObj, read right after this frame's physics steps)
			// put the camera a varying number of physics steps ahead of the rendered vehicle: jitter.
			const followed = piece.getObj3d().position;
			tmp.copy(followed).sub(lastTarget);
			controls.target.add(tmp);
			store.camera.position.add(tmp);
			lastTarget.copy(followed);
			grid.position.set(Math.round(drawFrame.position.x / 5) * 5, mountPos.y - 8, Math.round(drawFrame.position.z / 5) * 5);

			const rows = readSurfaceForces();
			drawDebug(rows, frame.tpf);
			updateReadouts(rows, performance.now());
			updateHud(performance.now());
		}
		controls.update();
		if (lights) {
			updateLightPreview();
			updateLightValues(performance.now());
		}
		if (piece && body) updateEngineInfo(performance.now());

		updateCamera();
		requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		updateSceneMatrixWorld();
	}
	tick();
}

function loadVehicle() {
	setLoadState(`Loading ${settings.vehicle}…`);
	piece = poolFetch('ControllablePiece');
	piece.initControllable(settings.vehicle, (loaded) => {
		loaded.addToScene();
		body = loaded.getAmmoBody();
		applyGravity();
		releaseFree = true;
		buildInputs();
		for (const s of inputSliders) if (kept.inputs && s.id in kept.inputs) s.set(kept.inputs[s.id]);
		if (kept.camera) {
			controls.target.fromArray(kept.target).add(mountPos);
			store.camera.position.fromArray(kept.camera).add(controls.target);
		}
		buildHud();
		startLights(loaded);
		// Mirrored surfaces are added once their points have loaded (ControllablePiece.resolveMirroredSurfaces).
		const ready = setInterval(() => {
			if (!loaded.mirrorsResolved) return;
			clearInterval(ready);
			const surfaces = Object.keys(loaded.surfaces).length;
			const engines = Object.keys(loaded.propulsion).length;
			document.getElementById('vehicle-info').textContent =
				`${loaded.getLabel()} · ${surfaces} surfaces · ${engines} engines · ${(loaded.getMass() || 0).toLocaleString()} kg`;
			setLoadState(surfaces ? 'Running' : 'Running (no aerodynamic surfaces on this piece)');
			editor = new SurfaceEditor(document.getElementById('surface-editor'), loaded, settings.vehicle);
			editor.selected = kept.surface || null;
			editor.load().catch((e) => {
				document.getElementById('surface-editor').innerHTML = `<div class="se-status small" data-kind="error">Surface editor: ${e.message}</div>`;
			}).then(() => { if (kept.sidebar) setPlace(document.getElementById('sidebar'), kept.sidebar); });
			// A vehicle is put together once: what it is made of shows after a new start, which keeps the view.
			followGame({ update: followList, unsaved: () => editor.hasUnsavedChanges(), view: keepView });
		}, 100);
	}, [mountPos.x, mountPos.y, mountPos.z], [0, 0, 0]);
}

window.addEventListener('beforeunload', (e) => {
	if (editor && editor.hasUnsavedChanges()) {
		e.preventDefault();
		e.returnValue = '';
	}
});

// ---------------------------------------------------------------------------------------------- boot

loadSettings();
updateMount();
buildSidebar();
buildVehicleList();

startEngine({
	setState: setLoadState,
	onPhysics(world, lib) {
		physicsWorld = world;
		AmmoLib = lib;
		btTransform = new lib.btTransform();
		btVec = new lib.btVector3(0, 0, 0);
		btQuat = new lib.btQuaternion(0, 0, 0, 1);
		applyGravity();
		hookForceCapture();
		window.AmmoAPI.registerPhysicsStepCallback(tunnelStep);
	},
	onReady() {
		const grid = initScene();
		startLoop(grid);
		loadVehicle();
	},
});
