// The Shapes tab: the collision shapes (collisionEditor.js) and the buoyancy and splash points (splashEditor.js) of a
// vehicle's physical body. Both live in one physics:PhysicalBody document, so they share it, its Save and its Revert.
//
// The shapes are drawn as lines over the vehicle (toggles in the sidebar, in any tab). In edit mode the vehicle is held
// still, a click in the view selects a shape and a gizmo moves, turns or resizes it.

import { Matrix4, Object3D, Ray, Raycaster, Vector2, Vector3 } from 'three';
import { TransformControls } from '../../libs/jsm/controls/TransformControls.js';
import { evt } from '../../client/js/application/event/evt.js';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { fetchDoc } from '../shared/contentClient.js';
import { CollisionEditor } from './collisionEditor.js';
import { SaveBar } from './saveBar.js';
import { SplashEditor } from './splashEditor.js';
import { addToScene } from '../../client/js/3d/three/ThreeContext.js';

const line = { from: new Vector3(), to: new Vector3(), color: 'WHITE' };
const shape = new Object3D(); // scratch: a shape in the vehicle's axes
const vehicleMatrix = new Matrix4();
const matrix = new Matrix4();
const ONE = new Vector3(1, 1, 1);
const MODES = [['translate', 'Move', 'W'], ['rotate', 'Turn', 'E'], ['scale', 'Size', 'R']];

class ShapeEditor {
	/**
	 * @param {HTMLElement} root
	 * @param {object} piece  the running ControllablePiece
	 * @param {Box3} bounds  of the vehicle, in its own axes
	 * @param {{camera, dom, setOrbit: function(boolean)}} view  the 3D view
	 * @param {{showCollision: boolean, showBuoyancy: boolean, shapeKind: string}} settings  the tool's settings
	 */
	constructor(root, piece, bounds, view, settings) {
		this.root = root;
		this.piece = piece;
		this.bounds = bounds;
		this.view = view;
		this.settings = settings;
		this.editing = false;
		this.mode = 'translate'; // asked for; a shape that cannot do it is moved instead
		this.build();
		this.lists = {
			collision: new CollisionEditor(root.querySelector('[data-list=collision]'), piece, bounds, this),
			buoyancy: new SplashEditor(root.querySelector('[data-list=buoyancy]'), piece, bounds, this),
		};
		this.setupGizmo();
	}

	get doc() { return this.rec.doc.data; }
	get kind() { return this.lists[this.settings.shapeKind] ? this.settings.shapeKind : 'collision'; }
	get active() { return this.lists[this.kind]; }

	async load() {
		const revert = !!this.rec;
		this.rec = await fetchDoc(this.piece.assetInstance.physicalId);
		if (!this.doc.buoyancy) this.doc.buoyancy = [];
		if (!this.doc.shapes) this.doc.shapes = [];
		await this.lists.collision.load();
		this.lists.buoyancy.load();
		if (revert) this.lists.collision.apply(true);
		this.root.querySelector('.sh-save').innerHTML = '';
		this.bar = new SaveBar(this.root.querySelector('.sh-save'), () => this.load());
		this.setKind(this.kind);
	}

	hasUnsavedChanges() {
		return !!this.bar && this.bar.hasUnsavedChanges();
	}

	mark() {
		this.bar.mark(this.rec);
	}

	// ------------------------------------------------------------------------------------------ panel

	build() {
		this.root.innerHTML = `
			<div class="segmented sh-kind"><button data-kind="collision">Collision</button><button data-kind="buoyancy">Buoyancy, splashes</button></div>
			<button class="wide sh-edit"></button>
			<div class="sh-tools" hidden>
				<div class="segmented sh-mode">${MODES.map(([mode, label, key]) => `<button data-mode="${mode}" title="Key ${key}">${label}</button>`).join('')}</div>
				<div class="muted small">Click a shape to select it, again for one behind it. Delete removes it, Esc stops. The vehicle is held still.</div>
			</div>
			<div data-list="collision"></div>
			<div data-list="buoyancy"></div>
			<div class="sh-save"></div>`;
		this.root.querySelectorAll('.sh-kind button').forEach((b) => b.addEventListener('click', () => this.setKind(b.dataset.kind)));
		this.root.querySelectorAll('.sh-mode button').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.mode)));
		this.root.querySelector('.sh-edit').addEventListener('click', () => this.setEditing(!this.editing));
	}

	setKind(kind) {
		this.settings.shapeKind = kind;
		this.root.querySelectorAll('.sh-kind button').forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
		this.root.querySelectorAll('[data-list]').forEach((el) => { el.hidden = el.dataset.list !== kind; });
		this.active.refresh();
		this.selectionChanged();
	}

	setEditing(on) {
		if (!this.rec) return;
		this.editing = on;
		this.selectionChanged();
	}

	setMode(mode) {
		this.mode = mode;
		this.selectionChanged();
	}

	/** Another shape, list or mode: the gizmo and the buttons follow. */
	selectionChanged() {
		const list = this.active;
		const allowed = list.items[list.selected] ? list.modes(list.selected) : [];
		const mode = allowed.includes(this.mode) ? this.mode : 'translate';
		this.root.querySelector('.sh-edit').textContent = this.editing ? 'Stop editing in the view' : 'Edit in the view';
		this.root.querySelector('.sh-edit').classList.toggle('active', this.editing);
		this.root.querySelector('.sh-tools').hidden = !this.editing;
		this.root.querySelectorAll('.sh-mode button').forEach((b) => {
			b.disabled = !allowed.includes(b.dataset.mode);
			b.classList.toggle('active', b.dataset.mode === mode);
		});
		this.gizmo.setMode(mode);
		if (this.editing && allowed.length) {
			this.placeProxy();
			this.gizmo.attach(this.proxy);
		} else this.gizmo.detach();
	}

	// ------------------------------------------------------------------------------------------ gizmo and picking

	setupGizmo() {
		this.anchor = new Object3D(); // the vehicle
		this.proxy = new Object3D(); // the selected shape in it; the gizmo's target
		this.anchor.add(this.proxy);
		addToScene(this.anchor);
		this.gizmo = new TransformControls(this.view.camera, this.view.dom);
		this.gizmo.setSpace('local');
		this.gizmo.setSize(0.9);
		addToScene(this.gizmo.getHelper());
		this.gizmo.addEventListener('dragging-changed', (e) => this.view.setOrbit(!e.value));
		this.gizmo.addEventListener('objectChange', () => {
			const list = this.active;
			if (!list.items[list.selected]) return;
			list.writeTransform(list.selected, this.proxy, this.gizmo.mode, this.gizmo.axis);
			list.edited();
			list.refresh();
		});

		const raycaster = new Raycaster();
		const pointer = new Vector2();
		let down = null;
		this.view.dom.addEventListener('pointerdown', (e) => {
			down = this.editing && e.button === 0 && this.gizmo.axis === null ? { x: e.clientX, y: e.clientY } : null;
		});
		this.view.dom.addEventListener('pointerup', (e) => {
			if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
			const rect = this.view.dom.getBoundingClientRect();
			pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
			raycaster.setFromCamera(pointer, this.view.camera);
			this.pick(raycaster.ray);
		});
		window.addEventListener('keydown', (e) => {
			if (!this.editing || this.gizmo.dragging || e.ctrlKey || e.metaKey || e.altKey) return;
			if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return;
			const mode = MODES.find(([, , key]) => key.toLowerCase() === e.key.toLowerCase());
			if (mode) this.setMode(mode[0]);
			else if (e.key === 'Delete') this.active.remove();
			else if (e.key === 'Escape') this.setEditing(false);
		});
	}

	placeProxy() {
		const list = this.active;
		if (list.items[list.selected]) list.readTransform(list.selected, this.proxy);
	}

	setVehicleMatrix() {
		const o = this.piece.getObj3d();
		vehicleMatrix.compose(o.position, o.quaternion, ONE);
	}

	/** Selects the nearest shape under the ray; when that one is selected already, the next one behind it. */
	pick(worldRay) {
		const list = this.active;
		const hits = [];
		const ray = new Ray();
		const point = new Vector3();
		this.setVehicleMatrix();
		list.items.forEach((_, i) => {
			const wire = list.wire(i);
			if (!wire) return;
			list.readTransform(i, shape);
			shape.updateMatrix();
			matrix.multiplyMatrices(vehicleMatrix, shape.matrix);
			ray.copy(worldRay).applyMatrix4(new Matrix4().copy(matrix).invert());
			let nearest = Infinity;
			for (let t = 0; t < wire.triangles.length; t += 3) {
				if (!ray.intersectTriangle(wire.triangles[t], wire.triangles[t + 1], wire.triangles[t + 2], false, point)) continue;
				nearest = Math.min(nearest, point.applyMatrix4(matrix).distanceTo(worldRay.origin));
			}
			if (nearest < Infinity) hits.push({ i, distance: nearest });
		});
		if (!hits.length) return;
		hits.sort((a, b) => a.distance - b.distance);
		const at = hits.findIndex((h) => h.i === list.selected);
		list.select(hits[(at + 1) % hits.length].i);
	}

	// ------------------------------------------------------------------------------------------ per frame

	/** @param {boolean} open  the Shapes tab is showing */
	update(now, open) {
		if (!this.rec) return;
		if (this.editing && !open) this.setEditing(false);
		if (open && this.kind === 'buoyancy') this.lists.buoyancy.updateRates(now);
		const o = this.piece.getObj3d();
		this.anchor.position.copy(o.position);
		this.anchor.quaternion.copy(o.quaternion);
		if (this.editing && !this.gizmo.dragging) this.placeProxy();
		this.anchor.updateMatrixWorld(true);
		if (this.settings.showCollision || (this.editing && this.kind === 'collision')) this.drawList(this.lists.collision);
		if (this.settings.showBuoyancy || (this.editing && this.kind === 'buoyancy')) this.drawList(this.lists.buoyancy);
	}

	drawList(list) {
		this.setVehicleMatrix();
		list.items.forEach((_, i) => {
			const wire = list.wire(i);
			if (!wire) return;
			list.readTransform(i, shape);
			shape.updateMatrix();
			matrix.multiplyMatrices(vehicleMatrix, shape.matrix);
			line.color = list.color(i);
			for (let k = 0; k < wire.segments.length; k += 2) {
				line.from.copy(wire.segments[k]).applyMatrix4(matrix);
				line.to.copy(wire.segments[k + 1]).applyMatrix4(matrix);
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
			}
		});
	}
}

export { ShapeEditor };
