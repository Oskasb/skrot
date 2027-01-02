// Environment: the light, sky and clouds of the game's environments, edited in the game world.
//
// Light: sun position, colours and fog of one environment (world:Environment and its EnvironmentConfigs). Clouds: the
// world:Clouds document the environment has; several can share one. Sky: how the sky is drawn from the colours, for all
// (world:Sky). Edits show at once and are written with Save. The world starts as in the terrain tool.

import { Timer, Vector3 } from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { mergeInto } from '../../client/js/application/utils/ObjectUtils.js';
import { startEngine } from '../../client/js/startup/Engine.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { skyConfig } from '../../client/js/3d/three/ThreeEnvironment.js';
import { DEFAULT_DOC } from '../../client/js/3d/three/environment/EnvironmentClouds.js';
import { ThreeShadows } from '../../client/js/3d/three/fx/ThreeShadows.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { initWorldTerrain } from '../../client/js/game/world/WorldTerrain.js';
import { activateSites } from '../../client/js/game/world/sites/SiteSystem.js';
import { notifyLowFrequencySpatial } from '../../client/js/game/player/PlayerCamera.js';
import { EnvironmentDocs } from './environmentDocs.js';
import { askConflict, keepPlace } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { makeSections, rounded } from './controls.js';
import {
	initEnvironment, initThreeScene, requestFrameRender
} from '../../client/js/3d/three/ThreeAPI.js';
import {
	getEnvironment, getSetup, updateCamera, updateSceneMatrixWorld, worldSystems
} from '../../client/js/3d/three/ThreeContext.js';

const STATE_KEY = 'skrot.environment.state';
const TABS = ['light', 'clouds', 'sky', 'view'];
const DEGREES = 180 / Math.PI;
const NEW_LAYER = { kind: 'cumulus', elevation: 3000, spread: 400, coverage: 0.3, spacing: 2500, clustering: 0.5, cluster_size: 9000, size: [400, 1200], opacity: 1 };

// [height above the sea, where to look: m ahead and up]
const VIEWPOINTS = {
	'Near the ground': { height: 120, up: 900 },
	'Under the clouds': { height: 900, up: 700 },
	'Among the clouds': { height: 1700, up: 0 },
	'Above the clouds': { height: 4500, up: -2600 },
	'Towards the sun': { height: 300, sun: true },
	'From high up': { height: 11000, up: -5000 },
};
const START = { x: 900, z: 2700 };

const el = (id) => document.getElementById(id);
const settings = { tab: 'light', environment: 'sunny_day', camera: null };
try { Object.assign(settings, JSON.parse(localStorage.getItem(STATE_KEY) || '{}')); } catch (e) { /* defaults */ }
function saveSettings() {
	try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

let store = null;
let controls = null;
let saving = false;
let refreshers = {}; // tab -> refresh() of its controls
let layersShown = null; // what the layer controls were built for
const docs = new EnvironmentDocs(changed);

const world = () => getEnvironment();
const clouds = () => worldSystems.clouds.call;
/** The environment edited, its data. */
const current = () => docs.environments().find((e) => e.entry_id === settings.environment) || docs.environments()[0];
const cloudsId = () => current().clouds || DEFAULT_DOC;
const cloudsData = () => docs.data(cloudsId());

// ---------------------------------------------------------------------------------------------- fields

const within = (object, key, more) => ({ get: () => object()[key], set: (v) => { object()[key] = v; }, ...more });

const part = (name) => () => docs.part(current(), name);
const LIGHT = [
	{ title: 'Sun', fields: [
		{ label: 'Height', min: -10, max: 90, step: 0.5, unit: '°', get: () => -current().sky.inclination * DEGREES, set: (v) => { current().sky.inclination = rounded(-v / DEGREES); } },
		{ label: 'Direction', min: -180, max: 180, step: 1, unit: '°', get: () => current().sky.azimuth * DEGREES, set: (v) => { current().sky.azimuth = rounded(v / DEGREES); } },
		within(part('sun'), 'color', { label: 'Sunlight', type: 'color' }),
	] },
	{ title: 'Shade', fields: [within(part('ambient'), 'color', { label: 'Ambient light', type: 'color' })] },
	{ title: 'Fog', fields: [
		within(part('fog'), 'color', { label: 'Fog', type: 'color' }),
		within(part('fog'), 'density', { label: 'Density', min: 0.001, max: 0.15, step: 0.001, hint: 'Thinner with height, as the air' }),
	] },
];

const skyPart = (name) => () => docs.sky[name];
const SKY = [
	{ title: 'Sky', fields: [
		within(skyPart('look'), 'tint', { label: 'Blue of the sky', type: 'color', hint: 'Added to the ambient light' }),
		within(skyPart('look'), 'space', { label: 'Darker upwards', min: 0, max: 1, step: 0.01 }),
		within(skyPart('look'), 'hazeSharpness', { label: 'Haze at the horizon', min: 2, max: 300, step: 1, hint: 'Higher is a thinner band' }),
		within(skyPart('look'), 'reflection', { label: 'Light on the world', min: 0, max: 5, step: 0.05, hint: 'The sky\'s light and reflections on everything' }),
	] },
	{ title: 'Sun in the sky', fields: [
		within(skyPart('look'), 'discSize', { label: 'Size', min: 0.2, max: 6, step: 0.1, unit: '×' }),
		within(skyPart('look'), 'discBrightness', { label: 'Brightness', min: 0, max: 50, step: 0.5 }),
		within(skyPart('look'), 'sunGlow', { label: 'Glow around it', min: 0, max: 1, step: 0.01 }),
		within(skyPart('look'), 'sunHalo', { label: 'Brighter side of the sky', min: 0, max: 1, step: 0.01 }),
	] },
	{ title: 'Fog', fields: [
		within(skyPart('fog'), 'elevationScale', { label: 'Fog by height', min: 0, max: 3, step: 0.05 }),
		within(skyPart('fog'), 'applyScale', { label: 'Strength', min: 0, max: 1, step: 0.01 }),
		within(skyPart('fog'), 'underwaterFactor', { label: 'Under water', min: 1, max: 100, step: 1, unit: '×' }),
	] },
	{ title: 'Change of environment', fields: [
		within(skyPart('transition'), 'initial', { label: 'At the start', min: 0, max: 60, step: 1, unit: 's' }),
		within(skyPart('transition'), 'default', { label: 'Later', min: 0, max: 60, step: 1, unit: 's' }),
	] },
];

const CLOUDS = [
	{ title: 'Light on the clouds', fields: [
		...[['sun', 'Sunlight', 4], ['sky', 'Ambient light', 4], ['haze', 'Fog colour', 2], ['rim', 'Glow against the sun', 6], ['shade', 'Sunlight at the base', 1]]
			.map(([key, label, max]) => within(() => cloudsData().light, key, { label, min: 0, max, step: 0.01 })),
		within(cloudsData, 'tint', { label: 'Tint', type: 'hex' }),
	] },
	{ title: 'Wind', fields: [
		within(() => cloudsData().wind, 'speed', { label: 'Speed', min: 0, max: 200, step: 1, unit: 'm/s' }),
		within(() => cloudsData().wind, 'direction', { label: 'Towards', min: 0, max: 360, step: 1, unit: '°' }),
	] },
	{ title: 'Drawing', fields: [
		within(cloudsData, 'range', { label: 'Seen up to', min: 5000, max: 40000, step: 500, unit: 'm' }),
		within(cloudsData, 'detail', { label: 'Detail', min: 0, max: 12, step: 0.5, unit: '× radius', hint: 'Clouds nearer than this are drawn puff by puff. Higher costs more.' }),
	] },
];

function layerFields(i) {
	const layer = () => cloudsData().layers[i];
	const size = (k, other) => ({ min: 50, max: 4000, step: 25, unit: 'm', get: () => layer().size[k], set: (v) => { layer().size[k] = v; layer().size[1 - k] = other(layer().size[1 - k], v); } });
	return [
		within(layer, 'kind', { label: 'Kind', type: 'choice', options: ['cumulus', 'stratus'] }),
		within(layer, 'coverage', { label: 'Coverage', min: 0, max: 1, step: 0.01 }),
		within(layer, 'spacing', { label: 'Distance between clouds', min: 600, max: 10000, step: 50, unit: 'm', hint: 'Half the distance is four times the clouds' }),
		within(layer, 'elevation', { label: 'Height', min: 200, max: 12000, step: 50, unit: 'm' }),
		within(layer, 'spread', { label: 'Spread in height', min: 0, max: 3000, step: 50, unit: 'm' }),
		{ label: 'Smallest', ...size(0, Math.max) },
		{ label: 'Largest', ...size(1, Math.min) },
		within(layer, 'clustering', { label: 'Gathered in groups', min: 0, max: 1, step: 0.01 }),
		within(layer, 'cluster_size', { label: 'Size of the groups', min: 1000, max: 40000, step: 500, unit: 'm' }),
		within(layer, 'opacity', { label: 'Opacity', min: 0, max: 1, step: 0.01 }),
	];
}

// ---------------------------------------------------------------------------------------------- showing

/** The world follows the documents. */
function apply() {
	const environment = current();
	world().applyEdit(environment.entry_id, docs.values(environment));
	mergeInto(skyConfig, docs.sky);
	const id = cloudsId();
	clouds().setEdited(id, docs.data(id));
	if (clouds().getDocId() === id) clouds().applyParams(docs.data(id));
}

function buildLayers() {
	const shown = `${cloudsId()} ${cloudsData().layers.length}`;
	if (shown === layersShown) return;
	layersShown = shown;
	refreshers.layers = makeSections(el('layer-controls'), cloudsData().layers.map((layer, i) => {
		const head = document.createElement('div');
		head.className = 'layer-head';
		head.innerHTML = `<h2>Layer ${i + 1}</h2><button>Remove</button>`;
		head.querySelector('button').addEventListener('click', () => {
			docs.edit(() => cloudsData().layers.splice(i, 1));
			docs.commit();
		});
		return { head, fields: layerFields(i) };
	}), docs);
}

const options = (list, chosen) => list.map(([value, label]) => `<option value="${value}" ${value === chosen ? 'selected' : ''}>${label}</option>`).join('');
const spoken = (name) => name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

function refreshLists() {
	const environments = docs.environments();
	const names = environments.map((e) => [e.entry_id, spoken(e.entry_id)]);
	el('environment-select').innerHTML = options(names, current().entry_id);
	const from = el('change-from').value;
	el('change-from').innerHTML = options(names, from || names.find(([id]) => id !== current().entry_id)[0]);
	el('clouds-select').innerHTML = options(docs.cloudIds().map((id) => [id, spoken(id.slice('clouds_'.length))]), cloudsId());
	const users = environments.filter((e) => (e.clouds || DEFAULT_DOC) === cloudsId()).map((e) => spoken(e.entry_id));
	el('clouds-users').textContent = users.length > 1 ? `Shared: a change shows in ${users.join(', ')}.` : 'Only this environment has them.';
}

function updateButtons() {
	const unsaved = docs.unsaved();
	el('undo').disabled = !docs.done.length;
	el('redo').disabled = !docs.undone.length;
	el('save').disabled = el('revert').disabled = !unsaved.length || saving;
	el('save').textContent = unsaved.length ? 'Save *' : 'Save';
	el('pending-info').textContent = unsaved.length ? `Unsaved: ${unsaved.map((id) => id.replace(/^environments__/, '').replace('__configs_', ' ')).join(', ')}` : '';
}

function changed() {
	settings.environment = current().entry_id; // an undone copy is gone
	apply();
	refreshLists();
	buildLayers();
	for (const key in refreshers) refreshers[key]();
	updateButtons();
}

function setStatus(text, kind = '') {
	el('save-status').textContent = text;
	el('save-status').dataset.kind = kind;
}

/** Changes to an environment as the game does, in this many seconds. */
function goTo(id, seconds) {
	evt.dispatch(ENUMS.Event.ADVANCE_ENVIRONMENT, { envId: id, time: seconds });
}

function selectEnvironment(id) {
	docs.commit();
	settings.environment = id;
	saveSettings();
	goTo(id, 0.5);
	changed();
}

function lookFrom({ height, up, sun }) {
	const at = new Vector3(START.x, height, START.z);
	store.camera.position.copy(at);
	const { inclination, azimuth } = current().sky;
	const towards = sun ? new Vector3(Math.sin(azimuth) * Math.cos(inclination), -Math.sin(inclination), Math.cos(azimuth) * Math.cos(inclination)).multiplyScalar(1000) : new Vector3(6000, up, 4000).setLength(1000);
	controls.target.copy(at).add(towards);
	controls.update();
}

async function save() {
	if (saving) return;
	saving = true;
	updateButtons();
	try {
		setStatus('Saving…');
		const ids = await docs.save();
		setStatus(`Saved ${ids.length} document${ids.length === 1 ? '' : 's'}.`, 'ok');
	} catch (e) {
		setStatus(`Not saved:\n${e.message}`, 'error');
	} finally {
		saving = false;
		updateButtons();
	}
}

/** Environments, sky or clouds changed on disk. */
async function follow(change) {
	const { taken, conflicts } = await docs.follow(change);
	for (const id of conflicts) askConflict({ ids: [id], take: () => docs.take(id), keep: () => docs.keep(id) });
	if (taken.length) await keepPlace(el('sidebar'), changed);
	else refreshLists();
	return taken;
}

function setTab(tab) {
	settings.tab = TABS.includes(tab) ? tab : 'light';
	document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === settings.tab));
	document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.tab === settings.tab));
	saveSettings();
}

/** Names a copy from a text field, and says what is wrong with the name. */
function bindCopy(button, input, copy) {
	el(button).addEventListener('click', () => {
		try {
			copy(el(input).value.trim().toLowerCase().replace(/ +/g, '_'));
			el(input).value = '';
			setStatus('');
		} catch (e) {
			setStatus(e.message, 'error');
		}
	});
}

function buildSidebar() {
	refreshers.light = makeSections(el('light-controls'), LIGHT, docs);
	refreshers.clouds = makeSections(el('clouds-controls'), CLOUDS, docs);
	refreshers.sky = makeSections(el('sky-controls'), SKY, docs);
	document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
	el('environment-select').addEventListener('change', (e) => selectEnvironment(e.target.value));
	el('clouds-select').addEventListener('change', (e) => {
		docs.edit(() => { current().clouds = e.target.value; });
		docs.commit();
	});
	bindCopy('environment-copy', 'environment-name', (name) => selectEnvironment(docs.copyEnvironment(current(), name).entry_id));
	bindCopy('clouds-copy', 'clouds-name', (name) => docs.copyClouds(cloudsId(), name, current()));
	el('layer-add').addEventListener('click', () => {
		docs.edit(() => cloudsData().layers.push(structuredClone(NEW_LAYER)));
		docs.commit();
	});
	el('undo').addEventListener('click', () => docs.undo());
	el('redo').addEventListener('click', () => docs.redo());
	el('save').addEventListener('click', save);
	el('revert').addEventListener('click', () => docs.revert());
	window.addEventListener('keydown', (e) => {
		if (!(e.ctrlKey || e.metaKey) || e.target.type === 'text') return;
		const key = e.key.toLowerCase();
		if (key === 'z' && !e.shiftKey) docs.undo();
		else if (key === 'y' || key === 'z') docs.redo();
		else if (key === 's') save();
		else return;
		e.preventDefault();
	});
	for (const name in VIEWPOINTS) {
		const button = document.createElement('button');
		button.textContent = name;
		button.addEventListener('click', () => lookFrom(VIEWPOINTS[name]));
		el('viewpoints').appendChild(button);
	}
	el('show-clouds').addEventListener('change', (e) => clouds().setVisible(e.target.checked));
	const fog = store.scene.fog;
	el('show-fog').addEventListener('change', (e) => { store.scene.fog = e.target.checked ? fog : null; });
	el('change-play').addEventListener('click', () => {
		const from = docs.environments().find((e) => e.entry_id === el('change-from').value);
		goTo(from.entry_id, 0.5);
		world().applyEdit(from.entry_id, docs.values(from)); // all of it at once
		setTimeout(() => goTo(current().entry_id, docs.sky.transition.default), 1500);
	});
	setTab(settings.tab);
}

// ---------------------------------------------------------------------------------------------- world and loop

const setLoadState = (text) => { el('load-state').textContent = text; };

function initScene() {
	store = initThreeScene(el('viewport'), 1, true);
	const { camera, renderer } = store;
	new DebugLines();
	controls = new OrbitControls(camera, renderer.domElement);
	controls.maxDistance = 30000;
	camera.position.fromArray(settings.camera ? settings.camera.position : [START.x, 500, START.z]);
	controls.target.fromArray(settings.camera ? settings.camera.target : [START.x + 800, 640, START.z + 550]);
	controls.update();
	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});
}

function showInfo() {
	const c = store.camera.position;
	el('camera-info').textContent = `Camera ${c.x.toFixed(0)}, ${c.z.toFixed(0)}, ${c.y.toFixed(0)} m up`;
	settings.camera = { position: c.toArray(), target: controls.target.toArray() };
	saveSettings();
	const n = worldSystems.clouds && clouds().getCounts();
	if (n) el('clouds-info').textContent = `${n.clouds} clouds in sight range, drawn as ${n.planes} planes (${n.puffs} of them puffs of near clouds).`;
}

function startLoop() {
	const timer = new Timer();
	const frame = getFrame();
	const lastNotify = new Vector3(Infinity, 0, 0);
	let notifiedAt = 0; // ms
	setInterval(showInfo, 500);

	function tick() {
		requestAnimationFrame(tick);
		timer.update();
		frame.tpf = MATH.clamp(timer.getDelta(), 0, 0.1);
		frame.elapsedTime = timer.getElapsed();
		frame.frame++;
		frame.avgTpf = getSetup().avgTpf || frame.tpf;
		frame.gameTime = frame.systemTime;
		frame.systemTime += frame.tpf;

		window.AmmoAPI.updatePhysicsSimulation(frame.tpf);
		controls.update();
		// Also while it stands still: sites that have loaded since are to know where it is.
		if (store.camera.position.distanceTo(lastNotify) > 100 || performance.now() - notifiedAt > 1000) {
			lastNotify.copy(store.camera.position);
			notifiedAt = performance.now();
			notifyLowFrequencySpatial(store.camera.position);
		}
		updateCamera();
		requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		updateSceneMatrixWorld();
	}
	tick();
}

window.addEventListener('beforeunload', (e) => {
	if (!docs.unsaved().length) return;
	e.preventDefault();
	e.returnValue = '';
});

startEngine({
	setState: setLoadState,
	onReady() {
		initScene();
		startLoop();
		setLoadState('Loading environments…');
		const loaded = docs.load();
		initEnvironment(store, async () => {
			try {
				await loaded;
				buildSidebar();
				selectEnvironment(current().entry_id);
			} catch (e) {
				setStatus(`Could not load the environments: ${e.message}`, 'error');
				throw e;
			}
			setLoadState('Loading terrain…');
			initWorldTerrain(() => {
				activateSites();
				setLoadState('Running');
				// What this tool edits it gives to the world itself (apply).
				followGame({ update: follow, owns: (id) => docs.docs.has(id) || /^(environments|sky_|clouds_)/.test(id), unsaved: () => docs.unsaved().length > 0, view: () => ({}), isBusy: () => saving });
			});
		});
		new ThreeShadows(store);
	},
});
