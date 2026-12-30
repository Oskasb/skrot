// 3D view of the world for the World editor: every terrain instance as a mesh at its global origin (from its height
// grid, downsampled), the sea at height 0, an orbit camera. Renders on demand (camera moves, world changes).

import {
	BoxHelper, BufferAttribute, BufferGeometry, Color, DirectionalLight, Fog, Group, HemisphereLight, Mesh,
	MeshStandardNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer
} from 'three';
import { OrbitControls } from '../../libs/jsm/controls/OrbitControls.js';

/** Height colours, as the 2D relief (without its hillshade: the 3D view is lit). */
function heightColor(h, out) {
	let r, g, b;
	if (h < 0) { const d = Math.min(1, -h / 200); r = 70 - 30 * d; g = 110 - 40 * d; b = 120 - 30 * d; }
	else if (h < 6) { r = 200; g = 190; b = 140; }
	else if (h < 400) { const t = h / 400; r = 70 + 40 * t; g = 120 - 10 * t; b = 60 + 10 * t; }
	else if (h < 1200) { const t = (h - 400) / 800; r = 110 + 40 * t; g = 110 + 20 * t; b = 70 + 50 * t; }
	else { r = 220; g = 222; b = 226; }
	out[0] = r / 255; out[1] = g / 255; out[2] = b / 255;
}

/** Terrain mesh geometry in the terrain's local frame: x and z from 0 to extent, heights in metres. */
function terrainGeometry(grid, size, extent) {
	const positions = new Float32Array(size * size * 3);
	const colors = new Float32Array(size * size * 3);
	const c = [0, 0, 0];
	for (let j = 0; j < size; j++) {
		for (let i = 0; i < size; i++) {
			const k = j * size + i, h = grid[k];
			positions[k * 3] = (i / (size - 1)) * extent;
			positions[k * 3 + 1] = h;
			positions[k * 3 + 2] = (j / (size - 1)) * extent;
			heightColor(h, c);
			colors.set(c, k * 3);
		}
	}
	const index = new Uint32Array((size - 1) * (size - 1) * 6);
	let n = 0;
	for (let j = 0; j < size - 1; j++) {
		for (let i = 0; i < size - 1; i++) {
			const a = j * size + i, b = a + 1, d = a + size, e = d + 1;
			index[n++] = a; index[n++] = d; index[n++] = b;
			index[n++] = b; index[n++] = d; index[n++] = e;
		}
	}
	const geo = new BufferGeometry();
	geo.setAttribute('position', new BufferAttribute(positions, 3));
	geo.setAttribute('color', new BufferAttribute(colors, 3));
	geo.setIndex(new BufferAttribute(index, 1));
	geo.computeVertexNormals();
	return geo;
}

class WorldView3D {
	constructor(container) {
		this.container = container;
		this.scene = new Scene();
		this.scene.background = new Color(0x9ec7e4);
		this.scene.fog = new Fog(0x9ec7e4, 60000, 220000);
		this.camera = new PerspectiveCamera(45, 1, 20, 400000);
		this.scene.add(new HemisphereLight(0xdfefff, 0x4a5a3a, 1.4));
		const sun = new DirectionalLight(0xfff3dd, 2.2);
		sun.position.set(-1, 1.2, -0.6);
		this.scene.add(sun);
		this.material = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
		this.sea = new Mesh(new PlaneGeometry(1, 1), new MeshStandardNodeMaterial({ color: 0x1b5f8c, roughness: 0.35, metalness: 0, transparent: true, opacity: 0.82 }));
		this.sea.rotation.x = -Math.PI / 2;
		this.scene.add(this.sea);
		this.terrains = new Group();
		this.scene.add(this.terrains);
		this.geometries = {};   // heights id -> geometry (shared by the instances of a dataset)
		this.meshes = {};       // instance id -> mesh
		this.selection = null;
		this.fitted = false;
		this.ready = false;

		this.renderer = new WebGPURenderer({ antialias: true });
		this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
		container.appendChild(this.renderer.domElement);
		this.controls = new OrbitControls(this.camera, this.renderer.domElement);
		this.controls.enableDamping = false;
		this.controls.maxPolarAngle = Math.PI * 0.49;
		this.controls.addEventListener('change', () => this.render());
		new ResizeObserver(() => this.resize()).observe(container);
		this.renderer.init().then(() => { this.ready = true; this.resize(); });
	}

	resize() {
		const w = this.container.clientWidth, h = this.container.clientHeight;
		if (!w || !h) return;
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(w, h, false);
		this.render();
	}

	render() {
		if (this.ready) this.renderer.render(this.scene, this.camera);
	}

	/**
	 * Matches the scene to the world: instances [{id, terrain, origin}], terrains {id: {grid, gridSize, extent,
	 * heightsDoc}}, the selected instance id and the world bounds {x0, z0, x1, z1}.
	 */
	sync(instances, terrains, selectedId, bounds) {
		const seen = new Set();
		for (const inst of instances) {
			const t = terrains[inst.terrain];
			if (!t || !t.grid) continue;
			const key = t.heightsDoc.data.id;
			if (!this.geometries[key]) this.geometries[key] = terrainGeometry(t.grid, t.gridSize, t.extent);
			let mesh = this.meshes[inst.id];
			if (!mesh || mesh.geometry !== this.geometries[key]) {
				if (mesh) this.terrains.remove(mesh);
				mesh = new Mesh(this.geometries[key], this.material);
				this.meshes[inst.id] = mesh;
				this.terrains.add(mesh);
			}
			mesh.position.set(inst.origin[0], 0, inst.origin[1]);
			mesh.updateMatrixWorld();
			seen.add(inst.id);
		}
		for (const id of Object.keys(this.meshes)) {
			if (!seen.has(id)) { this.terrains.remove(this.meshes[id]); delete this.meshes[id]; }
		}
		// Sea across the world and around it.
		const margin = 30000;
		const w = bounds.x1 - bounds.x0 + margin * 2, d = bounds.z1 - bounds.z0 + margin * 2;
		this.sea.scale.set(w, d, 1);
		this.sea.position.set((bounds.x0 + bounds.x1) / 2, 0, (bounds.z0 + bounds.z1) / 2);
		// Outline of the selected terrain.
		if (this.selection) { this.scene.remove(this.selection); this.selection.geometry.dispose(); this.selection = null; }
		const sel = selectedId && this.meshes[selectedId];
		if (sel) {
			this.selection = new BoxHelper(sel, 0x38bdf8);
			this.scene.add(this.selection);
		}
		if (!this.fitted && instances.length) { this.fit(bounds); this.fitted = true; }
		this.render();
	}

	/** Looks at the whole world from the south, above. */
	fit(bounds) {
		const cx = (bounds.x0 + bounds.x1) / 2, cz = (bounds.z0 + bounds.z1) / 2;
		// Far enough that the world's width fits the view horizontally and its depth vertically, seen from about 30 degrees up.
		const w = bounds.x1 - bounds.x0, d = bounds.z1 - bounds.z0;
		const vHalf = (this.camera.fov * Math.PI / 180) / 2;
		const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
		const dist = Math.max((w * 0.8) / Math.tan(hHalf), (d * 0.8) / Math.tan(vHalf) + d * 0.5);
		this.controls.target.set(cx, 0, cz);
		this.camera.position.set(cx, dist * 0.5, cz + dist * 0.866);
		this.controls.update();
		this.render();
	}
}

export { WorldView3D };
