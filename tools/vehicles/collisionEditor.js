// Collision shapes of a vehicle's physical body (physics:PhysicalBody shapes[0].children): the parts of its compound
// shape. The engine builds two kinds here: boxes (scale = full size) and convex hulls (asset = a model whose vertices
// are wrapped; the engine does not scale hulls). Rotations are radians in the document, applied X, then Y, then Z.
//
// One of the two lists of the Shapes tab; shapeEditor.js draws the shapes, moves them with the gizmo and saves them.

import { BufferAttribute, BufferGeometry, EdgesGeometry, Euler, Quaternion, Vector3 } from 'three';
import { ConvexGeometry } from '../../libs/jsm/geometries/ConvexGeometry.js';
import { loadIndex } from '../shared/contentClient.js';
import { BOX, numberRow, round } from './shapeUtils.js';

const DEG = 180 / Math.PI;
const APPLY_DELAY = 150; // ms; building a body's shape for every slider step would stutter
const roundRad = (v) => Math.round(v * 1e5) / 1e5 || 0;
const euler = new Euler();
const quat = new Quaternion();

/** Edges and faces of the hull physics wraps around a model's vertices. */
const hulls = new Map(); // asset id -> { segments, triangles } or null while loading
function hullOf(asset) {
	if (!hulls.has(asset)) {
		hulls.set(asset, null);
		window.AmmoAPI.getGeoBuffer(asset, (buffer) => {
			const points = [];
			for (let i = 0; i + 2 < buffer.length; i += 3) points.push(new Vector3(buffer[i], buffer[i + 1], buffer[i + 2]));
			const geometry = new ConvexGeometry(points);
			const flat = new BufferGeometry();
			flat.setAttribute('position', new BufferAttribute(geometry.attributes.position.array, 3));
			const list = (attribute) => Array.from({ length: attribute.count }, (_, i) => new Vector3().fromBufferAttribute(attribute, i));
			hulls.set(asset, { segments: list(new EdgesGeometry(flat, 5).attributes.position), triangles: list(flat.attributes.position) });
		});
	}
	return hulls.get(asset);
}

class CollisionEditor {
	constructor(root, piece, bounds, host) {
		this.root = root;
		this.piece = piece;
		this.bounds = bounds;
		this.host = host; // ShapeEditor
		this.selected = 0;
		this.timer = 0;
	}

	get body() { return this.host.doc.shapes[0]; }
	get items() { return (this.body && this.body.children) || []; }

	async load() {
		const index = await loadIndex();
		this.hullIds = Object.keys(index).filter((id) => /conv/.test(id) && index[id].format === 'glb' && !index[id].deleted)
			.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
		this.selected = Math.min(this.selected, Math.max(0, this.items.length - 1));
		this.render();
	}

	/** Gives the running body the edited shapes. */
	apply(now) {
		clearTimeout(this.timer);
		const run = () => {
			const body = this.piece.getAmmoBody();
			if (body && this.items.length) window.AmmoAPI.replaceBodyShape(body, JSON.parse(JSON.stringify(this.items)), this.body.mass);
		};
		if (now) run();
		else this.timer = setTimeout(run, APPLY_DELAY);
	}

	edited() {
		this.apply();
		this.host.mark();
	}

	select(i) {
		this.selected = i;
		this.refresh();
		this.host.selectionChanged();
	}

	refresh() {
		this.renderList();
		this.renderShape();
	}

	// ------------------------------------------------------------------------------------------ for the gizmo and view

	modes(i) { return this.items[i].shape === 'box' ? ['translate', 'rotate', 'scale'] : ['translate', 'rotate']; }

	color(i) { return i === this.selected && this.host.active === this ? 'MAGENTA' : this.items[i].shape === 'box' ? 'GREEN' : 'ORANGE'; }

	readTransform(i, object) {
		const c = this.items[i];
		object.position.fromArray(c.pos || [0, 0, 0]);
		object.quaternion.setFromEuler(euler.fromArray([...(c.rot || [0, 0, 0]).slice(0, 3), 'XYZ']));
		if (c.shape === 'box') object.scale.fromArray(c.scale);
		else object.scale.set(1, 1, 1);
	}

	writeTransform(i, object, mode) {
		const c = this.items[i];
		if (mode === 'translate') c.pos = object.position.toArray().map(round);
		if (mode === 'rotate') c.rot = euler.setFromQuaternion(quat.copy(object.quaternion), 'XYZ').toArray().slice(0, 3).map(roundRad);
		if (mode === 'scale' && c.shape === 'box') c.scale = object.scale.toArray().map((v) => Math.max(0.05, round(Math.abs(v))));
	}

	/** { segments, triangles } in the shape's own frame (boxes: unit size), or null while a hull loads. */
	wire(i) { return this.items[i].shape === 'box' ? BOX : hullOf(this.items[i].asset); }

	// ------------------------------------------------------------------------------------------ list

	insert(child) {
		this.items.push(child);
		this.edited();
		this.select(this.items.length - 1);
	}

	addBox() {
		const size = this.bounds.getSize(new Vector3()).multiplyScalar(0.2).toArray().map((v) => Math.max(0.2, round(v)));
		this.insert({ shape: 'box', scale: size, rot: [0, 0, 0], pos: this.bounds.getCenter(new Vector3()).toArray().map(round) });
	}

	addHull() {
		const asset = this.root.querySelector('.sh-hull').value;
		if (asset) this.insert({ shape: 'convex', asset, rot: [0, 0, 0], pos: [0, 0, 0] });
	}

	copy() {
		if (this.items[this.selected]) this.insert(JSON.parse(JSON.stringify(this.items[this.selected])));
	}

	mirror() {
		const c = this.items[this.selected];
		if (!c || c.shape !== 'box') return; // a hull's own geometry cannot be mirrored
		const m = JSON.parse(JSON.stringify(c));
		if (m.pos) m.pos[0] = -m.pos[0] || 0;
		if (m.rot) m.rot = [m.rot[0], -m.rot[1] || 0, -m.rot[2] || 0];
		this.insert(m);
	}

	remove() {
		if (this.items.length <= 1) {
			this.host.bar.setStatus('A vehicle needs at least one collision shape.', 'error');
			return;
		}
		this.items.splice(this.selected, 1);
		this.edited();
		this.select(Math.min(this.selected, this.items.length - 1));
	}

	render() {
		if (!this.body || !Array.isArray(this.body.children) || this.body.shape !== 'compound') {
			this.root.innerHTML = '<div class="muted small">This body is not made of collision parts, so there is nothing to edit.</div>';
			return;
		}
		this.root.innerHTML = `
			<div class="muted small">What the vehicle collides with. Splashes appear where these shapes meet the water.</div>
			<table class="sp-list"></table>
			<div class="le-buttons"><button data-do="addBox">Add box</button><button data-do="copy">Copy</button><button data-do="mirror" title="Add a copy on the other side (x to -x); boxes only">Mirror</button><button data-do="remove">Remove</button></div>
			<div class="le-buttons"><select class="sh-hull" aria-label="Hull model"></select><button data-do="addHull" title="Add a convex hull around this model">Add hull</button></div>
			<div class="sp-point"></div>`;
		const select = this.root.querySelector('.sh-hull');
		for (const id of this.hullIds) select.add(new Option(id, id));
		this.root.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', () => this[b.dataset.do]()));
		this.refresh();
	}

	renderList() {
		const table = this.root.querySelector('.sp-list');
		if (!table) return;
		table.innerHTML = '<tr><th>#</th><th>Shape</th><th>Position x, y, z</th><th>Size</th></tr>';
		this.items.forEach((c, i) => {
			const tr = table.insertRow();
			tr.classList.toggle('selected', i === this.selected);
			tr.addEventListener('click', () => this.select(i));
			const pick = document.createElement('button');
			pick.textContent = i + 1;
			pick.setAttribute('aria-label', `Select shape ${i + 1}`);
			tr.insertCell().appendChild(pick);
			const size = c.shape === 'box' ? c.scale.map(round).join(' × ') : '–';
			for (const text of [c.shape === 'box' ? 'box' : c.asset || c.shape, (c.pos || [0, 0, 0]).map(round).join(', '), size]) tr.insertCell().textContent = text;
		});
		const c = this.items[this.selected];
		this.root.querySelector('[data-do=mirror]').disabled = !c || c.shape !== 'box';
	}

	renderShape() {
		const box = this.root.querySelector('.sp-point');
		if (!box) return;
		box.innerHTML = '';
		const c = this.items[this.selected];
		if (!c) return;
		const { min, max } = this.bounds;
		const rows = [];
		const labels = ['x (left +)', 'y (up +)', 'z (nose +)'];
		labels.forEach((label, k) => {
			const lo = min.getComponent(k), hi = max.getComponent(k);
			const value = (c.pos || [0, 0, 0])[k];
			rows.push([label, Math.floor(Math.min(lo, value) - 2), Math.ceil(Math.max(hi, value) + 2), 0.05, value, (v) => { c.pos = c.pos || [0, 0, 0]; c.pos[k] = v; }]);
		});
		['Turn x (°)', 'Turn y (°)', 'Turn z (°)'].forEach((label, k) => {
			rows.push([label, -180, 180, 1, round((c.rot || [0, 0, 0])[k] * DEG), (v) => { c.rot = c.rot || [0, 0, 0]; c.rot[k] = roundRad(v / DEG); }]);
		});
		if (c.shape === 'box') {
			['Width (m)', 'Height (m)', 'Length (m)'].forEach((label, k) => {
				const extent = max.getComponent(k) - min.getComponent(k);
				rows.push([label, 0.05, Math.ceil(Math.max(extent * 1.2, c.scale[k], 1)), 0.05, c.scale[k], (v) => { c.scale[k] = Math.max(0.05, v); }, 0.05]);
			});
		}
		for (const row of rows) box.appendChild(numberRow(row, () => { this.edited(); this.renderList(); }));
	}
}

export { CollisionEditor };
