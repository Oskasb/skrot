// Makes the map image of a terrain (world:Terrain mapTiles) from the world as it is saved: every building, road and
// forest as the game draws them. The minimap and the world map show it.
//
// Open it from the launcher, or let the terrain tool run it after a save (#terrain=<id>&run=1, in a frame: it tells
// its parent { worldmap: 'progress' | 'ok' | 'error', text, progress }).

import { Timer } from 'three';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { initPools } from '../../client/js/application/utils/PoolUtils.js';
import { getFrame, initPipelineAPI, loadEditIndex } from '../../client/js/application/utils/DataUtils.js';
import { ThreeAPI } from '../../client/js/3d/three/ThreeAPI.js';
import { GameScreen } from '../../client/js/application/ui/GameScreen.js';
import { setRefDiv } from '../../client/js/application/ui/dom/DomUtils.js';
import { AmmoAPI } from '../../client/js/application/physics/AmmoAPI.js';
import { setPhysicalWorld } from '../../client/js/application/utils/PhysicsUtils.js';
import { activateSites } from '../../client/js/game/world/sites/SiteSystem.js';
import { setTerrainDataset, setTerrainGridSource } from '../../client/js/3d/three/terrain/ComputeTerrain.js';
import { fetchDoc } from '../shared/contentClient.js';
import { WorldCamera } from './worldCamera.js';

const TILE = 512;               // px, as MapTiles draws them
const METRES_PER_PIXEL = 2.5;
const QUALITY = 0.85;

const params = new URLSearchParams(location.hash.slice(1));
const terrainId = params.get('terrain') || 'terrain_w01_20';
const embedded = window.parent !== window;
const mapCanvas = document.getElementById('map');
const makeButton = document.getElementById('make');
let store = null;
let terrain = null;             // { data: world:Terrain, extent (m) }
let camera = null;

function tell(kind, text, progress = 0) {
	const status = document.getElementById('status');
	status.textContent = text;
	status.dataset.kind = kind;
	document.getElementById('progress').value = progress;
	if (embedded) window.parent.postMessage({ worldmap: kind, text, progress }, location.origin);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function encode(canvas) {
	const blob = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
	const url = await new Promise((resolve) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result);
		reader.readAsDataURL(blob);
	});
	return url.slice(url.indexOf(',') + 1);
}

/** Four tiles of a level (null: outside the map) as one of the next. */
function halve(tiles) {
	const canvas = new OffscreenCanvas(TILE, TILE), context = canvas.getContext('2d');
	context.imageSmoothingQuality = 'high';
	tiles.forEach((tile, i) => tile && context.drawImage(tile, (i % 2) * TILE / 2, (i >> 1) * TILE / 2, TILE / 2, TILE / 2));
	return canvas;
}

async function photographAll() {
	const side = Math.ceil(terrain.extent / (TILE * METRES_PER_PIXEL)); // tiles
	const preview = mapCanvas.getContext('2d');
	mapCanvas.width = mapCanvas.height = side * 64;
	const tiles = {};
	let level = new Map();
	for (let n = 0; n < side * side; n++) {
		while (embedded && window.parent.worldMapShouldWait?.()) await pause(300);
		const tx = n % side, ty = Math.floor(n / side);
		const canvas = await camera.photograph(tx * camera.side, ty * camera.side);
		level.set(`${tx}_${ty}`, canvas);
		preview.drawImage(canvas, tx * 64, ty * 64, 64, 64);
		tell('progress', `Photographing ${n + 1} of ${side * side}`, n / (side * side));
	}
	let levels = 0;
	for (let count = side; ; count = Math.ceil(count / 2), levels++) {
		for (const [key, canvas] of level) tiles[`${levels}_${key}.webp`] = await encode(canvas);
		await pause();
		if (count === 1) break;
		const next = new Map();
		for (let ty = 0; ty < count; ty += 2) {
			for (let tx = 0; tx < count; tx += 2) {
				next.set(`${tx / 2}_${ty / 2}`, halve([[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => level.get(`${tx + i}_${ty + j}`))));
			}
		}
		level = next;
	}
	return { terrain: terrainId, width: side * TILE, height: side * TILE, levels: levels + 1, tiles };
}

async function makeMap() {
	makeButton.disabled = true;
	try {
		const started = performance.now();
		const map = await photographAll();
		tell('progress', 'Saving…', 1);
		const res = await fetch('/api/content/map-tiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(map) });
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body.error || res.statusText);
		tell('ok', `Map saved: ${body.written} of ${body.written + body.unchanged} tiles changed (${Math.round((performance.now() - started) / 1000)} s)`, 1);
	} catch (error) {
		console.error(error);
		tell('error', `The map was not saved: ${error.message}`);
	}
	makeButton.disabled = false;
}

function startLoop() {
	const timer = new Timer(), frame = getFrame();
	function tick() {
		requestAnimationFrame(tick);
		timer.update();
		frame.tpf = Math.min(0.1, timer.getDelta());
		frame.elapsedTime = timer.getElapsed();
		frame.frame++;
		frame.avgTpf = window.ThreeAPI.getSetup().avgTpf || frame.tpf;
		frame.gameTime = frame.systemTime;
		frame.systemTime += frame.tpf;
		window.ThreeAPI.updateCamera();
		window.ThreeAPI.requestFrameRender(frame);
		evt.dispatch(ENUMS.Event.FRAME_READY, frame);
		window.ThreeAPI.applyDynamicGlobalUniforms();
		window.ThreeAPI.updateSceneMatrixWorld();
		window.ThreeAPI.applyPostrenderUpdates();
	}
	tick();
}

async function loadTerrain() {
	const data = (await fetchDoc(terrainId)).doc.data;
	const heights = (await fetchDoc(data.heights)).doc.data;
	terrain = { data, extent: heights.width * heights.spacing };
	setTerrainDataset(data.heights, data.ground);
	setTerrainGridSource(true); // the whole height grid: the sea is drawn from it
}

document.body.classList.toggle('embedded', embedded);
makeButton.addEventListener('click', makeMap);
evt.setEventKeys(ENUMS.Event);
initPools();
window.GameScreen = new GameScreen();
window.GameScreen.registerAppContainer(document.body);
window.ThreeAPI = new ThreeAPI();
setRefDiv(document.body);
window.AMMO = new Ammo();
window.AmmoAPI = new AmmoAPI(() => {
	setPhysicalWorld(window.AmmoAPI.initPhysics());
	tell('progress', 'Loading the world…');
	initPipelineAPI(() => loadEditIndex('data/json/index.json', () => {
		store = window.ThreeAPI.initThreeScene(document.getElementById('viewport'), 1, false);
		startLoop();
		window.ThreeAPI.initEnvironment(store, () => {
			store.renderer.init().then(() => {
				camera = new WorldCamera(store, TILE * METRES_PER_PIXEL, TILE);
				return loadTerrain();
			}).then(() => window.ThreeAPI.initComputeTerrain(() => {
				activateSites();
				camera.begin();
				window.worldCamera = camera;
				makeButton.disabled = false;
				tell('progress', `Ready: ${terrain.data.label || terrainId}`);
				if (params.get('run')) makeMap();
			}), (error) => tell('error', error.message));
		});
	}));
});
