// The Points tab: position and rotation of a vehicle's dynamic points (vehicles:Point: views, hardpoints, lights,
// engines, surfaces), edited live on the running piece.
//
// In edit mode the vehicle is held still, a click in the view selects a point and a gizmo moves or turns it. Moving goes
// along the vehicle's axes, turning around the point's own.
//
// A point with "bone" is stored in the axes of that bone. A point with "mirror" stores a left/right pair: the partner is
// derived from it (client/js/3d/three/assets/PointMirror.js), so an edit to either one is written to the owner and moves both.

import { Euler, Matrix4, Object3D, Quaternion, Vector2, Vector3 } from 'three';
import { TransformControls } from '../../libs/jsm/controls/TransformControls.js';
import { evt } from '../../client/js/application/event/evt.js';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { mirrorPointConfig } from '../../client/js/3d/three/assets/PointMirror.js';
import { fetchDoc } from '../shared/contentClient.js';
import { SaveBar } from './saveBar.js';
import { numberRow, round } from './shapeUtils.js';
import { addToScene } from '../../client/js/3d/three/ThreeContext.js';

const DEG = 180 / Math.PI;
const PICK_RADIUS = 14; // px
const MODES = [['translate', 'Move', 'W'], ['rotate', 'Turn', 'E']];
const roundRad = (v) => Math.round(v * 1e5) / 1e5 || 0;

const cross = { pos: new Vector3(), color: 'GREY', size: 1 };
const line = { from: new Vector3(), to: new Vector3(), color: 'CYAN' };
const euler = new Euler();
const quat = new Quaternion();
const vec = new Vector3();

/** The other side's pos and rot of a mirrored pair; the reflection is its own inverse. */
function reflect({ pos, rot }) {
	const m = mirrorPointConfig({ id: 'a', mirror: 'b', pos, rot });
	return { pos: m.pos, rot: m.rot };
}

class PointEditor {
	/**
	 * @param {HTMLElement} root
	 * @param {object} piece  the running ControllablePiece
	 * @param {Box3} bounds  of the vehicle, in its own axes
	 * @param {{camera, dom, setOrbit: function(boolean)}} view  the 3D view
	 */
	constructor(root, piece, bounds, view) {
		this.root = root;
		this.piece = piece;
		this.bounds = bounds;
		this.view = view;
		this.editing = false;
		this.mode = 'translate';
		this.items = []; // { id, group, rec, derived }: derived is the partner that rec's mirror stands for
		this.selected = null; // point id
		this.build();
		this.setupGizmo();
	}

	async load() {
		const revert = !!this.bar;
		const vehicle = await fetchDoc(this.piece.json.controllable);
		const lists = await Promise.all((vehicle.doc.data.points || []).map(async (entryId) => {
			const entry = (await fetchDoc(entryId)).doc.data;
			const list = (await fetchDoc(entry.file)).doc.data;
			const recs = await Promise.all((list.items || []).map(fetchDoc));
			return recs.flatMap((rec) => {
				const { entry_id: id, mirror } = rec.doc.data;
				const item = { id, group: entry.entry_id, rec, derived: false };
				return mirror ? [item, { ...item, id: mirror, derived: true }] : [item];
			});
		}));
		this.items = lists.flat();
		if (!this.item) this.selected = this.items.length ? this.items[0].id : null;
		if (revert) for (const item of this.items) this.apply(item);
		this.root.querySelector('.pt-save').innerHTML = '';
		this.bar = new SaveBar(this.root.querySelector('.pt-save'), () => this.load());
		this.renderList();
		this.selectionChanged();
	}

	hasUnsavedChanges() {
		return !!this.bar && this.bar.hasUnsavedChanges();
	}

	get item() { return this.items.find((p) => p.id === this.selected); }

	/** The running DynamicPoint, or null while its list loads. */
	runtime(item) { return this.piece.getDynamicPoint(item.id); }

	// ------------------------------------------------------------------------------------------ data

	/** pos and rot of a point as it runs; for a derived partner, reflected from its owner. */
	read(item) {
		const { pos, rot } = item.rec.doc.data;
		return item.derived ? reflect({ pos, rot }) : { pos: pos.slice(), rot: rot.slice() };
	}

	write(item, values) {
		Object.assign(item.rec.doc.data, item.derived ? reflect(values) : values);
		for (const p of this.items) {
			if (p.rec !== item.rec) continue;
			this.apply(p);
			this.showPosition(p);
		}
		this.bar.mark(item.rec);
	}

	/** Gives the running point its edited values. */
	apply(item) {
		const point = this.runtime(item);
		if (!point) return;
		Object.assign(point.json, this.read(item));
		point.call.refreshConfig();
		point.updateDynamicPoint();
	}

	/**
	 * The axes a point's pos and rot are given in, in the world: { matrix (of pos), quaternion (of rot) }. They differ on
	 * points with "factors", which follow their bone's rotation only in part. Measured on the running point, so that
	 * DynamicPoint alone decides how a point is placed.
	 */
	parentFrame(item) {
		const point = this.runtime(item);
		const at = (...pos) => {
			Object.assign(point.json, { pos, rot: [0, 0, 0] });
			point.call.refreshConfig();
			point.updateDynamicPoint();
			return point.getPos().clone();
		};
		const origin = at(0, 0, 0);
		const quaternion = point.getQuat().clone();
		const axes = [at(1, 0, 0), at(0, 1, 0), at(0, 0, 1)].map((p) => p.sub(origin));
		this.apply(item);
		return { matrix: new Matrix4().makeBasis(...axes).setPosition(origin), quaternion };
	}

	// ------------------------------------------------------------------------------------------ panel

	build() {
		this.root.innerHTML = `
			<button class="wide sh-edit"></button>
			<div class="sh-tools" hidden>
				<div class="segmented sh-mode">${MODES.map(([mode, label, key]) => `<button data-mode="${mode}" title="Key ${key}">${label}</button>`).join('')}</div>
				<div class="muted small">Click a point to select it, again for another one at the same place. Esc stops. The vehicle is held still.</div>
			</div>
			<div class="pt-scroll"><table class="sp-list pt-list"></table></div>
			<div class="pt-about muted small"></div>
			<div class="pt-point"></div>
			<div class="pt-save"></div>`;
		this.root.querySelectorAll('.sh-mode button').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.mode)));
		this.root.querySelector('.sh-edit').addEventListener('click', () => this.setEditing(!this.editing));
	}

	renderList() {
		const table = this.root.querySelector('.pt-list');
		table.innerHTML = this.items.length ? '' : '<tr><td>This vehicle has no points.</td></tr>';
		this.rows = new Map(); // point id -> table row
		let group = null;
		for (const item of this.items) {
			if (item.group !== group) {
				group = item.group;
				const th = document.createElement('th');
				th.colSpan = 2;
				th.textContent = group.replace(/_/g, ' ').toLowerCase();
				table.insertRow().appendChild(th);
			}
			const tr = table.insertRow();
			tr.addEventListener('click', () => this.select(item.id));
			const pick = document.createElement('button');
			pick.textContent = item.id;
			tr.insertCell().appendChild(pick);
			tr.insertCell();
			this.rows.set(item.id, tr);
			this.showPosition(item);
		}
	}

	showPosition(item) {
		this.rows.get(item.id).cells[1].textContent = this.read(item).pos.map(round).join(', ');
	}

	renderPoint() {
		const box = this.root.querySelector('.pt-point');
		const about = this.root.querySelector('.pt-about');
		box.innerHTML = about.textContent = '';
		const { item } = this;
		if (!item) return;
		const { bone, mirror, entry_id: owner } = item.rec.doc.data;
		about.textContent = [
			bone ? `Attached to the bone ${item.derived ? this.runtime(item)?.json.bone || bone : bone}: the values are in the bone's axes.` : '',
			mirror ? `Mirrored pair: ${item.derived ? owner : mirror} moves with it.` : '',
		].filter(Boolean).join(' ');

		const values = this.read(item);
		const reach = Math.ceil(this.bounds.getSize(vec).length() / 2);
		const labels = bone ? ['x', 'y', 'z'] : ['x (left +)', 'y (up +)', 'z (nose +)'];
		const set = (key, k, v) => {
			const now = this.read(item);
			now[key][k] = v;
			this.write(item, now);
		};
		labels.forEach((label, k) => {
			const value = values.pos[k];
			const lo = bone ? -reach : this.bounds.min.getComponent(k), hi = bone ? reach : this.bounds.max.getComponent(k);
			box.appendChild(numberRow([label, Math.floor(Math.min(lo, value) - 2), Math.ceil(Math.max(hi, value) + 2), 0.01, value, (v) => set('pos', k, v)], () => {}));
		});
		['Turn x (°)', 'Turn y (°)', 'Turn z (°)'].forEach((label, k) => {
			box.appendChild(numberRow([label, -180, 180, 0.5, round(values.rot[k] * DEG), (v) => set('rot', k, roundRad(v / DEG))], () => {}));
		});
	}

	select(id) {
		this.selected = id;
		this.selectionChanged();
	}

	setEditing(on) {
		if (!this.bar) return;
		this.editing = on;
		this.selectionChanged();
	}

	setMode(mode) {
		this.mode = mode;
		this.selectionChanged();
	}

	/** Another point or mode: the list, the fields, the gizmo and the buttons follow. */
	selectionChanged() {
		const edit = this.root.querySelector('.sh-edit');
		edit.textContent = this.editing ? 'Stop editing in the view' : 'Edit in the view';
		edit.classList.toggle('active', this.editing);
		this.root.querySelector('.sh-tools').hidden = !this.editing;
		this.root.querySelectorAll('.sh-mode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === this.mode));
		for (const [id, tr] of this.rows) tr.classList.toggle('selected', id === this.selected);
		this.rows.get(this.selected)?.scrollIntoView({ block: 'nearest' });
		this.renderPoint();
		this.gizmo.setMode(this.mode);
		if (this.editing && this.item && this.runtime(this.item)) {
			this.placeProxy();
			this.gizmo.attach(this.proxy);
		} else this.gizmo.detach();
	}

	// ------------------------------------------------------------------------------------------ gizmo and picking

	setupGizmo() {
		this.proxy = new Object3D(); // the gizmo's target, in the world
		addToScene(this.proxy);
		this.gizmo = new TransformControls(this.view.camera, this.view.dom);
		this.gizmo.setSpace('local');
		this.gizmo.setSize(0.9);
		addToScene(this.gizmo.getHelper());
		this.gizmo.addEventListener('dragging-changed', (e) => this.view.setOrbit(!e.value));
		this.gizmo.addEventListener('objectChange', () => this.dragged());

		let down = null;
		this.view.dom.addEventListener('pointerdown', (e) => {
			down = this.editing && e.button === 0 && this.gizmo.axis === null ? { x: e.clientX, y: e.clientY } : null;
		});
		this.view.dom.addEventListener('pointerup', (e) => {
			if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4) this.pick(e.clientX, e.clientY);
		});
		window.addEventListener('keydown', (e) => {
			if (!this.editing || this.gizmo.dragging || e.ctrlKey || e.metaKey || e.altKey) return;
			if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return;
			const mode = MODES.find(([, , key]) => key.toLowerCase() === e.key.toLowerCase());
			if (mode) this.setMode(mode[0]);
			else if (e.key === 'Escape') this.setEditing(false);
		});
	}

	placeProxy() {
		const point = this.runtime(this.item);
		point.updateDynamicPoint();
		this.proxy.position.copy(point.getPos());
		this.proxy.quaternion.copy(this.mode === 'translate' ? this.piece.getObj3d().quaternion : point.getQuat());
		this.proxy.updateMatrixWorld(true);
	}

	/** The gizmo moved the proxy: write what changed, in the point's parent axes. */
	dragged() {
		const { item } = this;
		if (!item || !this.runtime(item)) return;
		const frame = this.parentFrame(item);
		const values = this.read(item);
		if (this.gizmo.mode === 'translate') {
			values.pos = vec.copy(this.proxy.position).applyMatrix4(frame.matrix.invert()).toArray().map(round);
		} else {
			quat.copy(frame.quaternion).invert().multiply(this.proxy.quaternion);
			values.rot = euler.setFromQuaternion(quat, 'XYZ').toArray().slice(0, 3).map(roundRad);
		}
		this.write(item, values);
		this.renderPoint();
	}

	/** Selects the point nearest to a click; when that one is selected already, the next one near it. */
	pick(x, y) {
		const rect = this.view.dom.getBoundingClientRect();
		const click = new Vector2(x - rect.left, y - rect.top);
		const hits = [];
		for (const item of this.items) {
			const point = this.runtime(item);
			if (!point) continue;
			point.updateDynamicPoint();
			vec.copy(point.getPos()).project(this.view.camera);
			if (vec.z < -1 || vec.z > 1) continue; // behind the camera
			const distance = Math.hypot((vec.x + 1) / 2 * rect.width - click.x, (1 - vec.y) / 2 * rect.height - click.y);
			if (distance <= PICK_RADIUS) hits.push({ id: item.id, distance });
		}
		if (!hits.length) return;
		hits.sort((a, b) => a.distance - b.distance);
		const at = hits.findIndex((h) => h.id === this.selected);
		this.select(hits[(at + 1) % hits.length].id);
	}

	// ------------------------------------------------------------------------------------------ per frame

	/** @param {boolean} open  the Points tab is showing */
	update(open) {
		if (!this.bar) return;
		if (this.editing && !open) this.setEditing(false);
		if (!this.editing) return;
		const { item } = this;
		if (item && this.runtime(item) && !this.gizmo.dragging) this.placeProxy();
		for (const p of this.items) this.draw(p, item);
	}

	/** A cross with a line along the point's +Z, about the same size on screen at any distance. */
	draw(p, selected) {
		const point = this.runtime(p);
		if (!point) return;
		point.updateDynamicPoint();
		const size = point.getPos().distanceTo(this.view.camera.position) * 0.012;
		cross.pos.copy(point.getPos());
		cross.size = size;
		cross.color = p === selected ? 'MAGENTA' : selected && p.rec === selected.rec ? 'YELLOW' : 'WHITE';
		evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, cross);
		line.from.copy(cross.pos);
		line.to.set(0, 0, size * 2.5).applyQuaternion(point.getQuat()).add(cross.pos);
		evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
	}
}

export { PointEditor };
