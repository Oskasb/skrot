// Props: view and edit the props the world is built from - buildings, structures, trees and plants.
//
// Buildings and structures: place their components (a building's structures, a structure's shapes) with the gizmo or
// numbers, add / duplicate / remove them, open a structure from a building. Each shape shows its batched visual and
// its physical shape (wireframe). Their simpler versions (LODs) are viewed, generated and edited the same way.
// Simulate runs the physics on a ground plane and the impulse controls push the
// selected component (or, with Shift+click, a shape at the clicked point). Trees: place their trunk and upper part,
// arrange their small branches with sliders or move them one by one, and break them in the simulation. Plants: place
// their model. Trees and plants: set their size range, preview a
// size and (trees) a trunk / branch combination. Save writes the changed documents through the
// content API.

import { Color, DirectionalLight, GridHelper, HemisphereLight, MOUSE, Object3D, Raycaster, Timer, Vector2, Vector3, Euler, MathUtils } from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';
import { TransformControls } from '../../libs/jsm/controls/TransformControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { startEngine } from '../../client/js/startup/Engine.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { docPath, writeContent } from '../shared/contentClient.js';
import { treeLook, treePlanes } from '../../client/js/game/world/woods/TreePlanes.js';
import { getSetting } from '../../client/js/application/utils/StatusUtils.js';
import { distanceForScreenSize } from '../../client/js/game/world/lod/PropLod.js';
import { askConflict, keepPlace, keptView } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { KINDS, PropModel, usedDocs, forgetData, listProps, listChildren, listProxies } from './propModel.js';
import { planesId, updateTreePictures } from './treePlanePictures.js';
import { generateLod, SCREEN_SIZE } from './lodGenerate.js';
import { PropView } from './propView.js';
import { initThreeScene, requestFrameRender } from '../../client/js/3d/three/ThreeAPI.js';
import {
	addToScene, getRenderer, getSetup, updateCamera, updateSceneMatrixWorld
} from '../../client/js/3d/three/ThreeContext.js';

const STATE_KEY = 'skrot.props.state';

const settings = {
	kind: 'building',
	props: {}, // last prop per kind
	showVisual: true,
	showPhysical: true,
	gizmo: 'translate',
	impulseLog: 3.5, // log10 of the impulse in N s
	impulseDir: 'view',
	impulseCustom: [0, 1, 0],
	previewSize: 0.5,
	version: 0, // shown of a building or structure: 0 itself, n its LOD n, 'auto' as the game does
	compare: false,
	distanceLog: 2, // log10 of the camera's distance in m
	camera: null,
};

function loadSettings() {
	try { Object.assign(settings, JSON.parse(localStorage.getItem(STATE_KEY) || '{}') || {}); } catch (e) { /* defaults */ }
	if (!KINDS[settings.kind]) settings.kind = 'building';
}
function saveSettings() {
	try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

let store = null;
let controls = null;
let gizmo = null;
const proxy = new Object3D(); // the gizmo's target: the selected entry's transform
const view = new PropView();
let model = null;
let selected = -1; // component (entry) index
let kept = keptView(); // {selected} of before the page started again, for the prop it opens first
let propIds = [];
let childIds = [];
let proxyIds = [];
let autoLevels = null; // the versions Auto shows now
const history = { undo: [], redo: [] };
const raycaster = new Raycaster();
const pointer = new Vector2();
let saving = false;
let dragBefore = null;
let treeChoice = { trunk: null, branch: null };

const $ = (id) => document.getElementById(id);

function setStatus(text, kind) {
	const el = $('save-status');
	el.textContent = text;
	el.dataset.kind = kind || '';
}

function setLoadState(text) {
	$('load-state').textContent = text;
}

// ---------------------------------------------------------------------------------------------- history

function pushUndo(before) {
	if (!before || JSON.stringify(before.state) === JSON.stringify(model.snapshot())) return;
	history.undo.push(before);
	if (history.undo.length > 100) history.undo.shift();
	history.redo.length = 0;
	updateButtons();
}

function snapshot() {
	return { state: model.snapshot(), selected };
}

async function applySnapshot(s) {
	model.restore(s.state);
	selected = s.selected;
	await rebuild();
}

async function undo() {
	const s = history.undo.pop();
	if (!s) return;
	history.redo.push(snapshot());
	await applySnapshot(s);
}

async function redo() {
	const s = history.redo.pop();
	if (!s) return;
	history.undo.push(snapshot());
	await applySnapshot(s);
}

// ---------------------------------------------------------------------------------------------- props

function setKind(kind) {
	settings.kind = kind;
	saveSettings();
	document.querySelectorAll('#kind button').forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
	loadPropList();
}

async function loadPropList() {
	const kind = settings.kind;
	propIds = await listProps(kind);
	childIds = await listChildren(kind);
	proxyIds = await listProxies();
	if (kind !== settings.kind) return;
	fillPropSelect();
	const want = settings.props[kind];
	const id = propIds.includes(want) ? want : propIds[0];
	if (id) openProp(kind, id);
}

/** Props, or what they are made of, changed on disk: shown at once, with the selection, the version and the view kept. */
async function follow(change) {
	const used = model ? await usedDocs(model) : new Set();
	forgetData([...change.ids, ...change.removed]);
	const { kind } = settings;
	[propIds, childIds, proxyIds] = await Promise.all([listProps(kind), listChildren(kind), listProxies()]);
	if (!model || (change.removed.has(model.id) && !pendingFiles().length)) {
		model = null;
		await loadPropList(); // the next one of this kind
		return [];
	}
	const shown = [...used].filter(change.has);
	const own = [model.id, ...model.entries.map((e) => e.id)].filter(change.has);
	if (own.length && pendingFiles().length) askConflict({ ids: [model.id], take: takeProp });
	else if (own.length) await takeProp();
	else if (shown.length) await keepPlace($('sidebar'), () => rebuild());
	fillPropSelect();
	return shown;
}

/** The prop shown, as it is on disk now. */
async function takeProp() {
	const next = new PropModel(model.kind, model.id);
	await next.load();
	const { level, choice } = model;
	if (next.kind === 'tree') {
		if (next.data.trunks.includes(choice.trunk)) next.choice.trunk = choice.trunk;
		if (next.data.branches.includes(choice.branch)) next.choice.branch = choice.branch;
		treeChoice = { ...next.choice };
	}
	next.level = Math.min(level, next.lods.length);
	model = next;
	autoLevels = null;
	await keepPlace($('sidebar'), () => rebuild());
	updateButtons();
}

function fillPropSelect() {
	const filter = $('prop-filter').value.trim().toLowerCase();
	const sel = $('prop');
	const current = model && model.kind === settings.kind ? model.id : settings.props[settings.kind];
	sel.innerHTML = propIds.filter((id) => !filter || id.toLowerCase().includes(filter))
		.map((id) => `<option value="${id}"${id === current ? ' selected' : ''}>${id}</option>`).join('');
}

async function openProp(kind, id) {
	if (model && model.changes().writes.length + model.changes().deletes.length > 0 && model.id !== id) {
		if (!confirm(`Discard the unsaved changes to ${model.id}?`)) { fillPropSelect(); return; }
	}
	setLoadState(`Loading ${id}…`);
	const m = new PropModel(kind, id);
	try {
		await m.load();
	} catch (e) {
		setLoadState(`Could not load ${id}: ${e.message}`);
		return;
	}
	model = m;
	autoLevels = null;
	setVersion(settings.version);
	settings.kind = kind;
	settings.props[kind] = id;
	saveSettings();
	selected = kept ? kept.selected : -1;
	const isKept = !!kept;
	kept = null;
	history.undo.length = 0;
	history.redo.length = 0;
	if (kind === 'tree') treeChoice = { trunk: m.data.trunks[0], branch: m.data.branches[0] };
	document.querySelectorAll('#kind button').forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
	fillPropSelect();
	await rebuild(!isKept);
	setLoadState('Running');
}

/** Rebuild the scene from the model (after structural edits, undo, loading). */
async function rebuild(frame = false) {
	setRunning(false);
	const d = model.data;
	const size = d.size ? d.size[0] + (d.size[1] - d.size[0]) * settings.previewSize : undefined;
	setVersion(settings.version);
	if (isAuto()) autoLevels = await view.levelsAt(model, store.camera, lodDetail(), autoLevels || undefined);
	const levels = isAuto() && autoLevels ? autoLevels : { whole: model.level, structures: [] };
	await view.build(model, { levels, compare: settings.compare && settings.version !== 0, size, trunk: treeChoice.trunk, branch: treeChoice.branch });
	const preview = document.querySelector('.slider[data-key="previewSize"]');
	if (preview && preview.refresh) preview.refresh();
	if (frame) frameProp();
	if (isAuto() || selected >= model.items.length) selected = -1;
	select(selected);
	updatePanel();
	showCounts();
}

// ---------------------------------------------------------------------------------------------- level of detail

/** The Lod Bias setting, as the game uses it (PropLodView). */
const lodDetail = () => getSetting(ENUMS.Settings.LOD_BIAS) / 50;

/** Whether the version shown is the one the game would choose: nothing is edited then. */
const isAuto = () => model.kind !== 'plant' && settings.version === 'auto';

/** Shows a version that the prop has: settings.version, and the model's level to edit. */
function setVersion(version) {
	if (model.kind === 'plant') { // it has only the one; the setting stays for the others
		model.level = 0;
		return;
	}
	if (version !== 'auto') version = Math.min(version, model.lods.length);
	settings.version = version;
	model.level = version === 'auto' ? 0 : version;
}

async function showVersion(version) {
	if (!model) return;
	selected = -1;
	setVersion(version);
	saveSettings();
	await rebuild();
}

function updateLodPanel() {
	const level = model.level;
	const versions = [[0, 'Full'], ...model.lods.map((lod, i) => [i + 1, `LOD ${i + 1}`]), ['auto', 'Auto']];
	const bar = $('lod-level');
	bar.innerHTML = '';
	for (const [version, label] of versions) {
		const b = document.createElement('button');
		b.textContent = label;
		b.classList.toggle('active', version === settings.version);
		b.addEventListener('click', () => showVersion(version));
		bar.appendChild(b);
	}
	$('lod-compare').checked = settings.compare;
	$('lod-size-row').style.display = $('lod-size-info').style.display = level > 0 ? '' : 'none';
	if (level > 0) {
		const part = model.lods[level - 1].screen_size;
		if (document.activeElement !== $('lod-size')) $('lod-size').value = +(part * 100).toFixed(2);
		const size = view.fullSize || 0;
		$('lod-size-info').textContent = `With the current Lod Bias setting, from about ${Math.round(distanceForScreenSize(size, part / lodDetail(), store.camera.fov))} m.`;
	}
	$('lod-generate').disabled = $('lod-remove').disabled = level === 0;
	const isTree = model.kind === 'tree';
	$('lod-add').disabled = isTree ? model.lods.length >= 1 : model.lods.length >= 4 || !model.entries.length;
	$('lod-generate').textContent = isTree ? 'Make pictures' : 'Generate';
	$('lod-generate').title = isTree ? 'Make and save new pictures of all trees of this batch' : 'Replace this version\'s shapes with generated ones';
	$('lod-hint').textContent = isTree
		? 'Auto shows what the game draws from where the camera is. The LOD is a plane that faces the camera, with a picture of the tree. Make new pictures when a model, a texture or the trunks and branches of a tree have changed: they are saved at once, for all trees of the batch. Felled trees are always drawn in full.'
		: 'Auto shows what the game draws from where the camera is. Simpler versions have no physics: the full one\'s stay.';
}

/** Shapes and triangles of each version. */
async function showCounts() {
	const m = model;
	if (m.kind === 'plant') return;
	const counts = await view.versionCounts(m);
	view.fullSize = await view.sizeOfFull(m);
	if (m !== model) return;
	const text = ({ shapes, triangles }) => `${shapes} shape${shapes === 1 ? '' : 's'}, ${Math.round(triangles).toLocaleString()} triangles`;
	const shown = settings.version === 'auto' ? [`Now: ${autoText()}`] : [];
	$('lod-info').innerText = [...shown, ...counts.map((c, i) => `${i ? `LOD ${i}` : 'Full'}: ${text(c)}`)].join('\n');
	updateLodPanel();
}

function autoText() {
	if (autoLevels.whole > 0) return `LOD ${autoLevels.whole} of the whole ${model.kind}`;
	if (model.kind !== 'building') return 'full';
	const simple = autoLevels.structures.filter((level) => level > 0).length;
	return `${simple} of ${autoLevels.structures.length} structures as their LOD`;
}

async function generatedShapes() {
	return generateLod(await view.sourceShapes(model), model.kind);
}

async function addLod() {
	const m = model;
	if (m.kind === 'tree' && !(await makePictures(false))) return;
	const content = m.kind === 'tree' ? { planes: planesId(m.data.batch) } : { shapes: await generatedShapes() };
	if (m !== model) return;
	const last = m.lods[m.lods.length - 1];
	const before = snapshot();
	settings.version = m.addLod(last ? last.screen_size / 2 : SCREEN_SIZE[m.kind], content);
	selected = -1;
	pushUndo(before);
	await rebuild();
}

/** Makes a batch's tree pictures; unless always, only if it has none yet. */
async function makePictures(always) {
	const { batch, trunks, branches } = model.data;
	const planes = treePlanes(planesId(batch), !!docPath(planesId(batch)));
	if (!always && planes.call.extentOf(treeLook(model.data.id, trunks[0], branches[0]), 1) > 0) return true;
	if (pendingFiles().length) { // they are made of the saved trees
		setStatus('Save the tree first: its pictures are made of what is saved.', 'error');
		return false;
	}
	setStatus('Making the pictures...');
	$('lod-generate').disabled = $('lod-add').disabled = true;
	try {
		const { id, count } = await updateTreePictures(getRenderer(), batch);
		setStatus(`Saved ${id}: pictures of ${count} trees.`, 'ok');
		return true;
	} catch (e) {
		setStatus(`The pictures failed:\n${e.message}`, 'error');
		return false;
	} finally {
		updateLodPanel();
	}
}

async function regenerateLod() {
	const m = model, level = m.level;
	if (m.kind === 'tree') {
		if (await makePictures(true) && m === model) await rebuild();
		return;
	}
	const shapes = await generatedShapes();
	if (m !== model || level !== m.level || level === 0) return;
	await structural(() => { m.lods[level - 1].shapes = shapes; return -1; });
}

function editLodSize(percent) {
	if (model.level === 0 || !(percent > 0)) return;
	const before = snapshot();
	model.lods[model.level - 1].screen_size = Math.round(Math.min(percent, 200) * 100) / 10000;
	pushUndo(before);
	updatePanel();
}

/** Each frame: Auto follows the camera, and so does the distance slider. */
let choosing = false;
async function followCamera() {
	const slider = document.querySelector('.slider[data-key="distanceLog"]');
	const distance = Math.log10(Math.max(store.camera.position.distanceTo(controls.target), 1));
	if (Math.abs(distance - settings.distanceLog) > 0.005) {
		settings.distanceLog = distance;
		slider.refresh(true);
	}
	if (settings.version !== 'auto' || !autoLevels || choosing || model.kind === 'plant') return;
	choosing = true;
	try {
		const m = model;
		const levels = await view.levelsAt(m, store.camera, lodDetail(), autoLevels);
		if (m === model && settings.version === 'auto' && JSON.stringify(levels) !== JSON.stringify(autoLevels)) await rebuild();
	} finally {
		choosing = false;
	}
}

/** Moves the camera along its line of sight. */
function setDistance(distance) {
	const offset = store.camera.position.clone().sub(controls.target);
	store.camera.position.copy(controls.target).add(offset.setLength(distance));
	controls.update();
}

function frameProp() {
	const b = view.bounds();
	const centre = b.getCenter(new Vector3());
	// Plant models are clusters several times their size value across: frame them from further out.
	const r = Math.max(model && model.kind === 'plant' ? 14 : 4, b.getSize(new Vector3()).length() * 0.75);
	controls.target.copy(centre);
	store.camera.position.copy(centre).add(new Vector3(0.8, 0.55, 1).normalize().multiplyScalar(r * 1.6));
	// The canvas spans the window behind the sidebar: shift the view so the prop sits in the middle of what is visible.
	const sidebar = document.getElementById('sidebar').getBoundingClientRect().width;
	const dist = store.camera.position.distanceTo(centre);
	const perPx = (2 * dist * Math.tan(MathUtils.degToRad(store.camera.fov) / 2)) / window.innerHeight;
	const right = new Vector3().subVectors(centre, store.camera.position).cross(store.camera.up).normalize();
	const shift = right.multiplyScalar(-(sidebar / 2) * perPx);
	controls.target.add(shift);
	store.camera.position.add(shift);
	controls.update();
}

// ---------------------------------------------------------------------------------------------- selection and placement

function select(i) {
	selected = model && model.items[i] && !isAuto() ? i : -1;
	if (selected >= 0) {
		entryToProxy();
		gizmo.attach(proxy);
	} else {
		gizmo.detach();
	}
	updatePanel();
}

/** Whether an entry's position and scale are in sizes of the prop, and not in m. */
const isInSizes = () => model.kind === 'tree' || model.kind === 'plant';

/** How many m one unit of them is. */
const entryUnit = () => (isInSizes() ? view.size : 1);

/** Whether the selected entry can be removed and copied. */
const isOwnItem = () => !!model && selected >= model.fixedItems;

function entryToProxy() {
	MATH.obj3dFromConfig(proxy, model.items[selected].data);
	proxy.position.multiplyScalar(entryUnit());
	proxy.scale.multiplyScalar(entryUnit());
}

/** The proxy's transform into the selected entry (degrees of freedom the game uses: pos, rot XYZ, scale). */
function proxyToEntry() {
	if (selected < 0) return;
	const e = new Euler().setFromQuaternion(proxy.quaternion, 'XYZ');
	const unit = entryUnit();
	model.setTransform(selected, 'pos', proxy.position.toArray().map((v) => v / unit));
	model.setTransform(selected, 'rot', [e.x, e.y, e.z]);
	model.setTransform(selected, 'scale', proxy.scale.toArray().map((v) => v / unit));
}

function editTransform(key, index, value) {
	if (selected < 0 || !Number.isFinite(value)) return;
	const before = snapshot();
	const d = model.items[selected].data;
	const arr = [...d[key]];
	arr[index] = key === 'rot' ? MathUtils.degToRad(value) : value;
	model.setTransform(selected, key, arr);
	entryToProxy();
	view.relayout();
	view.reset();
	pushUndo(before);
	updatePanel();
}

async function structural(fn) {
	const before = snapshot();
	const r = fn();
	pushUndo(before);
	if (typeof r === 'number') selected = r;
	await rebuild();
}

// ---------------------------------------------------------------------------------------------- physics

function setRunning(on) {
	view.setRunning(on);
	$('simulate').textContent = on ? 'Pause' : 'Simulate';
	$('simulate').classList.toggle('se-save', on);
}

function impulseVector() {
	const strength = Math.pow(10, settings.impulseLog);
	let dir;
	if (settings.impulseDir === 'up') dir = new Vector3(0, 1, 0);
	else if (settings.impulseDir === 'custom') dir = new Vector3().fromArray(settings.impulseCustom);
	else store.camera.getWorldDirection((dir = new Vector3()));
	if (dir.lengthSq() < 1e-9) dir.set(0, 1, 0);
	return dir.normalize().multiplyScalar(strength);
}

function push(parts, point = null) {
	if (!view.running) setRunning(true);
	const n = view.impulse(parts, impulseVector(), point);
	if (model.kind === 'tree') {
		const strength = formatImpulse(Math.pow(10, settings.impulseLog));
		setStatus(n ? `Hit with ${strength}: ${n} part${n === 1 ? '' : 's'} came loose.` : `The wood holds ${strength}: try more.`, n ? 'ok' : '');
		return;
	}
	setStatus(n ? `Pushed ${n} dynamic shape${n === 1 ? '' : 's'} with ${formatImpulse(Math.pow(10, settings.impulseLog))}.` : 'Nothing dynamic to push (static shapes and shapes without a physical shape do not move).', n ? 'ok' : '');
}

function formatImpulse(v) {
	return v >= 1e6 ? `${(v / 1e6).toFixed(2)} MN s` : v >= 1e3 ? `${(v / 1e3).toFixed(1)} kN s` : `${v.toFixed(0)} N s`;
}

// ---------------------------------------------------------------------------------------------- panel

function updatePanel() {
	if (!model) return;
	const meta = model.meta;
	const hasEntries = !!meta.list;
	const level = model.level, auto = isAuto();
	const isTree = model.kind === 'tree', isPlant = model.kind === 'plant';
	const hasItems = (hasEntries || isPlant || (isTree && level === 0)) && !auto;
	$('lod-section').style.display = model.kind === 'plant' ? 'none' : '';
	if (model.kind === 'tree') updateLodPanel();
	$('components-section').style.display = $('transform-section').style.display = hasItems ? '' : 'none';
	$('physics-section').style.display = hasItems && level === 0 && !isPlant ? '' : 'none';
	$('branches-section').style.display = isTree && hasItems ? '' : 'none';
	$('tree-physics-hint').style.display = isTree ? '' : 'none';
	$('open-entry').style.display = isTree ? 'none' : '';
	$('add-row').style.display = $('component-actions').style.display = isPlant ? 'none' : '';
	if (isTree && hasItems) updateBranchPanel();
	$('plant-section').style.display = hasEntries ? 'none' : '';
	$('tree-parts').style.display = model.kind === 'tree' ? '' : 'none';
	const st = view.stats();
	$('prop-info').textContent = hasEntries
		? `${model.entries.length} ${meta.child}${model.entries.length === 1 ? '' : 's'} · ${st.shapes} shapes (${st.physical} physical, ${st.dynamic} dynamic)`
		: `${model.data.batch} · ${model.kind === 'tree' ? `${model.data.trunks.length} trunks, ${model.data.branches.length} branches` : model.data.model}`;

	if (hasEntries) updateLodPanel();
	if (hasItems) {
		$('components-title').textContent = isTree ? 'Components' : isPlant ? 'Model' : level > 0 ? `Shapes of LOD ${level}` : model.kind === 'building' ? 'Structures' : 'Shapes';
		if (!isPlant) fillChildSelect();
		const list = $('component-list');
		list.innerHTML = '';
		const items = model.items;
		items.forEach(({ name, data: d }, i) => {
			const b = document.createElement('button');
			b.innerHTML = '<span></span><span class="muted"></span>';
			b.firstChild.textContent = name;
			b.lastChild.textContent = d.pos.map((v) => +v.toFixed(isInSizes() ? 2 : 1)).join(', ');
			b.classList.toggle('active', i === selected);
			b.addEventListener('click', () => select(i));
			list.appendChild(b);
		});
		if (!items.length) list.innerHTML = `<div class="muted empty">No ${level > 0 ? 'shape' : meta.child}s yet: add one below.</div>`;
		$('dup-entry').disabled = $('remove-entry').disabled = !isOwnItem();
		$('open-entry').disabled = selected < 0 || level > 0 || model.kind !== 'building';
		const d = selected >= 0 ? items[selected].data : null;
		document.querySelectorAll('.xyz-grid input[data-t]').forEach((inp) => {
			inp.disabled = !d;
			inp.step = inp.dataset.t === 'rot' ? 5 : isInSizes() ? 0.01 : inp.dataset.t === 'pos' ? 0.5 : 0.1;
			if (!d || document.activeElement === inp) return;
			const v = d[inp.dataset.t][+inp.dataset.i];
			inp.value = inp.dataset.t === 'rot' ? +MathUtils.radToDeg(v).toFixed(2) : +v.toFixed(3);
		});
		const parts = view.parts.filter((p) => p.entry === selected);
		const mass = parts.reduce((s, p) => s + (p.physical ? p.mass : 0), 0);
		const wood = isTree && parts[0] && parts[0].woodPart;
		$('component-info').textContent = !d ? 'Select a component.' : isPlant
			? `Position and scale are in plant sizes (now ${view.size.toFixed(1)} m), from where it grows.`
			: isTree
			? `Position and scale are in tree sizes (now ${view.size.toFixed(1)} m). ${isOwnItem() ? '' : 'Its small branches move with it, the other large part does not. '}${wood && wood.shape ? `${(wood.shape.length).toFixed(1)} m of wood, ${Math.round(wood.mass)} kg, snaps at ${formatImpulse(wood.strength)}.` : 'Its model has no physics primitive.'}`
			: level > 0 ? `${d.batched}: drawn only` : model.kind === 'structure' && parts[0]
			? `${d.entry_id}: model ${parts[0].model || '—'} · physical ${parts[0].physical ? `${parts[0].physical.shape}, ${parts[0].mass ? `${Math.round(parts[0].mass)} kg` : 'static'}` : 'none'}`
			: `${d.entry_id}: ${parts.length} shapes, ${Math.round(mass)} kg dynamic`;
		$('physics-info').textContent = isTree ? `${st.physical} primitives, ${Math.round(st.mass).toLocaleString()} kg of wood in all.` : `${st.dynamic} dynamic shape${st.dynamic === 1 ? '' : 's'}, ${Math.round(st.mass).toLocaleString()} kg in all.`;
	}
	if (!hasEntries) {
		const d = model.data;
		if (document.activeElement !== $('size-min')) $('size-min').value = d.size[0];
		if (document.activeElement !== $('size-max')) $('size-max').value = d.size[1];
		if (model.kind === 'tree') {
			$('tree-trunk').innerHTML = d.trunks.map((t) => `<option${t === treeChoice.trunk ? ' selected' : ''}>${t}</option>`).join('');
			$('tree-branch').innerHTML = d.branches.map((t) => `<option${t === treeChoice.branch ? ' selected' : ''}>${t}</option>`).join('');
		}
	}
	updateButtons();
}

/** The sliders that arrange a tree's small branches. */
function updateBranchPanel() {
	const spec = model.data.small_branches;
	document.querySelectorAll('.branch-slider').forEach((el) => el.refresh(spec));
	$('arrange').disabled = !spec || !spec.placed;
	$('branches-info').textContent = spec && spec.placed
		? 'Placed by hand. A slider, or the button below, arranges all of them again (Undo brings them back).'
		: 'From the lowest to the highest, around the stem. Heights and lengths are in tree sizes, lean is from upright. Move one in the list below to place them by hand. Save, then make new pictures (LOD 1) for the trees far away.';
}

/** What can be added to the version shown. */
function fillChildSelect() {
	const ids = model.kind === 'tree' ? model.smallModels : model.level > 0 ? proxyIds : childIds;
	const select = $('child-select');
	if (select.dataset.ids === ids.join()) return;
	select.dataset.ids = ids.join();
	select.innerHTML = ids.map((id) => `<option value="${id}">${id}</option>`).join('');
}

function pendingFiles() {
	if (!model) return [];
	const { writes, deletes } = model.changes();
	return [...writes.map((w) => w.path.split('/').pop()), ...deletes.map((p) => `delete ${p.split('/').pop()}`)];
}

function updateButtons() {
	$('undo').disabled = history.undo.length === 0;
	$('redo').disabled = history.redo.length === 0;
	const pending = pendingFiles();
	$('save').disabled = !pending.length || saving;
	$('revert').disabled = !pending.length || saving;
	$('save').textContent = pending.length ? 'Save *' : 'Save';
	$('pending-info').textContent = pending.length ? `Unsaved: ${pending.join(', ')}` : '';
}

async function save() {
	if (!model || saving) return;
	const { writes, deletes } = model.changes();
	if (!writes.length && !deletes.length) return;
	saving = true;
	updateButtons();
	try {
		await writeContent({ writes, deletes });
		model.markSaved();
		forgetData(writes.map((w) => w.doc.data.id));
		setStatus(`Saved ${[...writes.map((w) => w.path.split('/').pop()), ...deletes.map((p) => `deleted ${p.split('/').pop()}`)].join(', ')}.`, 'ok');
	} catch (e) {
		setStatus(`Save failed:\n${e.message}`, 'error');
	} finally {
		saving = false;
		updateButtons();
	}
}

// ---------------------------------------------------------------------------------------------- sidebar

function buildSidebar() {
	document.querySelectorAll('#sidebar .slider').forEach((el) => {
		const key = el.dataset.key;
		el.innerHTML = `<div class="head"><span>${el.dataset.label}</span><span class="value muted"></span></div>` +
			`<input type="range" min="${el.dataset.min}" max="${el.dataset.max}" step="${el.dataset.step}" aria-label="${el.dataset.label}">`;
		const range = el.querySelector('input');
		const value = el.querySelector('.value');
		const show = () => {
			value.textContent = el.dataset.format === 'distance' ? `${Math.round(Math.pow(10, settings[key]))} m` : el.dataset.format === 'impulse' ? formatImpulse(Math.pow(10, settings[key])) : key === 'previewSize' && model && model.data.size
				? `${(model.data.size[0] + (model.data.size[1] - model.data.size[0]) * settings[key]).toFixed(1)} m` : String(settings[key]);
		};
		range.value = settings[key];
		show();
		range.addEventListener('input', () => { settings[key] = +range.value; show(); saveSettings(); });
		if (key === 'distanceLog') range.addEventListener('input', () => setDistance(Math.pow(10, settings.distanceLog)));
		if (key === 'previewSize') range.addEventListener('change', () => model && rebuild());
		el.refresh = (move) => { if (move) range.value = settings[key]; show(); };
	});
	document.querySelectorAll('.branch-slider').forEach((el) => {
		const { key, i, label, min, max, step, unit = '' } = el.dataset;
		el.innerHTML = `<div class="head"><span>${label}</span><span class="value muted"></span></div><input type="range" min="${min}" max="${max}" step="${step}" aria-label="${label}">`;
		const range = el.querySelector('input');
		let before = null;
		el.refresh = (spec) => {
			const value = spec ? (i === undefined ? spec[key] : spec[key][i]) : 0;
			if (document.activeElement !== range || before === null) range.value = value;
			el.querySelector('.value').textContent = value + unit;
		};
		range.addEventListener('input', () => {
			if (!model || model.kind !== 'tree') return;
			before ||= snapshot();
			model.arrange();
			const pattern = model.data.small_branches;
			const value = i === undefined ? +range.value : pattern[key].map((v, n) => (n === +i ? +range.value : v));
			model.arrange({ [key]: value });
			selected = -1;
			rebuild();
		});
		range.addEventListener('change', () => { pushUndo(before); before = null; });
	});
	$('arrange').addEventListener('click', () => model && structural(() => { model.arrange(); return -1; }));
	document.querySelectorAll('#kind button').forEach((b) => b.addEventListener('click', () => setKind(b.dataset.kind)));
	$('prop-filter').addEventListener('input', fillPropSelect);
	$('prop').addEventListener('change', () => openProp(settings.kind, $('prop').value));
	$('add-entry').addEventListener('click', () => model && structural(() => model.addItem($('child-select').value)));
	$('dup-entry').addEventListener('click', () => isOwnItem() && structural(() => model.duplicateItem(selected)));
	$('remove-entry').addEventListener('click', () => isOwnItem() && structural(() => { model.removeItem(selected); return -1; }));
	$('lod-compare').addEventListener('change', (e) => { settings.compare = e.target.checked; saveSettings(); if (model) rebuild(true); });
	$('lod-size').addEventListener('change', () => editLodSize(parseFloat($('lod-size').value)));
	$('lod-add').addEventListener('click', addLod);
	$('lod-generate').addEventListener('click', regenerateLod);
	$('lod-remove').addEventListener('click', () => model.level > 0 && structural(() => { model.removeLod(model.level); settings.version = 0; return -1; }));
	$('open-entry').addEventListener('click', () => {
		if (!model || selected < 0 || model.kind !== 'building') return;
		openProp('structure', model.entries[selected].doc.data.entry_id);
	});
	document.querySelectorAll('.xyz-grid input[data-t]').forEach((inp) => inp.addEventListener('change', () => editTransform(inp.dataset.t, +inp.dataset.i, parseFloat(inp.value))));
	document.querySelectorAll('#gizmo-mode button').forEach((b) => b.addEventListener('click', () => setGizmoMode(b.dataset.mode)));
	$('show-visual').checked = settings.showVisual;
	$('show-physical').checked = settings.showPhysical;
	$('show-visual').addEventListener('change', (e) => { settings.showVisual = e.target.checked; view.setVisual(e.target.checked); saveSettings(); });
	$('show-physical').addEventListener('change', (e) => { settings.showPhysical = e.target.checked; view.showPhysical = e.target.checked; saveSettings(); });
	$('frame').addEventListener('click', frameProp);
	$('simulate').addEventListener('click', () => setRunning(!view.running));
	$('reset-physics').addEventListener('click', () => { setRunning(false); view.reset(); });
	document.querySelectorAll('#impulse-dir button').forEach((b) => b.addEventListener('click', () => setImpulseDir(b.dataset.dir)));
	['imp-x', 'imp-y', 'imp-z'].forEach((id, i) => {
		$(id).value = settings.impulseCustom[i];
		$(id).addEventListener('change', () => { settings.impulseCustom[i] = parseFloat($(id).value) || 0; saveSettings(); });
	});
	$('apply-impulse').addEventListener('click', () => push(selected >= 0 ? view.parts.filter((p) => p.entry === selected) : view.parts));
	$('size-min').addEventListener('change', () => editSize(0, parseFloat($('size-min').value)));
	$('size-max').addEventListener('change', () => editSize(1, parseFloat($('size-max').value)));
	$('tree-trunk').addEventListener('change', (e) => { treeChoice.trunk = model.choice.trunk = e.target.value; rebuild(); });
	$('tree-branch').addEventListener('change', (e) => { treeChoice.branch = model.choice.branch = e.target.value; rebuild(); });
	$('undo').addEventListener('click', undo);
	$('redo').addEventListener('click', redo);
	$('save').addEventListener('click', save);
	$('revert').addEventListener('click', () => {
		if (model && confirm(`Discard the unsaved changes to ${model.id}?`)) { const m = model; model = null; openProp(m.kind, m.id); }
	});
	setImpulseDir(settings.impulseDir);
}

function setGizmoMode(mode) {
	settings.gizmo = mode;
	saveSettings();
	if (gizmo) gizmo.setMode(mode);
	document.querySelectorAll('#gizmo-mode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
}

function setImpulseDir(dir) {
	settings.impulseDir = dir;
	saveSettings();
	document.querySelectorAll('#impulse-dir button').forEach((b) => b.classList.toggle('active', b.dataset.dir === dir));
	$('impulse-custom').style.display = dir === 'custom' ? '' : 'none';
}

function editSize(i, v) {
	if (!model || !model.data.size || !Number.isFinite(v)) return;
	const before = snapshot();
	const size = [...model.data.size];
	size[i] = v;
	if (size[0] > size[1]) size[1 - i] = v;
	model.data.size = size;
	pushUndo(before);
	document.querySelector('.slider[data-key="previewSize"]').refresh();
	rebuild();
}

// ---------------------------------------------------------------------------------------------- scene

function initScene() {
	store = initThreeScene($('viewport'), 1, true);
	const { scene, camera, renderer } = store;
	scene.background = new Color(0x1b2433);
	const hemi = new HemisphereLight(0xdde6ff, 0x30343c, 2.2);
	const sun = new DirectionalLight(0xffffff, 2.5);
	sun.position.set(-60, 120, 40);
	addToScene(hemi);
	addToScene(sun);
	addToScene(new GridHelper(400, 80, 0x5b6b85, 0x2c3647));
	new DebugLines();

	const cam = settings.camera;
	camera.position.copy(cam ? new Vector3().fromArray(cam.position) : new Vector3(60, 40, 60));
	controls = new OrbitControls(camera, renderer.domElement);
	controls.target.copy(cam ? new Vector3().fromArray(cam.target) : new Vector3(0, 5, 0));
	controls.enableDamping = true;
	controls.zoomToCursor = true;
	controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
	controls.update();

	gizmo = new TransformControls(camera, renderer.domElement);
	gizmo.setMode(settings.gizmo);
	gizmo.setSize(0.9);
	addToScene(gizmo.getHelper());
	addToScene(proxy);
	gizmo.addEventListener('dragging-changed', (e) => {
		controls.enabled = !e.value;
		if (e.value) {
			dragBefore = snapshot();
			setRunning(false);
		} else {
			proxyToEntry();
			view.reset(); // bodies at the new placement
			pushUndo(dragBefore);
			dragBefore = null;
			updatePanel();
		}
	});
	gizmo.addEventListener('objectChange', () => {
		proxyToEntry();
		view.relayout();
	});

	const canvas = renderer.domElement;
	let downAt = null;
	canvas.addEventListener('pointerdown', (e) => {
		downAt = e.button === 0 && !gizmo.dragging && gizmo.axis === null ? { x: e.clientX, y: e.clientY, shift: e.shiftKey } : null;
	});
	canvas.addEventListener('pointerup', (e) => {
		if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4 || !model) return; // a drag orbits
		const r = canvas.getBoundingClientRect();
		pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
		raycaster.setFromCamera(pointer, camera);
		const hit = view.pick(raycaster.ray);
		if (downAt.shift) {
			if (hit) push([hit.part], hit.point);
			return;
		}
		if (model.kind !== 'plant') select(hit ? hit.part.entry : -1); // the list selects a plant's one model
	});
	window.addEventListener('keydown', (e) => {
		if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
		if (e.ctrlKey || e.metaKey) {
			if (e.key === 'z' && !e.shiftKey) { undo(); e.preventDefault(); }
			else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) { redo(); e.preventDefault(); }
			else if (e.key === 's') { save(); e.preventDefault(); }
			return;
		}
		if (e.key === 'w') setGizmoMode('translate');
		else if (e.key === 'e') setGizmoMode('rotate');
		else if (e.key === 'r') setGizmoMode('scale');
		else if (e.key === ' ') { setRunning(!view.running); e.preventDefault(); }
		else if ((e.key === 'Delete' || e.key === 'Backspace') && isOwnItem()) structural(() => { model.removeItem(selected); return -1; });
		else if (e.key === 'Escape') select(-1);
	});
	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});
}

function startLoop() {
	const timer = new Timer();
	const frame = getFrame();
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

		if (view.running) window.AmmoAPI.updatePhysicsSimulation(frame.tpf);
		view.syncVisuals();
		view.draw(selected);
		controls.update();
		if (model) followCamera();

		infoClock += frame.tpf;
		if (infoClock > 0.5) {
			infoClock = 0;
			settings.camera = { position: store.camera.position.toArray(), target: controls.target.toArray() };
			saveSettings();
		}

		updateCamera();
		requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		updateSceneMatrixWorld();
	}
	tick();
}

window.addEventListener('beforeunload', (e) => {
	if (pendingFiles().length) { e.preventDefault(); e.returnValue = ''; }
});

// ---------------------------------------------------------------------------------------------- boot

loadSettings();
buildSidebar();

startEngine({
	setState: setLoadState,
	onReady() {
		initScene();
		startLoop();
		view.createGround();
		setGizmoMode(settings.gizmo);
		view.setVisual(settings.showVisual);
		view.showPhysical = settings.showPhysical;
		setKind(settings.kind);
		followGame({ update: follow, unsaved: () => pendingFiles().length > 0, view: () => ({ selected }), isBusy: () => saving });
	},
});
