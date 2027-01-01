// Photographs the loaded world straight down, a square at a time, for the map image.
//
// The camera has no perspective, so the squares join without seams, and it is moved like a player over the ground, so
// that terrain, forests and buildings load their full detail around it. Light, sky and sea are the map's own: the same
// world always gives the same picture, and only squares that changed get new files.

import { Color, NoToneMapping, OrthographicCamera, Vector3 } from 'three';
import { GroundBoundLodBox } from '../../client/js/game/world/lod/GroundBoundLodBox.js';
import { loadBatchGeometry } from '../../client/js/3d/three/assets/BatchGeometries.js';
import { activeScopes } from '../../client/js/application/load/LoadTracker.js';
import { notifyLowFrequencySpatial } from '../../client/js/game/player/PlayerCamera.js';
import { pageStats } from '../../client/js/3d/three/terrain/TerrainPages.js';
import { getTerrainEditAccess } from '../../client/js/3d/three/terrain/TerrainEditing.js';
import { getEnvironment, setCamera, worldSystems } from '../../client/js/3d/three/ThreeContext.js';
import { addCameraCallback } from '../../client/js/application/utils/FrameCallbacks.js';

const SUPERSAMPLE = 2;
const CAMERA_HEIGHT = 200;              // m; what loads around the camera goes by its distance
const DEPTH = 6000;                     // m above and below the camera that is drawn
const DETAIL_FOV = 0.5;                 // degrees: trees and buildings are as large on screen as from close by, so none is simpler
const SETTLE_FRAMES = 6;                // without a change, before a square is photographed
const FIRST_SETTLE_FRAMES = 60;         // before the first: the sites of the world are still being read
const MAX_FRAMES = 1200;
const LIGHT = { from: new Vector3(-1, 1.1, -1).normalize(), sun: 3.8, ambient: 1.25 }; // from the north-west, as on maps
const BATCHES = ['batch_trees_leafy', 'batch_trees_palm', 'batch_structure_shapes'];

// Sea colours by depth (m): deep water is the colour around the map (ui_map worldmap.background).
const SEA_DEEP = [66, 71, 98], SEA_SHALLOW = [88, 140, 168];
const SEA_FADE = 45;
const SHORE_ALPHA = 0.45;             // of the water at the shore ...
const OPAQUE_DEPTH = 7;               // ... and nothing shows through it here (m)

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

class WorldCamera {
	/** side: metres a square is wide; pixels: of its picture. Before the terrain loads: its grids keep the camera. */
	constructor(store, side, pixels) {
		this.store = store;
		this.side = side;
		this.pixels = pixels;
		this.batches = {};
		for (const name of BATCHES) loadBatchGeometry(name, (batch) => { this.batches[name] = batch; });
		loadBatchGeometry('batch_vegetation', (batch) => { this.plants = batch; });

		const half = side / 2;
		const camera = this.camera = new OrthographicCamera(-half, half, half, -half, -DEPTH, DEPTH);
		camera.fov = DETAIL_FOV;
		camera.aspect = 1;
		camera.up.set(0, 0, -1);
		store.scene.add(camera);
		setCamera(camera);
		this.countPipelines();

		// Every tree in the square is drawn, near the camera or not.
		GroundBoundLodBox.prototype.testLodBoxVisibility = function(position) {
			const reach = half + this.sideSize;
			const inside = Math.abs(this.center.x - position.x) < reach && Math.abs(this.center.z - position.z) < reach;
			this.lodLevel = inside ? this.lodLevels : 0;
			this.callLodUpdate();
			return inside;
		};
	}

	/** What is drawn for the first time appears once the browser has built its pipeline (BackgroundPipelines). */
	countPipelines() {
		this.building = 0;
		const device = this.store.renderer.backend.device, create = device.createRenderPipelineAsync;
		device.createRenderPipelineAsync = async (descriptor) => {
			this.building++;
			try {
				return await create.call(device, descriptor);
			} finally {
				this.building--;
			}
		};
	}

	/** Takes over the picture: size, tone and light. Each frame right before it is drawn. */
	setScene() {
		const { scene, renderer } = this.store;
		const size = this.pixels * SUPERSAMPLE, canvas = renderer.domElement;
		if (canvas.width !== size || canvas.height !== size) { // GameScreen sets it to the window's size
			renderer.setPixelRatio(1);
			renderer.setSize(size, size);
			this.camera.aspect = 1;
		}
		const { world } = getEnvironment();
		const systems = worldSystems;
		renderer.toneMapping = NoToneMapping;
		scene.fog = scene.background = scene.backgroundNode = scene.environment = scene.environmentNode = null;
		systems.ocean.call.setVisible(false);
		systems.clouds?.call.setVisible(false);
		const plants = this.plants?.call.getBatchedMesh();
		if (plants) plants.visible = false;
		getTerrainEditAccess().meshes.shadow.visible = false;
		world.sun.position.copy(LIGHT.from).multiplyScalar(1000);
		world.sun.color = new Color(1, 0.97, 0.9);
		world.sun.intensity = LIGHT.sun;
		world.sun.updateMatrixWorld();
		world.ambient.color.setRGB(0.85, 0.92, 1);
		world.ambient.intensity = LIGHT.ambient;
	}

	begin() {
		addCameraCallback(() => this.setScene());
	}

	/** Changes while something in view still loads. */
	sceneState() {
		const counts = BATCHES.map((name) => this.batches[name]?.call.getBatchedMesh()?.instanceCount ?? -1);
		return counts.join() + ' ' + this.building + ' ' + activeScopes().map((scope) => scope.label + scope.progress()).join();
	}

	/** Whether all of a square lies so deep that only water shows. */
	isSea(x, z) {
		const { heights, side, unitScale, heightOffset } = getTerrainEditAccess();
		const last = (from) => Math.min(side - 1, Math.ceil((from + this.side) / unitScale));
		for (let row = Math.floor(z / unitScale); row <= last(z); row++) {
			for (let column = Math.floor(x / unitScale); column <= last(x); column++) {
				if (heights[row * side + column] + heightOffset > -OPAQUE_DEPTH) return false;
			}
		}
		return true;
	}

	/** The picture of the square with its corner at (x, z): a canvas of pixels x pixels. */
	async photograph(x, z) {
		const canvas = new OffscreenCanvas(this.pixels, this.pixels);
		const context = canvas.getContext('2d', { willReadFrequently: true });
		if (!this.isSea(x, z)) await this.photographLand(context, x, z);
		this.drawSea(context, x, z);
		return canvas;
	}

	async photographLand(context, x, z) {
		const { camera } = this;
		camera.position.set(x + this.side / 2, CAMERA_HEIGHT, z + this.side / 2);
		camera.lookAt(camera.position.x, 0, camera.position.z);
		camera.updateProjectionMatrix();
		const start = performance.now() / 1000;
		const settle = this.started ? SETTLE_FRAMES : FIRST_SETTLE_FRAMES;
		this.started = true;
		let state = null;
		for (let frame = 0, still = 0; still < settle && frame < MAX_FRAMES; frame++) {
			notifyLowFrequencySpatial(camera.position); // the sites near: their documents may have just arrived
			await nextFrame();
			const now = this.sceneState();
			const pages = pageStats();
			const groundReady = pages.wantedAt > start && pages.wantedMissing + pages.loading === 0;
			still = now === state && groundReady && this.building === 0 && activeScopes().length === 0 ? still + 1 : 0;
			state = now;
		}
		context.imageSmoothingQuality = 'high';
		await nextFrame(); // the loop draws first: the canvas still has the frame
		context.drawImage(this.store.renderer.domElement, 0, 0, this.pixels, this.pixels);
	}

	/** Water by the depth of the ground. */
	drawSea(context, x, z) {
		const { heights, side, unitScale, heightOffset } = getTerrainEditAccess();
		const image = context.getImageData(0, 0, this.pixels, this.pixels), rgba = image.data;
		const metres = this.side / this.pixels;
		let changed = false;
		for (let py = 0, i = 0; py < this.pixels; py++) {
			const v = Math.min(side - 1.001, (z + (py + 0.5) * metres) / unitScale), z0 = Math.floor(v), fv = v - z0;
			for (let px = 0; px < this.pixels; px++, i += 4) {
				const u = Math.min(side - 1.001, (x + (px + 0.5) * metres) / unitScale), x0 = Math.floor(u), fu = u - x0;
				const at = z0 * side + x0;
				const near = heights[at] * (1 - fu) + heights[at + 1] * fu;
				const far = heights[at + side] * (1 - fu) + heights[at + side + 1] * fu;
				const depth = -(near * (1 - fv) + far * fv + heightOffset);
				if (depth <= 0) continue;
				changed = true;
				const deep = Math.min(1, depth / SEA_FADE) ** 0.6;
				const cover = Math.min(1, SHORE_ALPHA + (1 - SHORE_ALPHA) * depth / OPAQUE_DEPTH);
				rgba[i + 3] = 255;
				for (let c = 0; c < 3; c++) {
					const sea = SEA_SHALLOW[c] + (SEA_DEEP[c] - SEA_SHALLOW[c]) * deep;
					rgba[i + c] += (sea - rgba[i + c]) * cover;
				}
			}
		}
		if (changed) context.putImageData(image, 0, 0);
	}
}

export { WorldCamera };
