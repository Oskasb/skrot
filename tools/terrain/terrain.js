// Terrain: the game world (environment, terrain, ocean, plants, forests, buildings) with switches for each part,
// brushes that shape the terrain heights (raise, lower, flatten, smooth) and save them as the Float32 height grid, and
// a ground painter for the ground map (biome, vegetation, paved) that decides the ground texture, plants and forests.
//
// The world is started the way a scenario with terrain starts it (GameScenario): initEnvironment, shadows,
// initComputeTerrain, then activateSites. Sites activate from low-frequency camera callbacks, which in the game come
// from PlayerCamera; here the tool sends them as the camera moves.

import { MOUSE, Raycaster, Timer, Vector2, Vector3 } from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { initPools } from '../../client/js/application/utils/PoolUtils.js';
import { getFrame, initPipelineAPI, loadEditIndex } from '../../client/js/application/utils/DataUtils.js';
import { ThreeAPI } from '../../client/js/3d/three/ThreeAPI.js';
import { ThreeShadows } from '../../client/js/3d/three/fx/ThreeShadows.js';
import { GameScreen } from '../../client/js/application/ui/GameScreen.js';
import { setRefDiv } from '../../client/js/application/ui/dom/DomUtils.js';
import { AmmoAPI } from '../../client/js/application/physics/AmmoAPI.js';
import { setPhysicalWorld } from '../../client/js/application/utils/PhysicsUtils.js';
import { DebugLines } from '../../client/js/application/debug/lines/DebugLines.js';
import { loadBatchGeometry } from '../../client/js/application/utils/AssetUtils.js';
import { activateSites } from '../../client/js/game/world/sites/SiteSystem.js';
import { notifyLowFrequencySpatial } from '../../client/js/game/player/PlayerCamera.js';
import { getTerrainEditAccess } from '../../client/js/3d/three/terrain/ComputeTerrain.js';
import { fetchDoc, filePath, loadIndex, writeContent } from '../shared/contentClient.js';
import { TerrainBrush } from './terrainBrush.js';
import { GroundPainter, LAYERS, describeValue } from './groundPainter.js';

const STATE_KEY = 'skrot.terrain.state';
const SCULPT_MODES = ['raise', 'lower', 'flatten', 'smooth'];
const START = { target: new Vector3(1402, 41, 3565), camera: new Vector3(900, 700, 2700) }; // the game's start area

const settings = {
	tab: 'settings', // 'sculpt' | 'paint' | 'settings'
	sculptMode: 'raise', // the sculpt brush the Sculpt tab uses
	mode: 'off', // derived from the tab: a sculpt mode, 'paint' or 'off'
	radius: 150,
	strength: 40,
	hardness: 0.5,
	groundLayer: 'vegetation',
	groundValues: { biome: 160, vegetation: 200, paved: 0 },
	groundValue: 200,
	groundSize: 24, // texels
	groundShape: 'round',
	groundCore: 0.5,
	groundFlow: 15, // %
	groundNoise: 0,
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
	if (!['sculpt', 'paint', 'settings'].includes(settings.tab)) settings.tab = 'settings';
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
	const scene = window.ThreeAPI.getScene();
	if (!on) {
		if (scene[key] !== null && scene[key] !== undefined) saved[key] = scene[key];
		scene[key] = null;
	} else if (saved[key] !== undefined && (scene[key] === null || scene[key] === undefined)) {
		scene[key] = saved[key];
	}
}

const world = () => window.ThreeAPI.getEnvironment()?.world;
const systems = () => window.ThreeAPI.worldSystems || {};
const terrainMeshes = () => getTerrainEditAccess()?.meshes || {};
const setVisible = (obj, on) => { if (obj) obj.visible = on; };

const TOGGLES = [
	{ group: 'Environment' },
	{ key: 'sky', label: 'Sky', apply: (on) => { sceneProperty('backgroundNode', on); sceneProperty('background', on); } },
	{ key: 'envLight', label: 'Sky reflections and light', apply: (on) => { sceneProperty('environmentNode', on); sceneProperty('environment', on); } },
	{ key: 'sun', label: 'Sun', apply: (on) => setVisible(world()?.sun, on) },
	{ key: 'ambient', label: 'Ambient light', apply: (on) => setVisible(world()?.ambient, on) },
	{ key: 'fog', label: 'Fog', apply: (on) => sceneProperty('fog', on) },
	{ key: 'clouds', label: 'Clouds', apply: (on) => setVisible(systems().clouds?.mesh, on) },
	{ key: 'ocean', label: 'Ocean', apply: (on) => systems().ocean?.call.setVisible(on) },
	{ group: 'Ground' },
	{ key: 'terrain', label: 'Terrain', apply: (on) => setVisible(terrainMeshes().terrain, on) },
	{ key: 'shadowPlane', label: 'Terrain shadow plane', apply: (on) => setVisible(terrainMeshes().shadow, on) },
	{ key: 'vegetation', label: 'Plants', apply: (on) => setVisible(batchMesh('batch_vegetation'), on) },
	{ key: 'forests', label: 'Forests', apply: (on) => setVisible(batchMesh('batch_trees_leafy'), on) },
	{ key: 'buildings', label: 'Buildings', apply: (on) => setVisible(batchMesh('batch_structure_shapes'), on) },
];

function isOn(key) {
	return settings.toggles[key] !== false;
}

/** Re-applied regularly: several parts appear later (streamed, loaded) or are rebuilt on hot reload. */
function applyToggles() {
	if (!window.ThreeAPI.getScene()) return;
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
	setMode(tab === 'sculpt' ? settings.sculptMode : tab === 'paint' ? 'paint' : 'off');
}

function setMode(mode) {
	settings.mode = mode;
	if (SCULPT_MODES.includes(mode)) settings.sculptMode = mode;
	saveSettings();
	document.querySelectorAll('#brush-mode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.sculptMode));
	document.getElementById('viewport').classList.toggle('painting', mode !== 'off');
	if (controls) {
		controls.mouseButtons = mode === 'off'
			? { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }
			: { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
	}
	if (brush && SCULPT_MODES.includes(mode)) brush.mode = mode;
}

/** The tool the current mode paints with. */
function activeTool() {
	if (settings.mode === 'paint') return painter;
	return SCULPT_MODES.includes(settings.mode) ? brush : null;
}

function undo() {
	const entry = history.undo.pop();
	if (!entry) return;
	entry.tool.swap(entry.stroke);
	history.redo.push(entry);
	updateUndoButtons();
}

function redo() {
	const entry = history.redo.pop();
	if (!entry) return;
	entry.tool.swap(entry.stroke);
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
	const dirty = !!(brush && brush.dirty);
	document.getElementById('save-heights').disabled = !dirty;
	document.getElementById('revert-heights').disabled = !dirty;
	document.getElementById('save-heights').textContent = dirty ? 'Save heights *' : 'Save heights';
	const groundDirty = !!(painter && painter.dirty);
	document.getElementById('save-ground').disabled = !groundDirty;
	document.getElementById('revert-ground').disabled = !groundDirty;
	document.getElementById('save-ground').textContent = groundDirty ? 'Save ground *' : 'Save ground';
}

function bindPointer(canvas) {
	canvas.addEventListener('pointermove', (e) => {
		const r = canvas.getBoundingClientRect();
		pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
		pointerInside = true;
	});
	canvas.addEventListener('pointerleave', () => { pointerInside = false; });
	canvas.addEventListener('pointerdown', (e) => {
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
		const stroke = tool.endStroke();
		if (stroke) {
			history.undo.push({ tool, stroke });
			if (history.undo.length > 60) history.undo.shift();
			history.redo.length = 0;
		}
		updateUndoButtons();
	};
	canvas.addEventListener('pointerup', stop);
	canvas.addEventListener('pointercancel', stop);
	canvas.addEventListener('dblclick', () => {
		const hit = pickUnderPointer();
		if (!hit) return;
		const delta = hit.clone().sub(controls.target);
		controls.target.add(delta);
		store.camera.position.add(delta);
	});
	window.addEventListener('keydown', (e) => {
		if (!(e.ctrlKey || e.metaKey)) return;
		if (e.key === 'z' && !e.shiftKey) { undo(); e.preventDefault(); }
		else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) { redo(); e.preventDefault(); }
	});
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
			const cx = settings.groundSize <= 1 ? (Math.floor(point.x / texel) + 0.5) * texel : point.x;
			const cz = settings.groundSize <= 1 ? (Math.floor(point.z / texel) + 0.5) * texel : point.z;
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

// ---------------------------------------------------------------------------------------------- saving

function toBase64(bytes) {
	let out = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
	return btoa(out);
}

function setHeightsStatus(text, kind) {
	const el = document.getElementById('heights-status');
	el.textContent = text;
	el.dataset.kind = kind || '';
}

async function saveHeights() {
	const access = getTerrainEditAccess();
	if (!access || !brush) return;
	try {
		setHeightsStatus('Saving…');
		const desc = await fetchDoc(access.heightsDoc);
		const path = filePath(desc.doc.data.heights);
		if (!path) throw new Error(`no height file "${desc.doc.data.heights}" in the content index`);
		const heights = access.exportHeights();
		let min = Infinity, max = -Infinity;
		for (let i = 0; i < heights.length; i++) { if (heights[i] < min) min = heights[i]; if (heights[i] > max) max = heights[i]; }

		const res = await fetch('/api/content/asset', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ path, base64: toBase64(new Uint8Array(heights.buffer)) }),
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body.problems ? body.problems.join('\n') : body.error || res.statusText);

		const doc = desc.doc;
		doc.data.range = [Math.round(min * 10) / 10, Math.round(max * 10) / 10];
		await writeContent({ writes: [{ path: desc.path, doc }] });
		brush.dirty = false;
		updateUndoButtons();
		setHeightsStatus(`Saved ${path.split('/').pop()} (${(body.bytes / 1e6).toFixed(1)} MB), ${doc.data.range[0]} .. ${doc.data.range[1]} m.`, 'ok');
	} catch (e) {
		setHeightsStatus(`Save failed:\n${e.message}`, 'error');
	}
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
	const texel = painter ? painter.ground.texelSize : 5;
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
	document.getElementById('save-ground').addEventListener('click', saveGround);
	document.getElementById('revert-ground').addEventListener('click', () => {
		if (confirm('Discard the unsaved ground paint and reload?')) { if (painter) painter.dirty = false; if (brush) brush.dirty = false; location.reload(); }
	});
}

/** Place the plants and forests near the camera again from the current ground map and heights. */
function refreshPlants() {
	const ws = systems();
	let n = 0;
	for (const key of ['vegetation', 'vegetationNear', 'groundLodGrid']) {
		if (ws[key] && ws[key].call && ws[key].call.refresh) { ws[key].call.refresh(); n++; }
	}
	setGroundStatus(n ? 'Plants and forests refreshed.' : 'Plants and forests have not loaded yet.', n ? 'ok' : '');
}

// Preview: the selected layer around the cursor, one canvas pixel per ground texel.
let lastPreview = 0;
function drawGroundPreview(point, now) {
	if (!painter || !point || now - lastPreview < 200) return;
	lastPreview = now;
	const canvas = document.getElementById('ground-preview');
	const ctx = canvas.getContext('2d');
	const { data, side, texelSize } = painter.ground;
	const size = canvas.width;
	const cx = Math.floor(point.x / texelSize), cz = Math.floor(point.z / texelSize);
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
	const under = painter.sample(point);
	document.getElementById('ground-under').textContent = under === null ? '' : `Under the cursor: ${under} — ${describeValue(settings.groundLayer, under)}`;
}

function setGroundStatus(text, kind) {
	const el = document.getElementById('ground-status');
	el.textContent = text;
	el.dataset.kind = kind || '';
}

async function saveGround() {
	if (!painter) return;
	try {
		setGroundStatus('Encoding PNG…');
		await loadIndex();
		const path = filePath(painter.ground.file);
		if (!path) throw new Error(`no ground map "${painter.ground.file}" in the content index`);
		const blob = await new Promise((resolve) => painter.ground.canvas.toBlob(resolve, 'image/png'));
		const bytes = new Uint8Array(await blob.arrayBuffer());
		setGroundStatus('Saving…');
		const res = await fetch('/api/content/asset', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ path, base64: toBase64(bytes) }),
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body.problems ? body.problems.join('\n') : body.error || res.statusText);
		painter.dirty = false;
		updateUndoButtons();
		setGroundStatus(`Saved ${path.split('/').pop()} (${(body.bytes / 1e6).toFixed(1)} MB).`, 'ok');
	} catch (e) {
		setGroundStatus(`Save failed:\n${e.message}`, 'error');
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
		const show = () => { value.textContent = `${(+settings[key]).toFixed(el.dataset.step < 1 ? 2 : 0)}${el.dataset.unit ? ' ' + el.dataset.unit : ''}`; };
		range.value = settings[key];
		show();
		range.addEventListener('input', () => {
			if (key === 'groundValue') { setGroundValue(+range.value); return; }
			settings[key] = +range.value;
			if (key in GROUND_BRUSH_KEYS || key === 'groundFlow') applyGroundBrush();
			else if (brush) brush[key] = settings[key];
			show();
			saveSettings();
		});
	});
	document.querySelectorAll('#brush-mode button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
	document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
	document.getElementById('undo').addEventListener('click', undo);
	document.getElementById('redo').addEventListener('click', redo);
	document.getElementById('save-heights').addEventListener('click', saveHeights);
	document.getElementById('revert-heights').addEventListener('click', () => {
		if (confirm('Discard the unsaved terrain edits and reload?')) { if (brush) brush.dirty = false; if (painter) painter.dirty = false; location.reload(); }
	});
	document.getElementById('goto-start').addEventListener('click', () => {
		controls.target.copy(START.target);
		store.camera.position.copy(START.camera);
	});
	buildToggles();
	buildGroundControls();
	setGroundLayer(settings.groundLayer);
	applyGroundBrush();
}

// ---------------------------------------------------------------------------------------------- scene and loop

function setLoadState(text) {
	document.getElementById('load-state').textContent = text;
}

function initScene() {
	store = window.ThreeAPI.initThreeScene(document.getElementById('viewport'), 1, true);
	const { camera, renderer } = store;
	new DebugLines();
	const cam = settings.camera;
	camera.position.copy(cam ? new Vector3().fromArray(cam.position) : START.camera);
	controls = new OrbitControls(camera, renderer.domElement);
	controls.target.copy(cam ? new Vector3().fromArray(cam.target) : START.target);
	controls.enableDamping = true;
	controls.zoomToCursor = true;
	controls.update();
	setTab(settings.tab);
	bindPointer(renderer.domElement);
	window.addEventListener('resize', () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	});
}

function startLoop() {
	const timer = new Timer();
	const frame = getFrame();
	const lastNotify = new Vector3(Infinity, 0, 0);
	let toggleClock = 0;
	let infoClock = 0;

	function tick() {
		requestAnimationFrame(tick);
		timer.update();
		frame.tpf = MATH.clamp(timer.getDelta(), 0, 0.1);
		frame.elapsedTime = timer.getElapsed();
		frame.frame++;
		frame.avgTpf = window.ThreeAPI.getSetup().avgTpf || frame.tpf;
		frame.gameTime = frame.systemTime;
		frame.systemTime += frame.tpf;

		window.AmmoAPI.updatePhysicsSimulation(frame.tpf);
		controls.update();

		// Sites (buildings) activate from low-frequency camera callbacks, as PlayerCamera sends them in the game.
		if (store.camera.position.distanceTo(lastNotify) > 100) {
			lastNotify.copy(store.camera.position);
			notifyLowFrequencySpatial(store.camera.position);
		}

		if (brush) {
			hoverPoint = pointerInside && settings.mode !== 'off' ? pickUnderPointer() : null;
			if (painting && hoverPoint) painting.apply(hoverPoint, frame.tpf);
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
			const p = hoverPoint;
			document.getElementById('cursor-info').textContent = p ? `Cursor ${p.x.toFixed(0)}, ${p.z.toFixed(0)} · height ${p.y.toFixed(1)} m` : '';
			const c = store.camera.position;
			document.getElementById('camera-info').textContent = `Camera ${c.x.toFixed(0)}, ${c.y.toFixed(0)}, ${c.z.toFixed(0)}`;
			settings.camera = { position: c.toArray(), target: controls.target.toArray() };
			saveSettings();
		}

		window.ThreeAPI.updateCamera();
		window.ThreeAPI.requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		window.ThreeAPI.applyDynamicGlobalUniforms();
		window.ThreeAPI.updateAnimationMixers(frame.tpf);
		window.ThreeAPI.updateSceneMatrixWorld();
		window.ThreeAPI.applyPostrenderUpdates();
	}
	tick();
}

window.addEventListener('beforeunload', (e) => {
	if ((brush && brush.dirty) || (painter && painter.dirty)) {
		e.preventDefault();
		e.returnValue = '';
	}
});

// ---------------------------------------------------------------------------------------------- boot

loadSettings();
buildSidebar();

evt.setEventKeys(ENUMS.Event);
initPools();
window.GameScreen = new GameScreen();
window.GameScreen.registerAppContainer(document.body);
window.ThreeAPI = new ThreeAPI();
setRefDiv(document.body);

window.AMMO = new Ammo();
window.AmmoAPI = new AmmoAPI(() => {
	setPhysicalWorld(window.AmmoAPI.initPhysics());
	setLoadState('Loading content index…');
	initPipelineAPI(() => loadEditIndex('data/json/index.json', () => {
		initScene();
		startLoop();
		setLoadState('Loading environment…');
		window.ThreeAPI.initEnvironment(store, () => {
			setLoadState('Loading terrain…');
			window.ThreeAPI.initComputeTerrain(() => {
				activateSites();
				const access = getTerrainEditAccess();
				brush = new TerrainBrush(access);
				Object.assign(brush, { mode: SCULPT_MODES.includes(settings.mode) ? settings.mode : 'raise', radius: settings.radius, strength: settings.strength, hardness: settings.hardness });
				if (access.ground) {
					painter = new GroundPainter(access.ground);
					Object.assign(painter, { layer: settings.groundLayer, value: settings.groundValue });
					applyGroundBrush();
				}
				document.getElementById('heights-info').textContent =
					`${access.heightsDoc}: ${access.side} × ${access.side} texels, ${access.unitScale} m apart (${((access.side - 1) * access.unitScale / 1000).toFixed(1)} km square)`;
				updateUndoButtons();
				applyToggles();
				setLoadState('Running');
			});
		});
		new ThreeShadows(store);
	}));
});
