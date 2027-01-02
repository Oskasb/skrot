// Character viewer and animation editor: runs a real AnimatedCharacter (client/js/game/characters) on a concrete pad
// under the game's sky, without the game world.
//
//   Animations  play any clip of the character's animation set, scrub it, and edit how it plays (loop, speed, fade)
//   Joints      the named places things attach to (head, grips, feet): bone, offset, rotation and size
//   Controls    drive it as its game piece (game:Piece) over a test course, and tune its movement (controlsPanel.js)
//
// Everything applies live and is saved to the content documents. The clips themselves live in the set's glb, which
// tools/import/build-animations.mjs builds from the exported files.

import { AxesHelper, BoxGeometry, GridHelper, Mesh, MeshStandardNodeMaterial, SkeletonHelper, Timer, Vector3 } from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { startEngine } from '../../client/js/startup/Engine.js';
import { poolFetch } from '../../client/js/application/utils/PoolUtils.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { loadRenderConfig } from '../../client/js/3d/three/RenderConfig.js';
import { ThreeShadows } from '../../client/js/3d/three/fx/ThreeShadows.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { updateKeyboardFrame } from '../../client/js/application/ui/input/KeyboardState.js';
import { AnimatedCharacter } from '../../client/js/game/characters/AnimatedCharacter.js';
import { fetchDoc, listDocIds } from '../shared/contentClient.js';
import { keptView, placeOf, setPlace } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { SaveBar } from '../vehicles/saveBar.js';
import { ControlsPanel } from './controlsPanel.js';
import {
	initEnvironment, initThreeScene, requestFrameRender
} from '../../client/js/3d/three/ThreeAPI.js';
import {
	addToScene, getEnvironment, getSetup, updateCamera, updateSceneMatrixWorld
} from '../../client/js/3d/three/ThreeContext.js';

const DEFAULT_CHARACTER = 'character_pilot';
const CHARACTER_SCHEMA = 'urn:skrot:characters:Character';
const VIEW_HEIGHT = 0.95; // m above the feet the view turns around
const STATE_KEY = 'skrot.characters.state';
const PAD = { top: 20, size: 60, thickness: 1 }; // m; above the waves
const GROUPS = ['idle', 'movement', 'dance', 'melee', 'ranged', 'reaction'];
const LOOPS = [['repeat', 'Repeat'], ['pingpong', 'Back and forth'], ['once', 'Once']];
const DEG = 180 / Math.PI;

const settings = {
	character: DEFAULT_CHARACTER,
	clip: '',
	joint: '',
	speed: 1,
	tab: 'clips',
	environment: '',
	showSkeleton: false,
	showJoints: false,
	showPhysics: true,
};

const el = (id) => document.getElementById(id);
const setLoadState = (text) => { el('load-state').textContent = text; };
const label = (id) => id.replace(/_/g, ' ').toLowerCase().replace(/^.| .$/g, (c) => c.toUpperCase());

function loadSettings() {
	try {
		Object.assign(settings, JSON.parse(localStorage.getItem(STATE_KEY) || '{}') || {});
	} catch (e) { /* private window or blocked storage: defaults */ }
	const hash = decodeURIComponent(location.hash.slice(1));
	if (hash) settings.character = hash;
}

function saveSettings() {
	try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------------------------- playback

let character = null; // AnimatedCharacter
let paused = false;
let drive = null; // ControlsPanel, when a game piece uses the character
let clipDocs = {}; // entry_id -> { id, path, doc } as on disk plus unsaved edits
let characterDoc = null;
let clipSave = null;
let jointSave = null;
let leaving = false;
const kept = keptView() || {}; // what keepView() gave before the page started again
const unsaved = () => [clipSave, jointSave, drive].some((bar) => bar && bar.hasUnsavedChanges());

function setPaused(on) {
	paused = on;
	el('play').textContent = paused ? 'Play' : 'Pause';
}

/** Select a clip and play it from the start; the clip editor shows it. */
function selectClip(id) {
	settings.clip = id;
	saveSettings();
	setPaused(false);
	character.play(id);
	showClips();
}

/** Play the selected clip from its start, without a fade. */
function restart() {
	character.play(settings.clip, 0);
	character.setTime(0);
	setPaused(false);
}

function updatePlayback() {
	const time = character.getTime(), duration = character.getDuration();
	el('clip-name').textContent = character.current === settings.clip ? label(settings.clip) : `${label(character.current)} (after ${label(settings.clip).toLowerCase()})`;
	el('clip-time').textContent = `${time.toFixed(2)} / ${duration.toFixed(2)} s`;
	el('scrub').value = duration ? time / duration : 0;
}

// ---------------------------------------------------------------------------------------------- sidebar

function slider(text, min, max, step, value, onSet) {
	const box = document.createElement('div');
	box.className = 'slider';
	box.innerHTML = `<div class="head"><span>${text}</span><input type="number" min="${min}" max="${max}" step="${step}"></div><input type="range" min="${min}" max="${max}" step="${step}">`;
	const [num, range] = box.querySelectorAll('input');
	num.setAttribute('aria-label', text);
	range.setAttribute('aria-label', text);
	const show = (v) => { range.value = v; num.value = +(+v).toFixed(3); };
	const set = (v) => {
		v = parseFloat(v);
		if (!isFinite(v)) return show(value);
		value = MATH.clamp(v, min, max);
		show(value);
		onSet(value);
	};
	range.addEventListener('input', () => set(range.value));
	num.addEventListener('change', () => set(num.value));
	show(value);
	return box;
}

function selectRow(text, options, value, onSet) {
	const row = document.createElement('label');
	row.className = 'row';
	const span = document.createElement('span');
	span.textContent = text;
	const select = document.createElement('select');
	for (const [id, name] of options) select.add(new Option(name, id));
	select.value = value;
	select.addEventListener('change', () => onSet(select.value));
	row.append(span, select);
	return row;
}

function buttonList(box, ids, selected, onPick) {
	for (const id of ids) {
		const button = document.createElement('button');
		button.textContent = button.title = label(id);
		button.classList.toggle('active', id === selected);
		button.addEventListener('click', () => onPick(id));
		box.appendChild(button);
	}
}

function showTab(tab) {
	if (!document.querySelector(`[data-panel="${tab}"]`)) tab = 'clips';
	settings.tab = tab;
	document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
	document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
	saveSettings();
	updateDriving();
}

/** The Controls tab drives the character; the other tabs show it on its spot, playing the selected clip. */
function updateDriving() {
	const driving = settings.tab === 'controls';
	if (!drive || drive.driving === driving) return;
	drive.setDriving(driving);
	if (!driving) selectClip(settings.clip);
}

function showClips() {
	const list = el('clip-list');
	list.innerHTML = '';
	for (const group of GROUPS) {
		const ids = Object.keys(character.clips).filter((id) => character.clips[id].group === group);
		if (!ids.length) continue;
		const head = document.createElement('div');
		head.className = 'ch-group';
		head.textContent = group;
		const box = document.createElement('div');
		box.className = 'ch-list';
		buttonList(box, ids, settings.clip, selectClip);
		list.append(head, box);
	}
	showClipEditor();
}

function showClipEditor() {
	const box = el('clip-editor');
	const rec = clipDocs[settings.clip];
	const data = rec.doc.data;
	const set = (key, value) => {
		data[key] = value;
		character.clips[settings.clip][key] = value;
		character.applyClipSettings(settings.clip);
		clipSave.mark(rec);
	};
	box.innerHTML = '<div class="ch-title"></div><div class="muted small"></div>';
	box.children[0].textContent = label(settings.clip);
	box.children[1].textContent = `${settings.clip} · from ${data.source}.glb${data.legs ? `, legs from ${data.legs}.glb` : ''}`;
	box.append(selectRow('Loop', LOOPS, data.loop, (v) => { set('loop', v); restart(); showClipEditor(); }));
	if (data.loop === 'once') {
		const hold = document.createElement('label');
		hold.className = 'check';
		hold.innerHTML = '<input type="checkbox"> Hold the last frame';
		const input = hold.firstChild;
		input.checked = data.hold;
		input.addEventListener('change', () => { set('hold', input.checked); restart(); });
		box.append(hold);
	}
	box.append(
		slider('Speed <span class="muted">(×)</span>', 0.05, 4, 0.05, data.time_scale, (v) => set('time_scale', v)),
		slider('Fade in <span class="muted">(s)</span>', 0, 2, 0.05, data.fade, (v) => set('fade', v)),
	);
}

function showJoints() {
	const names = Object.keys(character.joints);
	if (!names.includes(settings.joint)) settings.joint = names[0] || '';
	const list = el('joint-list');
	list.innerHTML = '';
	buttonList(list, names, settings.joint, (name) => {
		settings.joint = name;
		saveSettings();
		showJoints();
	});
	const box = el('joint-editor');
	box.innerHTML = '';
	if (!settings.joint) return;

	const name = settings.joint;
	const data = characterDoc.doc.data.joints[name];
	const set = (key, value) => {
		data[key] = value;
		character.json.joints[name][key] = value;
		character.applyJointSettings(name);
		jointSave.mark(characterDoc);
	};
	const bones = Object.keys(character.bones).map((bone) => [bone, bone.replace('Bip01_', '').replace(/_/g, ' ')]);
	box.append(selectRow('Bone', bones, data.bone, (v) => set('bone', v)));
	const vector = (text, key, step, factor) => {
		const row = document.createElement('div');
		row.className = 'ch-vec';
		const span = document.createElement('span');
		span.textContent = text;
		row.append(span);
		data[key].forEach((v, axis) => {
			const input = document.createElement('input');
			input.type = 'number';
			input.step = step;
			input.setAttribute('aria-label', `${text} ${'XYZ'[axis]}`);
			input.value = +(v * factor).toFixed(factor === 1 ? 3 : 1);
			input.addEventListener('input', () => {
				const n = parseFloat(input.value);
				if (!isFinite(n)) return;
				const next = [...data[key]];
				next[axis] = +(n / factor).toFixed(5);
				set(key, next);
			});
			row.append(input);
		});
		box.append(row);
	};
	vector('Offset (m)', 'offset', 0.01, 1);
	vector('Rotation (°)', 'rot', 5, DEG);
	vector('Size (×)', 'scale', 0.05, 1);
}

function buildSidebar() {
	el('play').addEventListener('click', () => {
		// A clip that has ended has nothing left to resume.
		const ended = character.clips[character.current].loop === 'once' && character.getTime() >= character.getDuration();
		if (character.current !== settings.clip || (ended && (paused || clipDocs[settings.clip].doc.data.hold))) restart();
		else setPaused(!paused);
	});
	el('restart').addEventListener('click', restart);
	el('scrub').addEventListener('input', () => {
		const at = parseFloat(el('scrub').value);
		if (character.current !== settings.clip) character.play(settings.clip, 0);
		setPaused(true);
		character.setTime(at * character.getDuration());
	});
	el('speed').append(slider('Playback speed <span class="muted">(×, only here)</span>', 0.05, 2, 0.05, settings.speed, (v) => { settings.speed = v; saveSettings(); }));
	document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
	for (const [id, key] of [['show-skeleton', 'showSkeleton'], ['show-joints', 'showJoints']]) {
		el(id).checked = settings[key];
		el(id).addEventListener('change', () => { settings[key] = el(id).checked; showHelpers(); saveSettings(); });
	}
	showTab(settings.tab);
}

async function listCharacters() {
	const select = el('character');
	const found = await Promise.all((await listDocIds((id) => id.startsWith('character_'))).map(fetchDoc));
	const list = found.filter((rec) => rec.doc._meta && rec.doc._meta.$schema === CHARACTER_SCHEMA);
	if (!list.length) throw new Error('no character documents in the content index');
	if (!list.some((rec) => rec.id === settings.character)) settings.character = list[0].id;
	select.replaceChildren(...list.map((rec) => new Option(rec.doc.data.label, rec.id)));
	select.value = settings.character;
}

async function buildCharacterList() {
	const select = el('character');
	await listCharacters();
	// Loaded documents and models are shared by the page, edits included, so another character starts a fresh one.
	select.addEventListener('change', () => {
		if (unsaved() && !confirm('Discard the unsaved changes?')) {
			select.value = settings.character;
			return;
		}
		leaving = true;
		settings.character = select.value;
		saveSettings();
		location.hash = encodeURIComponent(select.value);
		location.reload();
	});
}

function buildEnvironments() {
	const select = el('environment');
	const status = getEnvironment().getStatusMap();
	if (!status.configIds || !status.configIds.length) { // the list loads on its own
		setTimeout(buildEnvironments, 100);
		return;
	}
	const ids = status.configIds.filter((id) => id !== 'current');
	for (const id of ids) select.add(new Option(id.replace(/_/g, ' '), id));
	// Sent as an event: the ENVIRONMENT_INDEX setting would also change the game's saved time of day.
	const apply = (time) => evt.dispatch(ENUMS.Event.ADVANCE_ENVIRONMENT, { envId: settings.environment, time });
	if (!ids.includes(settings.environment)) settings.environment = ids.includes('sunny_day') ? 'sunny_day' : ids[0];
	select.value = settings.environment;
	select.addEventListener('change', () => { settings.environment = select.value; apply(1.5); saveSettings(); });
	setTimeout(() => apply(0.5), 500); // after the environment has taken its start value
}

// ---------------------------------------------------------------------------------------------- character

let skeletonHelper = null;
const jointAxes = [];

function showHelpers() {
	if (skeletonHelper) skeletonHelper.visible = settings.showSkeleton;
	for (const axes of jointAxes) axes.visible = settings.showJoints;
}

/** Read the documents as stored: the edited copies that are saved. */
async function loadDocs() {
	characterDoc = await fetchDoc(settings.character);
	const set = await fetchDoc(characterDoc.doc.data.animations);
	const docs = await Promise.all(set.doc.data.clips.map(fetchDoc));
	clipDocs = {};
	for (const rec of docs) clipDocs[rec.doc.data.entry_id] = rec;
}

async function revertClips() {
	const { joints } = characterDoc.doc.data; // joint edits have their own save bar
	await loadDocs();
	characterDoc.doc.data.joints = joints;
	for (const id in character.clips) {
		const { loop, hold, time_scale, fade } = clipDocs[id].doc.data;
		Object.assign(character.clips[id], { loop, hold, time_scale, fade });
		character.applyClipSettings(id);
	}
	clipSave.dirty.clear();
	clipSave.show();
	showClips();
}

async function revertJoints() {
	characterDoc = await fetchDoc(settings.character);
	for (const name in character.joints) {
		Object.assign(character.json.joints[name], JSON.parse(JSON.stringify(characterDoc.doc.data.joints[name])));
		character.applyJointSettings(name);
	}
	jointSave.dirty.clear();
	jointSave.show();
	showJoints();
}

function characterReady(loaded) {
	const obj3d = loaded.getObj3d();
	obj3d.position.set(0, PAD.top, 0);
	addToScene(obj3d);
	obj3d.updateMatrixWorld(true);

	skeletonHelper = new SkeletonHelper(obj3d);
	skeletonHelper.material.depthTest = false;
	skeletonHelper.frustumCulled = false;
	addToScene(skeletonHelper);
	for (const name in loaded.joints) {
		const axes = new AxesHelper(0.12);
		axes.material.depthTest = false;
		axes.renderOrder = 10;
		loaded.joints[name].add(axes);
		jointAxes.push(axes);
	}
	showHelpers();

	character = loaded;
	clipSave = new SaveBar(el('clip-save'), revertClips);
	jointSave = new SaveBar(el('joint-save'), revertJoints);
	if (!character.actions[settings.clip]) settings.clip = character.json.default_clip;
	character.play(settings.clip, 0);
	character.update(0);
	obj3d.updateMatrixWorld(true);

	el('character-info').textContent = `${Object.keys(character.bones).length} bones · ${Object.keys(character.clips).length} animations`;
	lastPosition.copy(obj3d.position);
	controls.target.set(0, PAD.top + VIEW_HEIGHT, 0);
	store.camera.position.set(1.6, PAD.top + 1.6, 3.4);
	if (kept.camera) {
		controls.target.fromArray(kept.target).add(lastPosition);
		store.camera.position.fromArray(kept.camera).add(lastPosition);
		setPaused(kept.paused);
		character.setTime(Math.min(kept.time, character.getDuration()));
	}
	showClips();
	showJoints();
	setLoadState('Running');
	startControls().catch((e) => { el('controls').textContent = `Could not load the controls: ${e.message}`; })
		.then(() => { if (kept.sidebar) setPlace(el('sidebar'), kept.sidebar); });
	// A character is put together once: what it is made of shows after a new start, which keeps the view.
	followGame({ update: followList, unsaved, view: keepView });
}

/** What the page shows, over a new start; places are seen from the character. */
const keepView = () => ({
	camera: store.camera.position.clone().sub(lastPosition).toArray(),
	target: controls.target.clone().sub(lastPosition).toArray(),
	paused, time: character.getTime(),
	sidebar: placeOf(el('sidebar')),
});

async function followList(change) {
	if (change.any((id) => id.startsWith('character_'))) await listCharacters();
}

async function loadCharacter() {
	setLoadState('Loading character…');
	await loadDocs();
	const pieces = await Promise.all((await listDocIds((id) => id.startsWith('piece_'))).map(fetchDoc));
	const found = pieces.find((rec) => rec.doc.data.character === settings.character);
	if (!found) {
		new AnimatedCharacter().initCharacter(settings.character, characterReady);
		return;
	}
	piece = poolFetch('ControllablePiece');
	piece.initControllable(found.id, (loaded) => {
		loaded.assetInstance.setActive(false); // until the Controls tab drives it
		characterReady(loaded.assetInstance.character);
	}, [0, PAD.top, 0], [0, 0, 0]);
}

let piece = null; // ControllablePiece that uses the character

async function startControls() {
	if (!piece) {
		el('controls').innerHTML = '<div class="muted small">No game piece uses this character, so it has no controls. A game:Piece document (piece_…) with "character" gives it some.</div>';
		return;
	}
	const panel = new ControlsPanel(el('controls'), piece, PAD, settings, { slider, saveSettings });
	await panel.load();
	drive = panel;
	updateDriving();
}

// ---------------------------------------------------------------------------------------------- scene and loop

let store = null;
let controls = null;
const lastPosition = new Vector3(); // of the character: the view moves along with it
const moved = new Vector3();

function followCharacter() {
	const { position } = character.getObj3d();
	moved.subVectors(position, lastPosition);
	lastPosition.copy(position);
	controls.target.add(moved);
	store.camera.position.add(moved);
}

function initScene() {
	store = initThreeScene(el('viewport'), 1, true);
	const { camera, renderer } = store;
	new DebugLines();
	camera.fov = 45;
	camera.near = 0.05;
	camera.updateProjectionMatrix();
	camera.position.set(1.6, PAD.top + 1.6, 3.4);
	controls = new OrbitControls(camera, renderer.domElement);
	controls.target.set(0, PAD.top + 0.95, 0);
	controls.minDistance = 0.2;
	controls.maxDistance = 200;
	controls.enableDamping = true;

	const pad = new Mesh(new BoxGeometry(PAD.size, PAD.thickness, PAD.size), new MeshStandardNodeMaterial({ color: 0x74777a, roughness: 0.95, metalness: 0 }));
	pad.position.y = PAD.top - PAD.thickness / 2;
	pad.receiveShadow = true;
	const grid = new GridHelper(PAD.size, PAD.size, 0x50545a, 0x62666b); // 1 m squares
	grid.position.y = PAD.top + 0.002;
	addToScene(pad);
	addToScene(grid);

	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});
}

function startLoop() {
	const timer = new Timer();
	const frame = getFrame();

	function tick() {
		requestAnimationFrame(tick);
		timer.update();
		frame.tpf = MATH.clamp(timer.getDelta(), 0, 0.1);
		frame.elapsedTime = timer.getElapsed();
		frame.frame++;
		frame.avgTpf = getSetup().avgTpf || frame.tpf;
		frame.gameTime = frame.systemTime;
		frame.systemTime += frame.tpf;

		updateKeyboardFrame(frame.frame);

		const driving = drive && drive.driving;
		if (driving) {
			window.AmmoAPI.updatePhysicsSimulation(frame.tpf);
			drive.update(performance.now());
		} else if (character) {
			if (!paused) character.update(frame.tpf * settings.speed);
			updatePlayback();
		}
		if (character) followCharacter();
		controls.update();

		updateCamera();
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

const failed = (what) => (e) => setLoadState(`Could not load ${what}: ${e.message}`);

loadSettings();
buildSidebar();
const listed = buildCharacterList();
listed.catch(failed('the characters'));

// The physics runs while the Controls tab drives the character. The ocean and the environment expect it to exist.
startEngine({
	setState: setLoadState,
	async onReady() {
		await listed;
		initScene();
		startLoop();
		setLoadState('Loading sky and ocean…');
		initEnvironment(store, () => {
			buildEnvironments();
			loadCharacter().catch(failed('the character'));
		});
		// The game's shadows reach for kilometres; here the detail is spent on the pad.
		loadRenderConfig((render) => new ThreeShadows(store, { ...render.shadows, mapSize: 2048, cascades: 2, maxFar: 20, far: 500, extent: 20, bias: -0.00003 }));
	},
});

// For the browser console and automated checks.
window.characterTool = {
	settings, selectClip, restart, setPaused, showJoints,
	get character() { return character; },
	get piece() { return piece; },
	get drive() { return drive; },
	get camera() { return store.camera; },
	get controls() { return controls; },
	get saveBars() { return { clips: clipSave, joints: jointSave }; },
};
