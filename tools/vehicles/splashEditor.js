// Buoyancy and splash points of a vehicle's physical body (physics:PhysicalBody "buoyancy"), edited live.
//
// Every physics step (100 a second) a point that is under water lifts the body, and with the chance "splash" it tries
// to throw up a splash: a ray along the water surface towards the point finds the hull, so a splash only appears where
// the hull is met at the water line. How the splash itself looks is the particle effect (Effects tab).

import { evt } from '../../client/js/application/event/evt.js';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { Vector3 } from 'three';
import { fetchDoc } from '../shared/contentClient.js';
import { SaveBar } from './saveBar.js';

const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const corners = Array.from({ length: 8 }, () => new Vector3());
const line = { from: new Vector3(), to: new Vector3(), color: 'WHITE' };
const round = (v) => Math.round(v * 1000) / 1000;

class SplashEditor {
	constructor(root, piece, bounds) {
		this.root = root;
		this.piece = piece;
		this.bounds = bounds; // Box3 in the vehicle's own axes
		this.selected = 0;
		this.solo = false;
		this.showBoxes = true;
		this.rates = [];
		this.lastCounts = [];
		this.lastRateTime = 0;
	}

	get model() { return this.piece.assetInstance.physicalModel; }
	get points() { return this.rec.doc.data.buoyancy; }

	async load() {
		this.rec = await fetchDoc(this.piece.assetInstance.physicalId);
		if (!this.points) this.rec.doc.data.buoyancy = []; // only written if a point is added
		this.selected = Math.min(this.selected, Math.max(0, this.points.length - 1));
		this.apply();
		this.render();
	}

	hasUnsavedChanges() {
		return !!this.bar && this.bar.hasUnsavedChanges();
	}

	apply() {
		const list = this.solo ? this.points.map((p, i) => (i === this.selected ? p : { ...p, splash: 0 })) : this.points;
		this.model.call.setBuoyancy(list);
	}

	edited() {
		this.apply();
		this.bar.mark(this.rec);
	}

	select(i) {
		this.selected = i;
		if (this.solo) this.apply();
		this.renderList();
		this.renderPoint();
	}

	render() {
		this.root.innerHTML = `
			<div class="muted small">Water state only. Each point floats the vehicle; points with a splash chance also throw up water where the hull meets the surface.</div>
			<table class="sp-list"></table>
			<div class="le-buttons"><button data-do="add">Add copy</button><button data-do="mirror" title="Add a copy on the other side (x to -x)">Mirror</button><button data-do="remove">Remove</button></div>
			<div class="sp-point"></div>
			<label class="check"><input type="checkbox" data-set="solo"> Splash from the selected point only</label>
			<label class="check"><input type="checkbox" data-set="showBoxes"> Show points in the view</label>`;
		this.root.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', () => this[b.dataset.do]()));
		this.root.querySelectorAll('[data-set]').forEach((box) => {
			box.checked = this[box.dataset.set];
			box.addEventListener('change', () => { this[box.dataset.set] = box.checked; this.apply(); });
		});
		this.bar = new SaveBar(this.root, () => this.load());
		this.renderList();
		this.renderPoint();
	}

	add(mirror = false) {
		const p = this.points[this.selected] || { pos: [0, 0, 0], size: 2, splash: 0.2 };
		const copy = JSON.parse(JSON.stringify(p));
		if (mirror) copy.pos[0] = -copy.pos[0] || 0;
		this.points.push(copy);
		this.edited();
		this.select(this.points.length - 1);
	}

	mirror() { this.add(true); }

	remove() {
		if (this.points.length <= 1) {
			this.bar.setStatus('A vehicle needs at least one buoyancy point.', 'error');
			return;
		}
		this.points.splice(this.selected, 1);
		this.edited();
		this.select(Math.min(this.selected, this.points.length - 1));
	}

	renderList() {
		const table = this.root.querySelector('.sp-list');
		table.innerHTML = '<tr><th>#</th><th>Position x, y, z</th><th>Size</th><th>Chance</th><th title="Splashes per second">/s</th></tr>';
		this.rateCells = this.points.map((p, i) => {
			const tr = table.insertRow();
			tr.classList.toggle('selected', i === this.selected);
			tr.addEventListener('click', () => this.select(i));
			const pick = document.createElement('button');
			pick.textContent = i + 1;
			pick.setAttribute('aria-label', `Select point ${i + 1}`);
			tr.insertCell().appendChild(pick);
			for (const text of [p.pos.map(round).join(', '), round(p.size), p.splash ? round(p.splash) : '–']) tr.insertCell().textContent = text;
			const cell = tr.insertCell();
			cell.textContent = this.rates[i] === undefined ? '' : this.rates[i].toFixed(0);
			return cell;
		});
	}

	renderPoint() {
		const box = this.root.querySelector('.sp-point');
		box.innerHTML = '';
		const p = this.points[this.selected];
		if (!p) return;
		const { min, max } = this.bounds;
		const pad = (a, b) => [Math.floor(Math.min(a, b) - 2), Math.ceil(Math.max(a, b) + 2)];
		const rows = [
			['x (left +)', ...pad(min.x, max.x), 0.1, p.pos[0], (v) => { p.pos[0] = v; }],
			['y (up +)', ...pad(min.y, Math.min(max.y, 20)), 0.1, p.pos[1], (v) => { p.pos[1] = v; }],
			['z (nose +)', ...pad(min.z, max.z), 0.1, p.pos[2], (v) => { p.pos[2] = v; }],
			['Size (m)', 0.1, Math.max(20, p.size), 0.1, p.size, (v) => { p.size = v; }],
			['Chance', 0, 1, 0.01, p.splash || 0, (v) => { if (v > 0) p.splash = v; else delete p.splash; }],
		];
		for (const [label, lo, hi, step, value, onSet] of rows) {
			const row = document.createElement('label');
			row.className = 'le-row';
			row.innerHTML = `<span>${label}</span><input type="range" min="${lo}" max="${hi}" step="${step}"><input type="number" step="${step}">`;
			const [range, num] = row.querySelectorAll('input');
			range.value = num.value = value;
			const set = (v, from) => {
				v = parseFloat(v);
				if (!isFinite(v)) return;
				if (label === 'Chance') v = Math.min(1, Math.max(0, v));
				if (label === 'Size (m)') v = Math.max(0.1, v);
				if (from !== range) range.value = v;
				if (from !== num || +num.value !== v) num.value = v;
				onSet(v);
				this.edited();
				this.renderList();
			};
			range.addEventListener('input', () => set(range.value, range));
			num.addEventListener('change', () => set(num.value, num));
			box.appendChild(row);
		}
	}

	/** Per frame while the panel is shown: point boxes in the view, splash rates in the list. */
	draw(obj3d, now) {
		if (!this.rec || !this.rateCells) return;
		if (now - this.lastRateTime > 1000) {
			const running = this.model.call.getBuoyancy();
			const dt = (now - this.lastRateTime) / 1000;
			running.forEach((p, i) => {
				if (this.lastCounts[i] !== undefined) this.rates[i] = Math.max(0, p.splashCount - this.lastCounts[i]) / dt;
				this.lastCounts[i] = p.splashCount;
				if (this.rateCells[i]) this.rateCells[i].textContent = this.rates[i] === undefined ? '' : this.rates[i].toFixed(0);
			});
			this.lastRateTime = now;
		}
		if (!this.showBoxes) return;
		this.points.forEach((p, i) => {
			const h = p.size / 2;
			for (let c = 0; c < 8; c++) {
				corners[c].set(p.pos[0] + (c & 1 ? h : -h), p.pos[1] + (c & 2 ? h : -h), p.pos[2] + (c & 4 ? h : -h))
					.applyQuaternion(obj3d.quaternion).add(obj3d.position);
			}
			line.color = i === this.selected ? 'YELLOW' : p.splash ? 'CYAN' : 'GREY';
			for (const [a, b] of EDGES) {
				line.from.copy(corners[a]);
				line.to.copy(corners[b]);
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
			}
		});
	}
}

export { SplashEditor };
