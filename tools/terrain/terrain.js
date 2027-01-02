// Terrain: the game world (environment, terrain, ocean, plants, forests, buildings) with switches for each part,
// brushes that shape the terrain heights (raise, lower, flatten, smooth) and save them as the Float32 height grid, and
// a ground painter for the ground map (biome, vegetation, paved) that decides the ground texture, plants and forests,
// road splines and axis-aligned surfaces (runways with their markings, aprons) paved and graded into the terrain, and the
// areas of sites and kinds of land (areaEditor.js). Sculpt and Paint edit base layers; the terrain the game loads is
// base + roads (terrainLayers.js).
//
// The world is started the way a scenario with terrain starts it (GameScenario): initEnvironment, shadows,
// initWorldTerrain, then activateSites. Sites activate from low-frequency camera callbacks, which in the game come
// from PlayerCamera; here the tool sends them as the camera moves.

import { MOUSE, Quaternion, Raycaster, Timer, Vector2, Vector3 } from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { startEngine } from '../../client/js/startup/Engine.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { ThreeShadows } from '../../client/js/3d/three/fx/ThreeShadows.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { loadBatchGeometry } from '../../client/js/3d/three/assets/BatchGeometries.js';
import { initWorldTerrain } from '../../client/js/game/world/WorldTerrain.js';
import { activateSites } from '../../client/js/game/world/sites/SiteSystem.js';
import { notifyLowFrequencySpatial } from '../../client/js/game/player/PlayerCamera.js';
import { getTerrainEditAccess } from '../../client/js/3d/three/terrain/TerrainEditing.js';
import { setTerrainDataset, setTerrainGridSource } from '../../client/js/3d/three/terrain/TerrainInstances.js';
import { docPath, fetchDoc, filePath, listDocIds, loadIndex, postContent, writeContent } from '../shared/contentClient.js';
import { TerrainBrush } from './terrainBrush.js';
import { GroundPainter, LAYERS, describeValue } from './groundPainter.js';
import { TerrainLayers, basePathFor } from './terrainLayers.js';
import { RoadEditor } from './roadEditor.js';
import { ROAD_DEFAULTS, sampleRoad } from './roads.js';
import { SurfaceEditor } from './surfaceEditor.js';
import { SiteEditor } from './siteEditor.js';
import { SITE_DEFAULTS } from './sites.js';
import { AreaEditor, textOf, written } from './areaEditor.js';
import { AreaPanel } from './areaPanel.js';
import { suggestOutline } from './areaOutline.js';
import { OceanEditor } from './oceanEditor.js';
import { askConflict, keptView, placeOf, setPlace } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { WorldMapUpdate } from './worldMapUpdate.js';
import { ROAD_TYPES, SURFACE_TYPES, designatorsOf, endNames, surfaceAxis } from './surfaces.js';
import {
	initEnvironment, initThreeScene, requestFrameRender
} from '../../client/js/3d/three/ThreeAPI.js';
import {
	getEnvironment, getScene, getSetup, updateCamera, updateSceneMatrixWorld, worldSystems
} from '../../client/js/3d/three/ThreeContext.js';

// The terrain edited: the world:Terrain dataset of a world instance (resolveTerrain, from #world=&instance=; a hash,
// since the static server serves paths without query strings). Its roads
// document holds the roads, runway surfaces and sites; the tool works in the dataset's local frame.
let ROADS_DOC = 'terrain_roads_w01_20';
let ROADS_DOC_PATH = 'data/json/assets/world/terrain/terrain_roads_w01_20.json'; // when the index does not list it yet
const DEFAULT_WORLD = 'world_main';
// The tool edits the whole height grid: the terrain loads it from the .r32 (the game streams the chunk files cut from it).
setTerrainGridSource(true);
const selection = { world: null, instance: null, terrain: null };

/** The world instance to edit (URL #world=&instance=, default the world's first) and its dataset's documents. */
async function resolveTerrain() {
	const params = new URLSearchParams(location.hash.slice(1));
	const worldId = params.get('world') || DEFAULT_WORLD;
	let world = null;
	try { world = (await fetchDoc(worldId)).doc.data; } catch (e) { /* no world: the default terrain */ }
	const list = world ? world.terrains : [];
	const inst = list.find((t) => t.id === params.get('instance')) || list[0] || null;
	const terrainId = inst ? inst.terrain : 'terrain_w01_20';
	let terrain = null;
	try { terrain = (await fetchDoc(terrainId)).doc.data; } catch (e) { /* default */ }
	Object.assign(selection, { world, worldId, instance: inst, terrain, terrainId });
	if (terrain) {
		setTerrainDataset(terrain.heights, terrain.ground, terrain.forest);
		if (terrain.roads) {
			ROADS_DOC = terrain.roads;
			ROADS_DOC_PATH = docPath(terrain.roads) || `data/json/assets/world/terrain/${terrain.roads}.json`;
		}
	}
	buildTerrainSelect();
}

/** The world's terrain instances; picking one reloads the tool on it (the terrain is loaded once per page). */
function buildTerrainSelect() {
	const select = document.getElementById('terrain-select');
	const info = document.getElementById('terrain-select-info');
	const { world, worldId, instance, terrainId } = selection;
	const list = world ? world.terrains : [];
	select.innerHTML = list.map((t) => `<option value="${t.id}" ${instance && t.id === instance.id ? 'selected' : ''}>${t.label || t.id} · ${t.terrain}</option>`).join('')
		|| `<option>${terrainId}</option>`;
	select.disabled = list.length < 2;
	select.onchange = () => {
		const params = new URLSearchParams({ world: worldId, instance: select.value });
		location.hash = params.toString();
		location.reload(); // the unsaved-changes prompt (beforeunload) still applies
	};
	if (instance) {
		const shared = list.filter((t) => t.terrain === instance.terrain).length;
		info.textContent = `${worldId}: origin ${instance.origin[0] / 1000} km, ${instance.origin[1] / 1000} km. Edits the dataset ${terrainId}` +
			(shared > 1 ? `, shared with ${shared - 1} other instance${shared > 2 ? 's' : ''}.` : '.') + ' Coordinates here are the terrain\'s own (local).';
	} else {
		info.textContent = `No world ${worldId}: editing ${terrainId}.`;
	}
}
const TABS = ['sculpt', 'paint', 'roads', 'areas', 'ocean', 'settings'];

const STATE_KEY = 'skrot.terrain.state';
const SCULPT_MODES = ['raise', 'lower', 'flatten', 'smooth'];
const START = { terrain: 'terrain_w01_20', target: new Vector3(1402, 41, 3565), camera: new Vector3(900, 700, 2700) }; // the game's start area

const settings = {
	tab: 'settings', // 'sculpt' | 'paint' | 'roads' | 'settings'
	sculptMode: 'raise', // the sculpt brush the Sculpt tab uses
	mode: 'off', // derived from the tab: a sculpt mode, 'paint', 'roads' or 'off'
	radius: 150,
	strength: 40,
	hardness: 0.5,
	groundLayer: 'vegetation',
	groundValues: { biome: 160, vegetation: 200, paved: 0 },
	groundValue: 200,
	groundSize: 48, // texels
	groundShape: 'round',
	groundCore: 0.5,
	groundFlow: 15, // %
	groundNoise: 0,
	roadWidth: ROAD_DEFAULTS.width, // shown for the selected road; with none selected, the next road's settings
	roadShoulder: ROAD_DEFAULTS.shoulder,
	roadPaved: ROAD_DEFAULTS.paved,
	roadBank: ROAD_DEFAULTS.bank,
	roadGrade: ROAD_DEFAULTS.grade,
	roadsSub: 'roads', // Surfaces tab: 'roads' | 'runways' | 'sites'
	surfaceType: 'runway', // type of the next surface
	surfShoulder: 3, // shown for the selected surface
	surfBank: 40,
	surfSmooth: 60,
	surfStrength: 1,
	siteMargin: 8, // shown for the selected site
	siteBank: 15,
	autoSave: false,
	updateMap: true, // after a save
	autoSaveDelay: 20, // s after the last edit
	toggles: {},
	camera: null,
};

function loadSettings() {
	let saved = {};
	try { saved = JSON.parse(localStorage.getItem(STATE_KEY) || '{}') || {}; } catch (e) { /* defaults */ }
	Object.assign(settings, saved);
	if (!saved.tab) {
		// Saved before the tabs: take the tab from the mode.
		settings.tab = settings.mode === 'paint' ? 'paint' : SCULPT_MODES.includes(settings.mode) ? 'sculpt' : 'settings';
	}
	if (SCULPT_MODES.includes(settings.mode)) settings.sculptMode = settings.mode;
	if (!SCULPT_MODES.includes(settings.sculptMode)) settings.sculptMode = 'raise';
	if (!TABS.includes(settings.tab)) settings.tab = 'settings';
	settings.roadsSub = { splines: 'roads', surfaces: 'runways' }[settings.roadsSub] || settings.roadsSub; // before the rename
	if (!['roads', 'runways', 'sites'].includes(settings.roadsSub)) settings.roadsSub = 'roads';
}
function saveSettings() {
	try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------------------------- world switches

const batches = {}; // batch file -> AssetBatchGeometry (subscribed once)
function batchMesh(name) {
	if (!(name in batches)) {
		batches[name] = null;
		loadBatchGeometry(name, (bg) => { batches[name] = bg; });
	}
	return batches[name] ? batches[name].call.getBatchedMesh() : null;
}

const saved = {}; // scene properties put back when a switch turns on again
function sceneProperty(key, on) {
	const scene = getScene();
	if (!on) {
		if (scene[key] !== null && scene[key] !== undefined) saved[key] = scene[key];
		scene[key] = null;
	} else if (saved[key] !== undefined && (scene[key] === null || scene[key] === undefined)) {
		scene[key] = saved[key];
	}
}

const world = () => getEnvironment()?.world;
const systems = () => worldSystems;
const terrainMeshes = () => getTerrainEditAccess()?.meshes || {};
const setVisible = (obj, on) => { if (obj) obj.visible = on; };

const TOGGLES = [
	{ group: 'Environment' },
	{ key: 'sky', label: 'Sky', apply: (on) => { sceneProperty('backgroundNode', on); sceneProperty('background', on); } },
	{ key: 'envLight', label: 'Sky reflections and light', apply: (on) => { sceneProperty('environmentNode', on); sceneProperty('environment', on); } },
	{ key: 'sun', label: 'Sun', apply: (on) => setVisible(world()?.sun, on) },
	{ key: 'ambient', label: 'Ambient light', apply: (on) => setVisible(world()?.ambient, on) },
	{ key: 'fog', label: 'Fog', apply: (on) => sceneProperty('fog', on) },
	{ key: 'clouds', label: 'Clouds', apply: (on) => systems().clouds?.call.setVisible(on) },
	{ key: 'ocean', label: 'Ocean', apply: (on) => systems().ocean?.call.setVisible(on) },
	{ group: 'Ground' },
	{ key: 'terrain', label: 'Terrain', apply: (on) => setVisible(terrainMeshes().terrain, on) },
	{ key: 'shadowPlane', label: 'Terrain shadow plane', apply: (on) => setVisible(terrainMeshes().shadow, on) },
	{ key: 'vegetation', label: 'Plants', apply: (on) => setVisible(batchMesh('batch_vegetation'), on) },
	{ key: 'forests', label: 'Forests', apply: (on) => ['batch_trees_leafy', 'batch_trees_palm'].forEach((name) => setVisible(batchMesh(name), on)) },
	{ key: 'buildings', label: 'Buildings', apply: (on) => setVisible(batchMesh('batch_structure_shapes'), on) },
];

function isOn(key) {
	return settings.toggles[key] !== false;
}

/** Re-applied regularly: several parts appear later (streamed, loaded) or are rebuilt on hot reload. */
function applyToggles() {
	if (!getScene()) return;
	for (const t of TOGGLES) if (t.key) t.apply(isOn(t.key));
}

function buildToggles() {
	const box = document.getElementById('world-toggles');
	for (const t of TOGGLES) {
		if (t.group) {
			const h = document.createElement('div');
			h.className = 'toggle-group';
			h.textContent = t.group;
			box.appendChild(h);
			continue;
		}
		const label = document.createElement('label');
		label.className = 'check';
		label.innerHTML = `<input type="checkbox"> ${t.label}`;
		const input = label.querySelector('input');
		input.checked = isOn(t.key);
		input.addEventListener('change', () => {
			settings.toggles[t.key] = input.checked;
			saveSettings();
			applyToggles();
		});
		box.appendChild(label);
	}
}

// ---------------------------------------------------------------------------------------------- brush

let brush = null;
let painter = null;
let layers = null; // TerrainLayers: base heights / ground + roads -> the live terrain
let roadEditor = null;
let surfaceEditor = null;
let siteEditor = null;
let oceanEditor = null;
let areaEditor = null;
let areaPanel = null;
let controls = null;
const history = { undo: [], redo: [] }; // {tool, stroke}: sculpt and paint strokes in one history
let store = null;
const pointer = new Vector2();
let pointerInside = false;
let painting = false;
let hoverPoint = null;
const raycaster = new Raycaster();

/** Switch the sidebar tab; the tab decides what the mouse does. */
function setTab(tab) {
	settings.tab = tab;
	document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
	document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.tab === tab));
	setMode(tab === 'sculpt' ? settings.sculptMode : tab === 'paint' ? 'paint' : tab === 'roads' || tab === 'areas' ? tab : 'off'); // ocean, settings: navigate
}

function setMode(mode) {
	settings.mode = mode;
	if (SCULPT_MODES.includes(mode)) settings.sculptMode = mode;
	saveSettings();
	document.querySelectorAll('#brush-mode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.sculptMode));
	document.getElementById('viewport').classList.toggle('painting', mode !== 'off');
	if (controls) {
		// Orbit (around the point under the cursor) and zoom are done here; OrbitControls only pans.
		controls.mouseButtons = mode === 'off'
			? { LEFT: null, MIDDLE: null, RIGHT: MOUSE.PAN }
			: { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: null };
	}
	if (brush && SCULPT_MODES.includes(mode)) brush.mode = mode;
}

/** The tool the current mode paints with. */
function activeTool() {
	if (settings.mode === 'paint') return painter;
	return SCULPT_MODES.includes(settings.mode) ? brush : null;
}

/** Push an undo entry (null strokes are ignored). */
let lastEdit = 0; // performance.now() of the last edit (auto-save waits for a quiet period after it)
let autoSaveBlocked = false; // a failed auto-save waits for the next edit

function noteEdit() {
	lastEdit = performance.now();
	autoSaveBlocked = false;
}

function pushHistory(tool, stroke) {
	if (!stroke) return;
	noteEdit();
	history.undo.push({ tool, stroke });
	if (history.undo.length > 60) history.undo.shift();
	history.redo.length = 0;
	updateUndoButtons();
}

/** Push a road edit made outside the viewport (panel buttons): before = roadEditor.snapshot() taken before it. */
function pushRoadEdit(before) {
	if (before && JSON.stringify(before.roads) !== JSON.stringify(roadEditor.roads)) pushHistory(roadEditor, before);
	else updateUndoButtons();
}

/** Push a surface edit made from the panel: before = surfaceEditor.snapshot() taken before it. */
function pushSurfaceEdit(before) {
	if (before && JSON.stringify(before.surfaces) !== JSON.stringify(surfaceEditor.surfaces)) pushHistory(surfaceEditor, before);
	else updateUndoButtons();
}

function undo() {
	const entry = history.undo.pop();
	if (!entry) return;
	entry.tool.swap(entry.stroke);
	if (layers) layers.update(0, true);
	noteEdit();
	history.redo.push(entry);
	updateUndoButtons();
}

function redo() {
	const entry = history.redo.pop();
	if (!entry) return;
	entry.tool.swap(entry.stroke);
	if (layers) layers.update(0, true);
	noteEdit();
	history.undo.push(entry);
	updateUndoButtons();
}

function pickUnderPointer() {
	if (!brush) return null;
	raycaster.setFromCamera(pointer, store.camera);
	return brush.pick(raycaster.ray.origin, raycaster.ray.direction);
}

function updateUndoButtons() {
	document.getElementById('undo').disabled = history.undo.length === 0;
	document.getElementById('redo').disabled = history.redo.length === 0;
	const pending = unsaved();
	const save = document.getElementById('save');
	save.disabled = pending.length === 0 || saving;
	document.getElementById('revert').disabled = pending.length === 0 || saving;
	save.textContent = pending.length ? 'Save *' : 'Save';
	save.title = (pending.length ? `Writes: ${pending.join(', ')}` : 'Nothing differs from the files on disk') +
		(settings.autoSave ? ` · auto-save ${settings.autoSaveDelay} s after the last edit` : '');
	document.getElementById('pending-info').textContent = pending.length ? `Unsaved: ${pending.join(', ')}` : '';
}

/** The roads document's design data as the editors hold it (as it would be written). */
function currentRoadsData() {
	return JSON.parse(JSON.stringify({
		roads: roadEditor.roads.map((r) => ({ ...r, name: r.name || undefined })),
		surfaces: surfaceEditor.surfaces.map((x) => ({ ...x, name: x.name || undefined })),
		sites: siteEditor.configs,
	}));
}

/**
 * The files a save would write, from what actually differs from disk (not from which tools were used):
 * {baseHeights, heights, baseGround, ground, roads}. Without a base file yet, the base is written along with the
 * runtime file the first time that changes, so the hand-made terrain is kept.
 */
function savePlan() {
	const areas = !!areaEditor && areaEditor.changed().length > 0;
	if (!layers || !roadEditor || !surfaceEditor || !siteEditor) return { baseHeights: false, heights: false, baseGround: false, ground: false, roads: false, areas, ocean: !!(oceanEditor && oceanEditor.dirty) };
	const c = layers.changes();
	const roads = roadsOnDisk === null
		? currentRoadsData().roads.length + currentRoadsData().surfaces.length + currentRoadsData().sites.length > 0
		: roadsKey(currentRoadsData()) !== roadsOnDisk;
	return {
		baseHeights: c.baseHeights || (c.heights && !layers.hasBaseHeights),
		heights: c.heights,
		baseGround: !!layers.ground && (c.baseGround || (c.ground && !layers.hasBaseGround)),
		ground: !!layers.ground && c.ground,
		roads,
		areas,
		ocean: !!(oceanEditor && oceanEditor.dirty),
	};
}

const PLAN_LABELS = { baseHeights: 'base heights', heights: 'heights', baseGround: 'base ground map', ground: 'ground map', roads: 'roads document', areas: 'areas', ocean: 'ocean document' };

/** The files with unsaved changes, by name. */
function unsaved() {
	const plan = savePlan();
	return Object.keys(PLAN_LABELS).filter((k) => plan[k]).map((k) => PLAN_LABELS[k]);
}

/** Whether a new start would lose work. The final heights and ground map follow from the rest: it makes them again. */
function hasEdits() {
	const plan = savePlan();
	return ['baseHeights', 'baseGround'].some((kind) => layers && layers.changes()[kind]) || plan.roads || plan.areas || plan.ocean;
}

function bindPointer(canvas) {
	canvas.addEventListener('pointermove', (e) => {
		const r = canvas.getBoundingClientRect();
		pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
		pointerInside = true;
	});
	canvas.addEventListener('pointerleave', () => { pointerInside = false; });
	canvas.addEventListener('pointerdown', (e) => {
		if (settings.mode === 'areas') {
			if (!areaEditor || e.button !== 0) return;
			const r = canvas.getBoundingClientRect();
			if (areaEditor.down(e.clientX - r.left, e.clientY - r.top, pickUnderPointer(), { shift: e.shiftKey, alt: e.altKey })) {
				painting = areaEditor;
				canvas.setPointerCapture(e.pointerId);
			}
			return;
		}
		if (settings.mode === 'roads' && siteEditor && settings.roadsSub === 'sites' && e.button === 0) {
			const hit = pickUnderPointer();
			if (hit) siteEditor.select(siteEditor.siteAt(hit));
			return;
		}
		if (settings.mode === 'roads' && surfaceEditor && settings.roadsSub === 'runways' && e.button === 0) {
			const hit = pickUnderPointer();
			if (surfaceEditor.down(hit, hit ? store.camera.position.distanceTo(hit) : 0)) {
				painting = surfaceEditor;
				canvas.setPointerCapture(e.pointerId);
			}
			return;
		}
		if (settings.mode === 'roads' && roadEditor && e.button === 0) {
			const r = canvas.getBoundingClientRect();
			const dragging = roadEditor.down(e.clientX - r.left, e.clientY - r.top, pickUnderPointer(), { shift: e.shiftKey, alt: e.altKey });
			if (dragging) {
				painting = roadEditor;
				canvas.setPointerCapture(e.pointerId);
			} else {
				pushHistory(roadEditor, roadEditor.up());
				layers.update(0, true);
			}
			return;
		}
		const tool = activeTool();
		if (e.button !== 0 || !tool) return;
		const hit = pickUnderPointer();
		if (!hit) return;
		if (tool === painter && e.altKey) {
			const v = painter.sample(hit);
			if (v !== null) setGroundValue(v);
			return;
		}
		tool.beginStroke(hit);
		painting = tool;
		canvas.setPointerCapture(e.pointerId);
	});
	const stop = () => {
		if (!painting) return;
		const tool = painting;
		painting = false;
		if (tool === areaEditor) { areaEditor.up(); return; }
		if (tool === roadEditor || tool === surfaceEditor) {
			pushHistory(tool, tool.up());
			layers.update(0, true);
			return;
		}
		pushHistory(tool, tool.endStroke());
		updateUndoButtons();
	};
	canvas.addEventListener('pointerup', stop);
	canvas.addEventListener('pointercancel', stop);
	canvas.addEventListener('dblclick', () => {
		if (areaEditor && areaEditor.drawing) return; // two corners quickly after each other
		const hit = pickUnderPointer();
		if (!hit) return;
		const delta = hit.clone().sub(controls.target);
		controls.target.add(delta);
		store.camera.position.add(delta);
	});
	window.addEventListener('keydown', (e) => {
		const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox';
		if (settings.mode === 'areas' && areaEditor && !typing && !painting && areaKey(e.key)) { e.preventDefault(); return; }
		if (settings.mode === 'roads' && roadEditor && !typing && !painting) {
			if (settings.roadsSub === 'runways' && surfaceEditor) {
				if (e.key === 'Delete' || e.key === 'Backspace') {
					const before = surfaceEditor.snapshot();
					if (surfaceEditor.deleteSelected()) { pushSurfaceEdit(before); layers.update(0, true); }
					e.preventDefault();
					return;
				}
				if (e.key === 'Escape') { surfaceEditor.select(-1); return; }
			} else if (e.key === 'Delete' || e.key === 'Backspace') {
				const before = roadEditor.snapshot();
				if (roadEditor.deleteNode()) { pushRoadEdit(before); layers.update(0, true); }
				e.preventDefault();
				return;
			}
			if (e.key === 'Escape') { roadEditor.newRoad(); return; }
		}
		if (!(e.ctrlKey || e.metaKey) || typing) return;
		if (e.key === 'z' && !e.shiftKey) { undo(); e.preventDefault(); }
		else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) { redo(); e.preventDefault(); }
	});
}

// ---------------------------------------------------------------------------------------------- camera

// Orbit: rotate the camera around the ground point under the cursor when the drag starts (the camera's view
// direction turns with it, so that point stays put on screen). Yaw turns around the world up axis, pitch around the
// camera's right axis. OrbitControls' target is kept on the view ray so its update agrees with the new view.
// Zoom: scale the camera's distance to the point under the cursor (the view direction does not change).

const UP = new Vector3(0, 1, 0);
const orbit = { active: false, pivot: new Vector3(), x: 0, y: 0, pointerId: -1 };
const camTmp = { fwd: new Vector3(), right: new Vector3(), offset: new Vector3(), q: new Quaternion(), qp: new Quaternion() };

function orbitButton() {
	return settings.mode === 'off' ? 0 : 2; // left in Settings, right while a tool is active
}

function setPointerFromEvent(canvas, e) {
	const r = canvas.getBoundingClientRect();
	pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
}

/** Rotate the camera around pivot by yaw (around world up) and pitch (around the camera's right axis), radians. */
function orbitAround(pivot, yaw, pitch) {
	const cam = store.camera;
	const { fwd, right, offset, q, qp } = camTmp;
	cam.getWorldDirection(fwd);
	const current = Math.asin(MATH.clamp(fwd.y, -1, 1));
	pitch = MATH.clamp(current + pitch, -1.5, 1.2) - current; // no flipping over the top
	right.crossVectors(fwd, UP).normalize();
	qp.setFromAxisAngle(right, pitch);
	q.setFromAxisAngle(UP, yaw).multiply(qp);
	offset.subVectors(cam.position, pivot).applyQuaternion(q);
	cam.position.copy(pivot).add(offset);
	fwd.applyQuaternion(q);
	controls.target.copy(cam.position).addScaledVector(fwd, Math.max(1, offset.length()));
	cam.lookAt(controls.target);
}

/** Zoom by factor (< 1 closer) toward the ground point under the cursor. */
function zoomToward(factor) {
	const cam = store.camera;
	const hit = pickUnderPointer();
	if (hit) {
		const dist = cam.position.distanceTo(hit);
		factor = Math.max(factor, 3 / Math.max(dist, 3)); // stop a few metres short of the ground
		cam.position.sub(hit).multiplyScalar(factor).add(hit);
		controls.target.sub(hit).multiplyScalar(factor).add(hit);
		return;
	}
	// Over the sky: move along the cursor ray by the same share of the distance to the target.
	raycaster.setFromCamera(pointer, cam);
	const step = cam.position.distanceTo(controls.target) * (1 - factor);
	cam.position.addScaledVector(raycaster.ray.direction, step);
	controls.target.addScaledVector(raycaster.ray.direction, step);
}

function bindCamera(canvas) {
	canvas.addEventListener('pointerdown', (e) => {
		if (e.button !== orbitButton() || orbit.active) return;
		setPointerFromEvent(canvas, e);
		const hit = pickUnderPointer();
		orbit.pivot.copy(hit || controls.target);
		orbit.active = true;
		orbit.x = e.clientX;
		orbit.y = e.clientY;
		orbit.pointerId = e.pointerId;
		canvas.setPointerCapture(e.pointerId);
	});
	canvas.addEventListener('pointermove', (e) => {
		if (!orbit.active || e.pointerId !== orbit.pointerId) return;
		const k = (2 * Math.PI) / canvas.clientHeight;
		orbitAround(orbit.pivot, -(e.clientX - orbit.x) * k, -(e.clientY - orbit.y) * k);
		orbit.x = e.clientX;
		orbit.y = e.clientY;
	});
	const end = (e) => {
		if (orbit.active && e.pointerId === orbit.pointerId) orbit.active = false;
	};
	canvas.addEventListener('pointerup', end);
	canvas.addEventListener('pointercancel', end);
	canvas.addEventListener('contextmenu', (e) => e.preventDefault());
	canvas.addEventListener('wheel', (e) => {
		e.preventDefault();
		setPointerFromEvent(canvas, e);
		const delta = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
		zoomToward(Math.pow(1.0015, MATH.clamp(delta, -300, 300)));
	}, { passive: false });
}

const lineEvt = { from: new Vector3(), to: new Vector3(), color: 'YELLOW' };

function drawGroundCursor(point, color) {
	const texel = painter.ground.texelSize;
	const line = (x0, z0, x1, z1, c) => {
		lineEvt.from.set(x0, brush.heightAt(x0, z0) + 1, z0);
		lineEvt.to.set(x1, brush.heightAt(x1, z1) + 1, z1);
		lineEvt.color = c;
		evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt);
	};
	const outline = (half, c) => {
		if (settings.groundShape === 'square' || settings.groundSize <= 1) {
			// Square brushes and the single texel: outline whole texels around the brush centre.
			const o = painter.ground.origin || 0;
			const cx = settings.groundSize <= 1 ? o + (Math.floor((point.x - o) / texel) + 0.5) * texel : point.x;
			const cz = settings.groundSize <= 1 ? o + (Math.floor((point.z - o) / texel) + 0.5) * texel : point.z;
			const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]];
			for (let i = 0; i < 4; i++) {
				const [ax, az] = corners[i], [bx, bz] = corners[i + 1];
				const steps = Math.max(1, Math.ceil(half * 2 / (texel * 4)));
				for (let k = 0; k < steps; k++) {
					const t0 = k / steps, t1 = (k + 1) / steps;
					line(cx + half * (ax + (bx - ax) * t0), cz + half * (az + (bz - az) * t0), cx + half * (ax + (bx - ax) * t1), cz + half * (az + (bz - az) * t1), c);
				}
			}
		} else {
			const segments = 64;
			for (let i = 0; i < segments; i++) {
				const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
				line(point.x + Math.cos(a0) * half, point.z + Math.sin(a0) * half, point.x + Math.cos(a1) * half, point.z + Math.sin(a1) * half, c);
			}
		}
	};
	const half = settings.groundSize <= 1 ? texel / 2 : painter.worldRadius;
	outline(half, color);
	if (settings.groundSize > 2 && settings.groundCore > 0.02 && settings.groundCore < 0.98) outline(half * settings.groundCore, 'GREY');
}

function drawBrushCursor(point) {
	const segments = 64;
	const paintColors = { biome: 'ORANGE', vegetation: 'GREEN', paved: 'CYAN' };
	const color = settings.mode === 'paint' ? paintColors[settings.groundLayer] : painting ? 'ORANGE' : 'YELLOW';
	if (settings.mode === 'paint' && painter) {
		drawGroundCursor(point, color);
		return;
	}
	if (settings.mode === 'roads' && settings.roadsSub === 'runways' && layers && layers.ground) {
		const t = layers.ground.texelSize, o = layers.groundOrigin;
		const x0 = o + Math.floor((point.x - o) / t) * t, z0 = o + Math.floor((point.z - o) / t) * t;
		const corners = [[x0, z0], [x0 + t, z0], [x0 + t, z0 + t], [x0, z0 + t], [x0, z0]];
		for (let i = 0; i < 4; i++) {
			const [ax, az] = corners[i], [bx, bz] = corners[i + 1];
			lineEvt.from.set(ax, brush.heightAt(ax, az) + 1, az);
			lineEvt.to.set(bx, brush.heightAt(bx, bz) + 1, bz);
			lineEvt.color = 'WHITE';
			evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt);
		}
		return;
	}
	if (settings.mode === 'roads' || settings.mode === 'areas') {
		const dist = store.camera.position.distanceTo(point);
		evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, { pos: point, color: 'WHITE', size: Math.max(1, dist * 0.006) });
		return;
	}
	const rings = settings.hardness > 0.02 && settings.hardness < 0.98 ? [1, settings.hardness] : [1];
	for (const scale of rings) {
		const r = settings.radius * scale;
		for (let i = 0; i < segments; i++) {
			const a0 = (i / segments) * Math.PI * 2;
			const a1 = ((i + 1) / segments) * Math.PI * 2;
			const x0 = point.x + Math.cos(a0) * r, z0 = point.z + Math.sin(a0) * r;
			const x1 = point.x + Math.cos(a1) * r, z1 = point.z + Math.sin(a1) * r;
			lineEvt.from.set(x0, brush.heightAt(x0, z0) + 1, z0);
			lineEvt.to.set(x1, brush.heightAt(x1, z1) + 1, z1);
			lineEvt.color = scale === 1 ? color : 'GREY';
			evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt);
		}
	}
	lineEvt.from.copy(point);
	lineEvt.to.copy(point).y += Math.max(5, settings.radius * 0.15);
	lineEvt.color = color;
	evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt);
}

// ---------------------------------------------------------------------------------------------- areas

/** An area edit as one undo step. */
function areaEdit(fn) {
	const before = areaEditor.snapshot();
	fn();
	pushAreaEdit(before);
}

function pushAreaEdit(before) {
	if (AreaEditor.key(before) !== AreaEditor.key(areaEditor.snapshot())) pushHistory(areaEditor, before);
	else updateUndoButtons();
}

/** A key in the Areas tab. Returns true when it did something. */
function areaKey(key) {
	const back = key === 'Delete' || key === 'Backspace';
	if (areaEditor.drawing) {
		if (key === 'Enter') areaEditor.finishDrawing();
		else if (key === 'Escape') areaEditor.stopDrawing();
		else if (back) areaEditor.drawing.pop();
		else return false;
		areaPanel.update();
		return true;
	}
	if (back) areaEdit(() => areaEditor.removeCorner());
	else if (key === 'Escape') areaEditor.select(null);
	else return false;
	return true;
}

/** The documents of the sites, and the terrain's areas (a new document when it has none). */
async function loadAreas() {
	const ids = await listDocIds((id) => id.startsWith('site_'));
	const docs = await Promise.all(ids.map((id) => fetchDoc(id).catch(() => null)));
	const sites = docs.filter((d) => d && d.doc._meta.$schema === 'urn:skrot:world:Site' && d.doc.data.terrain === selection.terrainId);
	const id = selection.terrain?.areas || `terrain_areas_${selection.terrainId.replace(/^terrain_/, '')}`;
	let terrain = null;
	if (docPath(id)) terrain = await fetchDoc(id);
	terrain = terrain || {
		isNew: true,
		path: ROADS_DOC_PATH.replace(/[^/]+$/, `${id}.json`),
		doc: { _meta: { $schema: 'urn:skrot:world:TerrainAreas', lineage: { author: 'skrot', createdAt: new Date().toISOString() }, status: 'DRAFT' }, data: { id, areas: [] } },
	};
	let queued = false;
	const queueUpdate = () => { // drags change the areas every frame
		if (queued) return;
		queued = true;
		requestAnimationFrame(() => { queued = false; areaPanel.update(); updateUndoButtons(); });
	};
	areaEditor = new AreaEditor({ toScreen, heightAt: (x, z) => brush.heightAt(x, z), onEdit: pushAreaEdit, onChange: queueUpdate, onStatus: setStatus });
	areaPanel = new AreaPanel(areaEditor, {
		edit: areaEdit,
		newSite: (label, category) => areaEditor.addSite(label, category, selection.terrainId, (siteId) => !!docPath(siteId), (siteId) => `data/json/assets/world/sites/${siteId}.json`),
		suggest: async (siteId) => {
			const { buildings } = await siteEditor.ensure(siteId).catch(() => ({ buildings: [] })); // a new site has no document yet
			if (areaEditor.selected?.id !== siteId) return;
			const outline = suggestOutline(areaEditor.data(), buildings, surfaceEditor.surfaces, surfaceEditor.texel, surfaceEditor.origin);
			areaEdit(() => { areaEditor.stopDrawing(); areaEditor.setOutline(outline); });
		},
		goTo: (x, z, size) => lookAt(x, brush.heightAt(x, z), z, Math.max(600, size * 1.3)),
	});
	areaEditor.load(sites, terrain);
}

/** Writes the area documents that differ from disk. */
async function saveAreas() {
	const problems = areaEditor.problems();
	if (problems.length) throw new Error(`The outline of ${problems.join(', ')} crosses itself. Move a corner, then save.`);
	const entries = areaEditor.changed();
	for (const e of entries) {
		const id = e.doc.data.id;
		const disk = docPath(id) ? (await fetchDoc(id)).doc : null;
		if ((disk ? textOf(disk) : null) !== e.saved) {
			throw new Error(`${id} changed on disk since this tab loaded it (another tab or tool saved it). No areas were saved: saving now would overwrite those changes. Reload the tool to pick them up.`);
		}
	}
	const writes = entries.map((e) => ({ path: e.path, doc: written(e.doc) }));
	if (entries.includes(areaEditor.terrain) && selection.terrain && !selection.terrain.areas) { // the terrain names its areas document
		const { path, doc } = await fetchDoc(selection.terrainId);
		doc.data.areas = areaEditor.terrain.doc.data.id;
		writes.push({ path, doc });
	}
	await writeContent({ writes });
	if (selection.terrain && entries.includes(areaEditor.terrain)) selection.terrain.areas = areaEditor.terrain.doc.data.id;
	areaEditor.markSaved(entries);
	return entries.length;
}

// ---------------------------------------------------------------------------------------------- following the files

const SITE_PARTS = /^(site|building|structure|shape|physical)_/;

/** Areas, sites or the ocean changed on disk: shown at once. The ground and the roads need a new start (restartsFor). */
async function follow(change) {
	const shown = [];
	const offer = (id, isEdited, take, keep) => {
		if (isEdited) return askConflict({ ids: [id], take, keep });
		take();
		shown.push(id);
	};
	const edited = new Set(areaEditor.changed());
	for (const entry of [...areaEditor.sites.values(), areaEditor.terrain]) {
		const id = entry.doc.data.id;
		if (!change.any((other) => other.split('__')[0] === id) || !docPath(id)) continue;
		const { doc } = await fetchDoc(id);
		if (textOf(doc) === entry.saved) continue;
		const { take, keep } = areaEditor.changedOnDisk(entry, doc);
		offer(id, edited.has(entry), take, keep);
	}
	if (oceanEditor.doc && change.has(oceanEditor.docId)) {
		const data = JSON.stringify((await fetchDoc(oceanEditor.docId)).doc.data);
		if (data !== oceanEditor.onDisk) offer(oceanEditor.docId, oceanEditor.dirty, () => oceanEditor.load().then(updateUndoButtons), () => { oceanEditor.onDisk = data; updateUndoButtons(); });
	}
	if (change.any((id) => SITE_PARTS.test(id))) {
		for (const id of [...change.ids, ...change.removed]) dataCache.delete(id);
		await siteEditor.measureAgain();
		siteList = null;
		updateSitePanel();
		shown.push(...[...change.ids].filter((id) => SITE_PARTS.test(id)));
	}
	return shown;
}

/** What the page shows, over a new start; the camera and the tab are in the settings. */
const keepView = () => ({
	area: areaEditor.selected, road: roadEditor.selected, surface: surfaceEditor.selected, site: siteEditor.selected,
	sidebar: placeOf(document.getElementById('sidebar')),
});

function startFollowing() {
	const kept = keptView();
	if (kept) {
		if (kept.area && areaEditor.data(kept.area)) areaEditor.select(kept.area);
		if (roadEditor.roads[kept.road.road]) roadEditor.select(kept.road.road, kept.road.node);
		if (surfaceEditor.surfaces[kept.surface]) surfaceEditor.select(kept.surface);
		if (kept.site) siteEditor.select(kept.site);
		areaPanel.update();
		updateRoadPanel();
		setPlace(document.getElementById('sidebar'), kept.sidebar);
	}
	followGame({
		update: follow, view: keepView,
		owns: (id) => id === oceanEditor.docId,
		restartsFor: (change) => [selection.worldId, selection.terrainId, ROADS_DOC].filter(change.has),
		unsaved: hasEdits,
		isBusy: () => saving || !!painting,
	});
}

// ---------------------------------------------------------------------------------------------- saving

function toBase64(bytes) {
	let out = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
	return btoa(out);
}

function setStatus(text, kind) {
	const el = document.getElementById('save-status');
	el.textContent = text;
	el.dataset.kind = kind || '';
}

async function postAsset(path, bytes) {
	return (await postContent('/api/content/asset', { path, base64: toBase64(bytes) })).bytes;
}

async function canvasPng(canvas) {
	const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
	return new Uint8Array(await blob.arrayBuffer());
}

const worldMap = new WorldMapUpdate({
	isEditing: () => !!painting || saving || performance.now() - lastEdit < 3000,
	onStatus: (text) => { document.getElementById('map-status').textContent = text; },
});

let saving = false;
let roadsOnDisk = null; // the roads document's roads and surfaces as this tab loaded or last saved them (JSON)

const roadsKey = (data) => JSON.stringify({ roads: (data && data.roads) || [], surfaces: (data && data.surfaces) || [], sites: (data && data.sites) || [] });

/** Refuse to save over a roads document that changed on disk since this tab loaded it (another tab or tool). */
async function checkRoadsOnDisk() {
	if (roadsOnDisk === null) return;
	let data = null;
	try { data = (await fetchDoc(ROADS_DOC)).doc.data; } catch (e) { return; }
	if (roadsKey(data) !== roadsOnDisk) {
		throw new Error('The roads document changed on disk since this tab loaded it (another tab or tool saved it). Nothing was saved: saving now would overwrite those changes. Reload the tool to pick them up.');
	}
}

/**
 * Save what changed. Heights or roads changed: the base height grid (resources/) and the composed one the game
 * loads (data/, plus the descriptor's range). Ground or roads changed: the base and composed ground maps. Roads
 * changed: the roads document.
 */
async function saveAll(auto = false) {
	const access = getTerrainEditAccess();
	if (!access || !layers || saving) return;
	saving = true;
	updateUndoButtons();
	const done = [];
	try {
		layers.update(0, true);
		await loadIndex();
		await checkRoadsOnDisk(); // before anything: the composed files depend on the roads too
		const plan = savePlan();
		if (plan.ocean) await oceanEditor.checkOnDisk();
		if (plan.heights || plan.baseHeights) {
			const desc = await fetchDoc(access.heightsDoc);
			const path = filePath(desc.doc.data.heights);
			if (!path) throw new Error(`no height file "${desc.doc.data.heights}" in the content index`);
			if (plan.baseHeights) {
				setStatus('Saving base heights…');
				await postAsset(basePathFor(path), new Uint8Array(layers.exportBaseHeights().buffer));
				layers.markSaved('baseHeights');
				done.push('base heights');
			}
			if (plan.heights) {
				setStatus('Saving heights…');
				const heights = access.exportHeights();
				let min = Infinity, max = -Infinity;
				for (let i = 0; i < heights.length; i++) { if (heights[i] < min) min = heights[i]; if (heights[i] > max) max = heights[i]; }
				await postAsset(path, new Uint8Array(heights.buffer)); // the server also cuts the chunk files again
				layers.markSaved('heights');
				const doc = (await fetchDoc(access.heightsDoc)).doc; // as the chunk export left it (its chunks field)
				const range = [Math.round(min * 10) / 10, Math.round(max * 10) / 10];
				if (JSON.stringify(doc.data.range) !== JSON.stringify(range)) {
					doc.data.range = range;
					await writeContent({ writes: [{ path: desc.path, doc }] });
				}
				done.push(`heights (${range[0]} .. ${range[1]} m)`);
			}
		}
		if (plan.ground || plan.baseGround) {
			const path = filePath(layers.ground.file);
			if (!path) throw new Error(`no ground map "${layers.ground.file}" in the content index`);
			if (plan.baseGround) {
				setStatus('Saving base ground map…');
				await postAsset(basePathFor(path), await canvasPng(layers.groundCanvas('baseGround')));
				layers.markSaved('baseGround');
				done.push('base ground map');
			}
			if (plan.ground) {
				setStatus('Saving ground map…');
				await postAsset(path, await canvasPng(layers.groundCanvas('ground')));
				layers.markSaved('ground');
				done.push('ground map');
			}
		}
		if (plan.roads) {
			setStatus('Saving roads…');
			let path = ROADS_DOC_PATH, doc = null;
			try { ({ path, doc } = await fetchDoc(ROADS_DOC)); } catch (e) { /* not indexed yet */ }
			doc = doc || {
				_meta: { $schema: 'urn:skrot:world:TerrainRoads', lineage: { author: 'skrot', createdAt: new Date().toISOString() }, status: 'DRAFT' },
				data: { id: ROADS_DOC, heights: access.heightsDoc, ground: layers.ground ? layers.ground.file : '' },
			};
			Object.assign(doc.data, currentRoadsData());
			await writeContent({ writes: [{ path, doc }] });
			roadsOnDisk = roadsKey(doc.data);
			const n = roadEditor.roads.length, m = surfaceEditor.surfaces.length, k = siteEditor.configs.length;
			done.push(`roads document (${n} road${n === 1 ? '' : 's'}, ${m} runway / apron${m === 1 ? '' : 's'}, ${k} site${k === 1 ? '' : 's'})`);
		}
		if (plan.areas) {
			setStatus('Saving areas…');
			const n = await saveAreas();
			done.push(`areas (${n} document${n === 1 ? '' : 's'})`);
		}
		if (plan.ocean) {
			setStatus('Saving the ocean…');
			await writeContent({ writes: [{ path: oceanEditor.path, doc: oceanEditor.doc }] });
			oceanEditor.markSaved();
			done.push('ocean document');
		}
		for (const t of [brush, painter, roadEditor, surfaceEditor, siteEditor]) if (t) t.dirty = false;
		if (settings.updateMap && (plan.heights || plan.ground || plan.roads)) worldMap.request(selection.terrainId);
		updateLayersInfo();
		const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
		setStatus(done.length ? `${auto ? 'Auto-saved' : 'Saved'} ${done.join(', ')} at ${time}.` : 'Nothing differs from the files on disk.', 'ok');
	} catch (e) {
		if (auto) autoSaveBlocked = true;
		setStatus(`${auto ? 'Auto-save' : 'Save'} failed${done.length ? ` after ${done.join(', ')}` : ''}:\n${e.message}`, 'error');
	} finally {
		saving = false;
		updateUndoButtons();
	}
}

function updateLayersInfo() {
	if (!layers) return;
	const parts = [];
	parts.push(layers.hasBaseHeights ? 'base heights from resources/' : 'no base heights saved yet (the runtime heights are the base)');
	if (layers.ground) parts.push(layers.hasBaseGround ? 'base ground map from resources/' : 'no base ground map saved yet (the runtime map is the base)');
	document.getElementById('layers-info').textContent = `Layers: ${parts.join('; ')}.`;
}

// ---------------------------------------------------------------------------------------------- ground paint

const GROUND_BRUSH_KEYS = { groundSize: 'size', groundCore: 'core', groundNoise: 'noise' };

function applyGroundBrush() {
	if (painter) {
		Object.assign(painter, {
			size: settings.groundSize,
			shape: settings.groundShape,
			core: settings.groundCore,
			flow: settings.groundFlow / 100,
			noise: settings.groundNoise,
		});
	}
	document.querySelectorAll('#ground-shape button').forEach((b) => b.classList.toggle('active', b.dataset.shape === settings.groundShape));
	const texel = painter ? painter.ground.texelSize : 2.5;
	document.getElementById('ground-brush-info').textContent =
		settings.groundSize <= 1 ? `Single texel (${texel} m)` : `${settings.groundSize} texels across = ${(settings.groundSize * texel).toFixed(0)} m, ${settings.groundShape}`;
}

function setGroundValue(v) {
	settings.groundValue = Math.max(0, Math.min(255, Math.round(v)));
	settings.groundValues[settings.groundLayer] = settings.groundValue;
	if (painter) painter.value = settings.groundValue;
	const el = document.querySelector('.slider[data-key="groundValue"]');
	el.querySelector('input').value = settings.groundValue;
	el.querySelector('.value').textContent = String(settings.groundValue);
	document.getElementById('ground-hint').textContent = describeValue(settings.groundLayer, settings.groundValue);
	saveSettings();
}

function setGroundLayer(layer) {
	settings.groundLayer = layer;
	if (painter) painter.layer = layer;
	document.querySelectorAll('#ground-layer button').forEach((b) => b.classList.toggle('active', b.dataset.layer === layer));
	setGroundValue(settings.groundValues[layer] ?? 0);
	lastPreview = 0;
}

function buildGroundControls() {
	const box = document.getElementById('ground-layer');
	for (const [key, layer] of Object.entries(LAYERS)) {
		const b = document.createElement('button');
		b.dataset.layer = key;
		b.textContent = layer.label;
		b.title = `${layer.label} (${'RGB'[layer.channel]} channel of the ground map)`;
		b.addEventListener('click', () => setGroundLayer(key));
		box.appendChild(b);
	}
	document.querySelectorAll('#ground-shape button').forEach((b) => b.addEventListener('click', () => {
		settings.groundShape = b.dataset.shape;
		saveSettings();
		applyGroundBrush();
		lastPreview = 0;
	}));
	document.getElementById('refresh-plants').addEventListener('click', refreshPlants);
}

/** Place the plants and forests near the camera again from the current ground map and heights. */
function refreshPlants() {
	const ws = systems();
	let n = 0;
	for (const key of ['vegetation', 'vegetationNear', 'groundLodGrid']) {
		if (ws[key] && ws[key].call && ws[key].call.refresh) { ws[key].call.refresh(); n++; }
	}
	setStatus(n ? 'Plants and forests refreshed.' : 'Plants and forests have not loaded yet.', n ? 'ok' : '');
}

// Preview: the selected layer around the cursor, one canvas pixel per ground texel.
let lastPreview = 0;
function drawGroundPreview(point, now) {
	if (!painter || !point || now - lastPreview < 200) return;
	lastPreview = now;
	const canvas = document.getElementById('ground-preview');
	const ctx = canvas.getContext('2d');
	const { data, side, texelSize, origin = 0 } = getTerrainEditAccess().ground; // what the game sees (base + roads)
	const size = canvas.width;
	const cx = Math.floor((point.x - origin) / texelSize), cz = Math.floor((point.z - origin) / texelSize);
	const channel = LAYERS[settings.groundLayer].channel;
	const tint = { 0: [255, 180, 70], 1: [80, 230, 90], 2: [100, 150, 255] }[channel];
	const img = ctx.createImageData(size, size);
	for (let y = 0; y < size; y++) {
		const z = cz - size / 2 + y;
		for (let x = 0; x < size; x++) {
			const tx = cx - size / 2 + x;
			const o = (y * size + x) * 4;
			if (tx < 0 || z < 0 || tx >= side || z >= side) { img.data[o + 3] = 255; continue; }
			const v = data[(z * side + tx) * 4 + channel] / 255;
			img.data[o] = tint[0] * v; img.data[o + 1] = tint[1] * v; img.data[o + 2] = tint[2] * v; img.data[o + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);
	ctx.strokeStyle = 'rgba(255,255,255,0.8)';
	ctx.beginPath();
	const half = Math.max(0.5, settings.groundSize / 2);
	if (settings.groundShape === 'square' || settings.groundSize <= 1) ctx.rect(size / 2 - half, size / 2 - half, half * 2, half * 2);
	else ctx.arc(size / 2, size / 2, half, 0, Math.PI * 2);
	ctx.stroke();
	const tx = Math.floor((point.x - origin) / texelSize), tz = Math.floor((point.z - origin) / texelSize);
	const under = tx < 0 || tz < 0 || tx >= side || tz >= side ? null : data[(tz * side + tx) * 4 + channel];
	document.getElementById('ground-under').textContent = under === null ? '' : `Under the cursor: ${under} — ${describeValue(settings.groundLayer, under)}`;
}

// ---------------------------------------------------------------------------------------------- roads panel

const ROAD_SLIDERS = { roadWidth: 'width', roadShoulder: 'shoulder', roadPaved: 'paved', roadBank: 'bank' };
let roadPropBefore = null; // snapshot taken at the first input of a slider drag, pushed on change
let roadPanelQueued = false;

function setSlider(key, v) {
	settings[key] = v;
	const el = document.querySelector(`.slider[data-key="${key}"]`);
	if (!el) return;
	el.querySelector('input').value = v;
	el.querySelector('.value').textContent = `${(+v).toFixed(el.dataset.step < 1 ? 2 : 0)}${el.dataset.unit ? ' ' + el.dataset.unit : ''}`;
}

function roadLength(road) {
	const s = sampleRoad(road.nodes);
	let len = 0;
	for (let i = 1; i < s.length; i++) len += Math.hypot(s[i].x - s[i - 1].x, s[i].z - s[i - 1].z);
	return len;
}

/** Refresh the roads panel (batched to once per frame: drags change the roads every frame). */
function queueRoadPanel() {
	if (roadPanelQueued) return;
	roadPanelQueued = true;
	requestAnimationFrame(() => { roadPanelQueued = false; updateRoadPanel(); });
}

function updateRoadPanel() {
	if (!roadEditor) return;
	const list = document.getElementById('road-list');
	list.innerHTML = '';
	roadEditor.roads.forEach((road, i) => {
		const b = document.createElement('button');
		const len = roadLength(road);
		b.innerHTML = `<span></span><span class="muted">${road.nodes.length} node${road.nodes.length === 1 ? '' : 's'} · ${len >= 1000 ? (len / 1000).toFixed(2) + ' km' : len.toFixed(0) + ' m'}</span>`;
		b.firstChild.textContent = road.name || `Road ${i + 1}`;
		b.classList.toggle('active', i === roadEditor.selected.road);
		b.addEventListener('click', () => roadEditor.select(i, road.nodes.length - 1));
		list.appendChild(b);
	});
	if (!roadEditor.roads.length) list.innerHTML = '<div class="muted empty">No roads yet: click the ground to start one.</div>';

	const road = roadEditor.road;
	const src = road || roadEditor.defaults;
	for (const [key, prop] of Object.entries(ROAD_SLIDERS)) if (!roadPropBefore) setSlider(key, src[prop]);
	document.getElementById('road-grade').checked = !!src.grade;
	const name = document.getElementById('road-name');
	name.disabled = !road;
	if (document.activeElement !== name) name.value = road ? road.name || '' : '';
	name.placeholder = road ? `Road ${roadEditor.selected.road + 1}` : 'Select a road';
	document.getElementById('road-paved-hint').textContent = describeValue('paved', src.paved);
	document.getElementById('road-centerline').checked = !!src.centerline;
	const preset = ROAD_TYPES.find((t) => t.id === src.type) || ROAD_TYPES.find((t) => t.paved === src.paved && t.centerline === !!src.centerline);
	document.getElementById('road-type').value = preset ? preset.id : 'custom';
	document.getElementById('road-props').querySelector('h2').textContent = road ? 'Road' : 'Next road';
	document.getElementById('road-delete').disabled = !road;
	document.getElementById('road-info').textContent = road
		? `${road.nodes.length} nodes, ${roadLength(road).toFixed(0)} m${road.nodes.length < 2 ? ' — add a second node to lay it down' : ''}`
		: '';

	const node = road && road.nodes[roadEditor.selected.node];
	const height = document.getElementById('node-height');
	document.getElementById('node-info').textContent = node
		? `Node ${roadEditor.selected.node + 1} of ${road.nodes.length} at ${node[0].toFixed(0)}, ${node[2].toFixed(0)} · ground ${layers.baseHeightAt(node[0], node[2]).toFixed(1)} m`
		: 'No node selected.';
	height.disabled = !node;
	if (document.activeElement !== height) height.value = node ? node[1].toFixed(1) : '';
	document.getElementById('node-snap').disabled = !node;
	document.getElementById('node-delete').disabled = !node;
	updateSurfacePanel();
	updateSitePanel();
	updateUndoButtons();
}

// ---------------------------------------------------------------------------------------------- sites panel

const SITE_SLIDERS = { siteMargin: 'margin', siteBank: 'bank' };
const SITE_PAVINGS = ROAD_TYPES.filter((t) => !t.centerline);
let sitePropBefore = null;
let siteList = null; // [{id, label, count}]

async function loadSiteList() {
	if (siteList) return;
	siteList = [];
	const ids = await listDocIds((id) => id.startsWith('site_'));
	for (const id of ids) {
		try {
			const d = await fetchData(id);
			if (Array.isArray(d.buildings) && d.terrain === selection.terrainId) siteList.push({ id, label: d.label || id, count: d.buildings.length, pos: d.pos });
		} catch (e) { /* not a site */ }
	}
	siteList.sort((a, b) => a.label.localeCompare(b.label));
	updateSitePanel();
}

function updateSitePanel() {
	if (!siteEditor) return;
	const box = document.getElementById('site-list');
	if (!siteList) {
		box.innerHTML = '<div class="muted empty">Loading sites…</div>';
		loadSiteList();
		return;
	}
	box.innerHTML = '';
	for (const s of siteList) {
		const row = document.createElement('div');
		row.className = 'site-row';
		row.classList.toggle('active', s.id === siteEditor.selected);
		row.innerHTML = `<input type="checkbox"><span class="name"></span><span class="muted">${s.count} building${s.count === 1 ? '' : 's'}</span>`;
		row.querySelector('.name').textContent = s.label;
		const check = row.querySelector('input');
		check.checked = !!siteEditor.config(s.id);
		check.disabled = s.count === 0;
		check.addEventListener('click', (e) => e.stopPropagation());
		check.addEventListener('change', async () => {
			const before = siteEditor.snapshot();
			siteEditor.selected = s.id;
			await siteEditor.setEnabled(s.id, check.checked);
			pushSiteEdit(before);
			layers.update(0, true);
		});
		row.addEventListener('click', () => { siteEditor.select(s.id); goToSite(s.id); });
		box.appendChild(row);
	}
	const id = siteEditor.selected;
	const cfg = siteEditor.config();
	const info = siteList.find((s) => s.id === id);
	const props = document.getElementById('site-props');
	props.querySelectorAll('input, select').forEach((el) => { el.disabled = !cfg; });
	document.getElementById('site-goto').disabled = !info;
	document.getElementById('site-refresh').disabled = !cfg;
	props.querySelector('h2').textContent = info ? info.label : 'Site (select one)';
	const pads = id ? siteEditor.padsOf(id) : null;
	document.getElementById('site-info').textContent = !info ? '' :
		`${id} · ${info.count} building${info.count === 1 ? '' : 's'}${pads ? `, ${pads.length} pad${pads.length === 1 ? '' : 's'}` : ''}${cfg ? '' : ' · not paved (tick it in the list)'}`;
	const src = cfg || SITE_DEFAULTS;
	const sel = document.getElementById('site-paved');
	const preset = SITE_PAVINGS.find((t) => t.paved === src.paved);
	sel.value = preset ? preset.id : 'custom';
	document.getElementById('site-paved-hint').textContent = describeValue('paved', src.paved);
	document.getElementById('site-grade').checked = !!src.grade;
	if (!sitePropBefore) { setSlider('siteMargin', src.margin); setSlider('siteBank', src.bank); }
}

function pushSiteEdit(before) {
	if (before && JSON.stringify(before.configs) !== JSON.stringify(siteEditor.configs)) pushHistory(siteEditor, before);
	else updateUndoButtons();
}

function siteEdit(fn) {
	if (!siteEditor || !siteEditor.config()) return;
	const before = siteEditor.snapshot();
	fn();
	pushSiteEdit(before);
	layers.update(0, true);
}

function siteSliderInput(key, value) {
	settings[key] = value;
	if (!siteEditor || !siteEditor.config()) return;
	if (!sitePropBefore) sitePropBefore = siteEditor.snapshot();
	siteEditor.setProp(SITE_SLIDERS[key], value);
}

function siteSliderCommit() {
	if (!siteEditor) return;
	const before = sitePropBefore;
	sitePropBefore = null;
	pushSiteEdit(before);
	layers.update(0, true);
}

/** Centre the view on a site: its position, from an overview distance, keeping the view direction. */
function goToSite(siteId) {
	const info = siteList && siteList.find((s) => s.id === siteId);
	if (!info) return;
	lookAt(...info.pos, 600);
}

/** The game's start area; of another terrain than the main island, all of it. */
function viewStart() {
	if (selection.terrainId !== START.terrain && layers) {
		const middle = (layers.side - 1) * layers.spacing / 2;
		lookAt(middle, 0, middle, middle * 1.6);
		return;
	}
	controls.target.copy(START.target);
	store.camera.position.copy(START.camera);
}

/** Centre the view on a point, from a distance, at least 30 degrees down. */
function lookAt(x, y, z, distance) {
	const target = new Vector3(x, y, z);
	const offset = store.camera.position.clone().sub(controls.target);
	if (offset.lengthSq() < 1) offset.set(0, 1, 1);
	offset.normalize();
	offset.y = Math.max(offset.y, 0.5);
	offset.normalize().multiplyScalar(distance);
	controls.target.copy(target);
	store.camera.position.copy(target).add(offset);
}

function buildSiteControls() {
	const sel = document.getElementById('site-paved');
	sel.innerHTML = SITE_PAVINGS.map((t) => `<option value="${t.id}">${t.label}</option>`).join('') + '<option value="custom" disabled>Custom</option>';
	sel.addEventListener('change', () => {
		const preset = SITE_PAVINGS.find((t) => t.id === sel.value);
		if (preset) siteEdit(() => siteEditor.setProp('paved', preset.paved));
	});
	document.getElementById('site-grade').addEventListener('change', (e) => siteEdit(() => siteEditor.setProp('grade', e.target.checked)));
	document.getElementById('site-goto').addEventListener('click', () => goToSite(siteEditor.selected));
	document.getElementById('site-refresh').addEventListener('click', async () => {
		if (!siteEditor) return;
		await siteEditor.refresh();
		layers.update(0, true);
	});
}

const SURF_SLIDERS = { surfShoulder: 'shoulder', surfBank: 'bank', surfSmooth: 'smooth', surfStrength: 'strength' };
let surfPropBefore = null;

function setRoadsSub(sub) {
	settings.roadsSub = sub;
	saveSettings();
	document.querySelectorAll('#roads-mode button').forEach((b) => b.classList.toggle('active', b.dataset.sub === sub));
	document.querySelectorAll('.roads-sub').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
}

function updateSurfacePanel() {
	if (!surfaceEditor) return;
	const t = surfaceEditor.texel;
	const list = document.getElementById('surface-list');
	list.innerHTML = '';
	surfaceEditor.surfaces.forEach((sf, i) => {
		const b = document.createElement('button');
		const w = sf.x1 - sf.x0 + 1, l = sf.z1 - sf.z0 + 1;
		const extra = sf.type === 'runway' ? ` · ${designatorsOf(sf).join('/')}` : '';
		b.innerHTML = `<span></span><span class="muted">${(w * t).toFixed(0)} × ${(l * t).toFixed(0)} m${extra}</span>`;
		b.firstChild.textContent = sf.name || `${SURFACE_TYPES[sf.type].label} ${i + 1}`;
		b.classList.toggle('active', i === surfaceEditor.selected);
		b.addEventListener('click', () => surfaceEditor.select(i));
		list.appendChild(b);
	});
	if (!surfaceEditor.surfaces.length) list.innerHTML = '<div class="muted empty">No surfaces yet: drag on the ground to lay one out.</div>';
	document.querySelectorAll('#surface-new-type button').forEach((b) => b.classList.toggle('active', b.dataset.type === surfaceEditor.newType));

	const sf = surfaceEditor.surface;
	document.getElementById('surface-delete').disabled = !sf;
	const props = document.getElementById('surface-props');
	props.querySelectorAll('input, select, button').forEach((el) => { el.disabled = !sf; });
	props.querySelector('h2').textContent = sf ? 'Surface' : 'Surface (select one)';
	if (!sf) {
		document.getElementById('surface-info').textContent = '';
		return;
	}
	const name = document.getElementById('surface-name');
	if (document.activeElement !== name) name.value = sf.name || '';
	document.getElementById('surface-type').value = sf.type;
	const w = sf.x1 - sf.x0 + 1, l = sf.z1 - sf.z0 + 1;
	const axis = surfaceAxis(sf);
	document.getElementById('surface-info').textContent =
		`${w} × ${l} texels (${(w * t).toFixed(0)} × ${(l * t).toFixed(0)} m) at ${sf.x0}, ${sf.z0}${sf.type === 'runway' ? ` · runs along ${axis.toUpperCase()}` : ''}`;
	document.getElementById('runway-props').style.display = sf.type === 'runway' ? '' : 'none';
	const names = endNames(sf), auto = designatorsOf({ ...sf, designators: ['', ''] });
	for (const e of [0, 1]) {
		document.getElementById(`end-name-${e}`).textContent = names[e];
		const des = document.getElementById(`des-${e}`);
		if (document.activeElement !== des) des.value = (sf.designators && sf.designators[e]) || '';
		des.placeholder = auto[e];
		const ov = document.getElementById(`overrun-${e}`);
		if (document.activeElement !== ov) ov.value = (sf.overrun && sf.overrun[e]) || 0;
	}
	const crossings = document.getElementById('surf-crossings');
	if (document.activeElement !== crossings) crossings.value = (sf.crossings || []).map((r) => `${r[0]}-${r[1]}`).join(', ');
	document.getElementById('surf-crossings-hint').textContent =
		`Ranges of ${axis.toUpperCase()} texels (${axis === 'z' ? sf.z0 : sf.x0}..${axis === 'z' ? sf.z1 : sf.x1} on this runway) left as the map has them, e.g. where another runway or a taxiway crosses.`;
	document.getElementById('surf-thresholds').checked = sf.thresholds !== false;
	document.getElementById('surf-touchdown').checked = sf.touchdown !== false;
	document.getElementById('surf-centerline').checked = sf.centerline !== false;
	document.getElementById('surf-edges').checked = !!sf.edgeLines;
	document.getElementById('surf-edges-ends').checked = !!sf.edgeLinesAtEnds;
	document.getElementById('surf-edges-ends-row').style.display = sf.type === 'runway' ? '' : 'none';
	const widen = document.getElementById('pad-widen');
	if (document.activeElement !== widen) widen.value = sf.padWiden ?? ((sf.shoulder || 0) > 0 ? 1 : 0);
	document.getElementById('surf-grade').checked = !!sf.grade;
	if (!surfPropBefore) {
		setSlider('surfShoulder', sf.shoulder || 0);
		setSlider('surfBank', sf.bank);
		setSlider('surfSmooth', sf.smooth ?? 60);
		setSlider('surfStrength', sf.strength ?? 1);
	}
}

/** A surface panel edit: one undo entry. */
function surfaceEdit(fn) {
	if (!surfaceEditor || !surfaceEditor.surface) return;
	const before = surfaceEditor.snapshot();
	fn();
	pushSurfaceEdit(before);
	layers.update(0, true);
}

function surfSliderInput(key, value) {
	settings[key] = value;
	if (!surfaceEditor || !surfaceEditor.surface) return;
	if (!surfPropBefore) surfPropBefore = surfaceEditor.snapshot();
	surfaceEditor.setProp(SURF_SLIDERS[key], value);
}

function surfSliderCommit() {
	if (!surfaceEditor) return;
	const before = surfPropBefore;
	surfPropBefore = null;
	pushSurfaceEdit(before);
	layers.update(0, true);
}

function buildSurfaceControls() {
	document.querySelectorAll('#roads-mode button').forEach((b) => b.addEventListener('click', () => setRoadsSub(b.dataset.sub)));
	document.querySelectorAll('#surface-new-type button').forEach((b) => b.addEventListener('click', () => {
		settings.surfaceType = b.dataset.type;
		saveSettings();
		if (surfaceEditor) { surfaceEditor.newType = b.dataset.type; updateSurfacePanel(); }
	}));
	document.getElementById('surface-delete').addEventListener('click', () => surfaceEdit(() => surfaceEditor.deleteSelected()));
	document.getElementById('surface-name').addEventListener('change', (e) => surfaceEdit(() => surfaceEditor.setProp('name', e.target.value.trim())));
	document.getElementById('surface-type').addEventListener('change', (e) => surfaceEdit(() => surfaceEditor.setProp('type', e.target.value)));
	const check = (id, key) => document.getElementById(id).addEventListener('change', (e) => surfaceEdit(() => surfaceEditor.setProp(key, e.target.checked)));
	check('surf-thresholds', 'thresholds');
	check('surf-touchdown', 'touchdown');
	check('surf-centerline', 'centerline');
	check('surf-edges', 'edgeLines');
	check('surf-edges-ends', 'edgeLinesAtEnds');
	document.getElementById('pad-widen').addEventListener('change', (ev) => {
		const v = Math.max(0, Math.min(6, Math.round(+ev.target.value || 0)));
		surfaceEdit(() => surfaceEditor.setProp('padWiden', v));
	});
	check('surf-grade', 'grade');
	for (const e of [0, 1]) {
		document.getElementById(`des-${e}`).addEventListener('change', (ev) => {
			const v = ev.target.value.toUpperCase().replace(/[^0-9LRC]/g, '').slice(0, 3);
			ev.target.value = v;
			surfaceEdit(() => surfaceEditor.setEnd('designators', e, v));
		});
		document.getElementById(`overrun-${e}`).addEventListener('change', (ev) => {
			const v = Math.max(0, Math.round(+ev.target.value || 0));
			surfaceEdit(() => surfaceEditor.setEnd('overrun', e, v));
		});
	}
	document.getElementById('surf-crossings').addEventListener('change', (ev) => {
		const ranges = ev.target.value.split(/[,;]/).map((p) => p.trim().match(/^(\d+)\s*-\s*(\d+)$/)).filter(Boolean)
			.map((m) => [Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])]);
		surfaceEdit(() => surfaceEditor.setProp('crossings', ranges.length ? ranges : undefined));
	});
}

/** Apply a road type preset (paved value, centre line) to the selected road or the next one. */
function applyRoadType(id) {
	const preset = ROAD_TYPES.find((t) => t.id === id);
	if (!roadEditor || !preset) return;
	const before = roadEditor.snapshot();
	roadEditor.setProp('paved', preset.paved);
	roadEditor.setProp('centerline', preset.centerline);
	roadEditor.setProp('type', preset.id);
	settings.roadPaved = preset.paved;
	saveSettings();
	pushRoadEdit(before);
	layers.update(0, true);
	queueRoadPanel();
}

function buildRoadControls() {
	const typeSelect = document.getElementById('road-type');
	typeSelect.innerHTML = ROAD_TYPES.map((t) => `<option value="${t.id}">${t.label}</option>`).join('') + '<option value="custom" disabled>Custom</option>';
	typeSelect.addEventListener('change', () => applyRoadType(typeSelect.value));
	document.getElementById('road-centerline').addEventListener('change', (e) => {
		if (!roadEditor) return;
		const before = roadEditor.snapshot();
		roadEditor.setProp('centerline', e.target.checked);
		roadEditor.setProp('type', undefined);
		pushRoadEdit(before);
		layers.update(0, true);
		queueRoadPanel();
	});
	document.getElementById('road-new').addEventListener('click', () => roadEditor && roadEditor.newRoad());
	document.getElementById('road-delete').addEventListener('click', () => {
		if (!roadEditor || !roadEditor.road) return;
		const before = roadEditor.snapshot();
		roadEditor.deleteRoad();
		pushRoadEdit(before);
		layers.update(0, true);
	});
	document.getElementById('road-grade').addEventListener('change', (e) => {
		if (!roadEditor) return;
		settings.roadGrade = e.target.checked;
		saveSettings();
		const before = roadEditor.snapshot();
		roadEditor.setProp('grade', e.target.checked);
		pushRoadEdit(before);
		layers.update(0, true);
	});
	document.getElementById('road-name').addEventListener('change', (e) => {
		if (!roadEditor || !roadEditor.road) return;
		const before = roadEditor.snapshot();
		roadEditor.setProp('name', e.target.value.trim());
		pushRoadEdit(before);
	});
	document.getElementById('node-height').addEventListener('change', (e) => {
		if (!roadEditor || !Number.isFinite(+e.target.value) || e.target.value === '') return;
		const before = roadEditor.snapshot();
		roadEditor.setNodeHeight(+e.target.value);
		pushRoadEdit(before);
		layers.update(0, true);
	});
	document.getElementById('node-snap').addEventListener('click', () => {
		if (!roadEditor) return;
		const before = roadEditor.snapshot();
		roadEditor.setNodeHeight(null);
		pushRoadEdit(before);
		layers.update(0, true);
	});
	document.getElementById('node-delete').addEventListener('click', () => {
		if (!roadEditor) return;
		const before = roadEditor.snapshot();
		if (roadEditor.deleteNode()) { pushRoadEdit(before); layers.update(0, true); }
	});
}

/** A road slider moved: change the selected road (or the next road's settings). */
function roadSliderInput(key, value) {
	settings[key] = value;
	if (!roadEditor) return;
	if (!roadPropBefore && roadEditor.road) roadPropBefore = roadEditor.snapshot();
	roadEditor.setProp(ROAD_SLIDERS[key], value);
	if (key === 'roadPaved') {
		document.getElementById('road-paved-hint').textContent = describeValue('paved', value);
		roadEditor.setProp('type', undefined);
	}
}

function roadSliderCommit() {
	if (!roadEditor) return;
	const before = roadPropBefore;
	roadPropBefore = null;
	pushRoadEdit(before);
	layers.update(0, true);
}

// ---------------------------------------------------------------------------------------------- sidebar

function buildSidebar() {
	document.querySelectorAll('#sidebar .slider').forEach((el) => {
		const key = el.dataset.key;
		el.innerHTML = `<div class="head"><span>${el.dataset.label}</span><span class="value muted"></span></div>` +
			`<input type="range" min="${el.dataset.min}" max="${el.dataset.max}" step="${el.dataset.step}" aria-label="${el.dataset.label}">`;
		const range = el.querySelector('input');
		const value = el.querySelector('.value');
		const show = () => { value.textContent = `${(+settings[key]).toFixed(el.dataset.step < 1 ? 2 : 0)}${el.dataset.unit ? ' ' + el.dataset.unit : ''}`; };
		range.value = settings[key];
		show();
		range.addEventListener('input', () => {
			if (key === 'groundValue') { setGroundValue(+range.value); return; }
			if (key in ROAD_SLIDERS) { roadSliderInput(key, +range.value); show(); saveSettings(); return; }
			if (key in SURF_SLIDERS) { surfSliderInput(key, +range.value); show(); saveSettings(); return; }
			if (key in SITE_SLIDERS) { siteSliderInput(key, +range.value); show(); saveSettings(); return; }
			settings[key] = +range.value;
			if (key in GROUND_BRUSH_KEYS || key === 'groundFlow') applyGroundBrush();
			else if (key === 'autoSaveDelay') updateUndoButtons();
			else if (brush) brush[key] = settings[key];
			show();
			saveSettings();
		});
		if (key in ROAD_SLIDERS) range.addEventListener('change', roadSliderCommit);
		if (key in SURF_SLIDERS) range.addEventListener('change', surfSliderCommit);
		if (key in SITE_SLIDERS) range.addEventListener('change', siteSliderCommit);
	});
	document.querySelectorAll('#brush-mode button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
	document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
	document.getElementById('undo').addEventListener('click', undo);
	document.getElementById('redo').addEventListener('click', redo);
	document.getElementById('save').addEventListener('click', () => saveAll());
	const updateMap = document.getElementById('update-map');
	updateMap.checked = !!settings.updateMap;
	updateMap.addEventListener('change', () => {
		settings.updateMap = updateMap.checked;
		saveSettings();
	});
	document.getElementById('update-map-now').addEventListener('click', () => worldMap.request(selection.terrainId, 0));
	const autoSave = document.getElementById('auto-save');
	autoSave.checked = !!settings.autoSave;
	autoSave.addEventListener('change', () => {
		settings.autoSave = autoSave.checked;
		noteEdit(); // start the quiet period now
		saveSettings();
		updateUndoButtons();
	});
	document.getElementById('revert').addEventListener('click', () => {
		if (!confirm(`Discard the unsaved changes (${unsaved().join(', ')}) and reload?`)) return;
		discarding = true; // no leave-page warning: the changes were just discarded
		location.reload();
	});
	document.getElementById('goto-start').addEventListener('click', () => {
		viewStart();
	});
	buildToggles();
	buildGroundControls();
	buildRoadControls();
	buildSurfaceControls();
	buildSiteControls();
	setRoadsSub(settings.roadsSub);
	setGroundLayer(settings.groundLayer);
	applyGroundBrush();
}

// ---------------------------------------------------------------------------------------------- scene and loop

function setLoadState(text) {
	document.getElementById('load-state').textContent = text;
}

function initScene() {
	store = initThreeScene(document.getElementById('viewport'), 1, true);
	const { camera, renderer } = store;
	new DebugLines();
	const cam = settings.camera;
	camera.position.copy(cam ? new Vector3().fromArray(cam.position) : START.camera);
	controls = new OrbitControls(camera, renderer.domElement);
	controls.target.copy(cam ? new Vector3().fromArray(cam.target) : START.target);
	controls.enableDamping = true;
	controls.enableRotate = false; // orbit and zoom: bindCamera()
	controls.enableZoom = false;
	controls.update();
	setTab(settings.tab);
	bindPointer(renderer.domElement);
	bindCamera(renderer.domElement);
	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});
}

/** Auto-save once edits have been quiet for the set delay (not during a stroke, drag or slider drag). */
function maybeAutoSave() {
	if (!settings.autoSave || saving || autoSaveBlocked || painting || roadPropBefore || surfPropBefore || sitePropBefore || !layers || (areaEditor && areaEditor.drawing)) return;
	if (!unsaved().length) return;
	if (performance.now() - lastEdit < settings.autoSaveDelay * 1000) return;
	saveAll(true);
}

function startLoop() {
	const timer = new Timer();
	const frame = getFrame();
	const lastNotify = new Vector3(Infinity, 0, 0);
	let notifiedAt = 0; // ms
	let toggleClock = 0;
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

		window.AmmoAPI.updatePhysicsSimulation(frame.tpf);
		controls.update();

		// Sites (buildings) activate from low-frequency camera callbacks, as PlayerCamera sends them in the game.
		// Also while it stands still: sites that have loaded since are to know where it is.
		if (store.camera.position.distanceTo(lastNotify) > 100 || performance.now() - notifiedAt > 1000) {
			lastNotify.copy(store.camera.position);
			notifiedAt = performance.now();
			notifyLowFrequencySpatial(store.camera.position);
		}

		if (brush) {
			hoverPoint = pointerInside && settings.mode !== 'off' ? pickUnderPointer() : null;
			if (painting === roadEditor || painting === surfaceEditor || painting === areaEditor) painting.move(hoverPoint);
			else if (painting && hoverPoint) painting.apply(hoverPoint, frame.tpf);
			layers.update(frame.tpf);
			if (settings.mode === 'roads') {
				roadEditor.draw(store.camera);
				surfaceEditor.draw(store.camera, (x, z) => brush.heightAt(x, z));
				siteEditor.draw(store.camera, (x, z) => brush.heightAt(x, z));
			}
			if (settings.mode === 'areas' && areaEditor) areaEditor.draw(store.camera, hoverPoint);
			if (hoverPoint) drawBrushCursor(hoverPoint);
			if (settings.mode === 'paint') drawGroundPreview(hoverPoint, performance.now());
		}

		toggleClock += frame.tpf;
		if (toggleClock > 0.5) {
			toggleClock = 0;
			applyToggles();
		}
		infoClock += frame.tpf;
		if (infoClock > 0.25) {
			infoClock = 0;
			if (layers && !saving) updateUndoButtons();
			maybeAutoSave();
			const p = hoverPoint;
			const area = p && settings.mode === 'areas' && areaEditor ? areaEditor.areaAt(p) : null;
			document.getElementById('cursor-info').textContent = p ? `Cursor ${p.x.toFixed(0)}, ${p.z.toFixed(0)} · height ${p.y.toFixed(1)} m${area ? ` · ${area.data.label || area.id}` : ''}` : '';
			const c = store.camera.position;
			document.getElementById('camera-info').textContent = `Camera ${c.x.toFixed(0)}, ${c.y.toFixed(0)}, ${c.z.toFixed(0)}`;
			settings.camera = { position: c.toArray(), target: controls.target.toArray() };
			saveSettings();
		}

		updateCamera();
		requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		updateSceneMatrixWorld();
	}
	tick();
}

let discarding = false;
window.addEventListener('beforeunload', (e) => {
	if (!discarding && unsaved().length) {
		e.preventDefault();
		e.returnValue = '';
	}
});

const dataCache = new Map();
/** A document's data by id (cached): site data for the site pads. */
function fetchData(id) {
	if (!dataCache.has(id)) dataCache.set(id, fetchDoc(id).then((r) => r.doc.data));
	return dataCache.get(id);
}

/** Base layers (resources/) and roads; then compose base + roads into the live terrain. */
async function loadLayers(access) {
	const problems = [];
	try {
		await loadIndex();
		const desc = await fetchDoc(access.heightsDoc);
		const heightsPath = filePath(desc.doc.data.heights);
		const res = heightsPath && await fetch('/' + basePathFor(heightsPath), { cache: 'no-store' });
		const buf = res && res.ok ? await res.arrayBuffer() : null;
		if (buf && buf.byteLength) layers.setBaseHeights(new Float32Array(buf)); // the static server answers a missing file with an empty 200
	} catch (e) { problems.push(`base heights: ${e.message}`); }
	try {
		const groundPath = access.ground && filePath(access.ground.file);
		const res = groundPath && await fetch('/' + basePathFor(groundPath), { cache: 'no-store' });
		const blob = res && res.ok ? await res.blob() : null;
		if (blob && blob.size) {
			const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
			const canvas = document.createElement('canvas');
			const side = canvas.width = canvas.height = access.ground.side;
			const ctx = canvas.getContext('2d', { willReadFrequently: true });
			ctx.imageSmoothingEnabled = false; // a base of another size is scaled as the runtime map is: the channels are indices
			ctx.drawImage(bitmap, 0, 0, side, side);
			bitmap.close();
			layers.setBaseGround(ctx.getImageData(0, 0, side, side).data);
		}
	} catch (e) { problems.push(`base ground map: ${e.message}`); }
	let roads = [], surfaces = [], sites = [];
	try {
		const data = (await fetchDoc(ROADS_DOC)).doc.data;
		roads = data.roads || [];
		surfaces = data.surfaces || [];
		sites = data.sites || [];
		roadsOnDisk = roadsKey(data);
	} catch (e) { /* no roads document yet */ }
	layers.setRoads(roads);
	layers.setSurfaces(surfaces);
	siteEditor = new SiteEditor(layers, { fetchData, onChange: queueRoadPanel });
	siteEditor.configs = sites;
	await siteEditor.ensureAll();
	siteEditor.apply();
	if (layers.hasBaseHeights || layers.hasBaseGround || roads.length || surfaces.length || sites.length) layers.composeAll();
	if (problems.length) setStatus(`Could not load:\n${problems.join('\n')}`, 'error');
}

const projected = new Vector3();
/** World point -> CSS pixels in the viewport, or null behind the camera. */
function toScreen(x, y, z) {
	projected.set(x, y, z).project(store.camera);
	if (projected.z > 1) return null;
	const r = store.renderer.domElement.getBoundingClientRect();
	return { x: (projected.x + 1) / 2 * r.width, y: (1 - projected.y) / 2 * r.height };
}

// ---------------------------------------------------------------------------------------------- boot

loadSettings();
buildSidebar();

startEngine({
	setState: setLoadState,
	onReady() {
		initScene();
		startLoop();
		setLoadState('Loading environment…');
		initEnvironment(store, () => {
			setLoadState('Loading terrain…');
			oceanEditor = new OceanEditor({ onEdit: (before) => pushHistory(oceanEditor, before), onChange: updateUndoButtons });
			oceanEditor.build(document.getElementById('ocean-controls'));
			oceanEditor.load().then(() => {
				document.getElementById('ocean-info').textContent = `Ocean document: ${oceanEditor.docId}`;
				updateUndoButtons();
			}, (e) => { document.getElementById('ocean-controls').innerHTML = `<div class="muted small">Could not load the ocean: ${e.message}</div>`; });
			resolveTerrain().then(() => initWorldTerrain(async () => {
				activateSites();
				const access = getTerrainEditAccess();
				setLoadState('Loading terrain layers…');
				layers = new TerrainLayers(access);
				await loadLayers(access);
				brush = new TerrainBrush(layers.heightsAccess());
				Object.assign(brush, { mode: SCULPT_MODES.includes(settings.mode) ? settings.mode : 'raise', radius: settings.radius, strength: settings.strength, hardness: settings.hardness });
				if (access.ground) {
					painter = new GroundPainter(layers.groundAccess());
					Object.assign(painter, { layer: settings.groundLayer, value: settings.groundValue });
					applyGroundBrush();
				}
				document.getElementById('heights-info').textContent =
					`${access.heightsDoc}: ${access.side} × ${access.side} texels, ${access.unitScale} m apart (${((access.side - 1) * access.unitScale / 1000).toFixed(1)} km square)`;
				roadEditor = new RoadEditor(layers, { toScreen, heightAt: (x, z) => brush.heightAt(x, z), onChange: queueRoadPanel });
				Object.assign(roadEditor.defaults, { width: settings.roadWidth, shoulder: settings.roadShoulder, paved: settings.roadPaved, bank: settings.roadBank, grade: settings.roadGrade });
				surfaceEditor = new SurfaceEditor(layers, { onChange: queueRoadPanel });
				surfaceEditor.newType = settings.surfaceType;
				await loadAreas();
				if ((settings.cameraTerrain || START.terrain) !== selection.terrainId) viewStart(); // the kept view is of another one
				settings.cameraTerrain = selection.terrainId;
				updateLayersInfo();
				updateRoadPanel();
				updateUndoButtons();
				applyToggles();
				setLoadState('Running');
				startFollowing();
			}));
		});
		new ThreeShadows(store);
	},
});
