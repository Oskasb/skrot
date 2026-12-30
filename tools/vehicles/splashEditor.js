// Buoyancy and splash points of a vehicle's physical body (physics:PhysicalBody "buoyancy"), edited live.
//
// Every physics step (100 a second) a point that is under water lifts the body, and with the chance "splash" it tries
// to throw up a splash: a ray along the water surface towards the point finds the hull, so a splash only appears where
// the hull is met at the water line. How the splash itself looks is the particle effect (Effects tab).
//
// One of the two lists of the Shapes tab; shapeEditor.js draws the points, moves them with the gizmo and saves them.

import { BOX, numberRow, round } from './shapeUtils.js';

class SplashEditor {
	constructor(root, piece, bounds, host) {
		this.root = root;
		this.piece = piece;
		this.bounds = bounds; // Box3 in the vehicle's own axes
		this.host = host; // ShapeEditor
		this.selected = 0;
		this.solo = false;
		this.rates = [];
		this.lastCounts = [];
		this.lastRateTime = 0;
	}

	get model() { return this.piece.assetInstance.physicalModel; }
	get points() { return this.host.doc.buoyancy; }
	get items() { return this.points; }

	load() {
		this.selected = Math.min(this.selected, Math.max(0, this.points.length - 1));
		this.apply();
		this.render();
	}

	apply() {
		const list = this.solo ? this.points.map((p, i) => (i === this.selected ? p : { ...p, splash: 0 })) : this.points;
		this.model.call.setBuoyancy(list);
	}

	edited() {
		this.apply();
		this.host.mark();
	}

	select(i) {
		this.selected = i;
		if (this.solo) this.apply();
		this.refresh();
		this.host.selectionChanged();
	}

	refresh() {
		this.renderList();
		this.renderPoint();
	}

	// ------------------------------------------------------------------------------------------ for the gizmo and view

	modes() { return ['translate', 'scale']; }

	color(i) { return i === this.selected && this.host.active === this ? 'MAGENTA' : this.points[i].splash ? 'CYAN' : 'GREY'; }

	readTransform(i, object) {
		object.position.fromArray(this.points[i].pos);
		object.quaternion.identity();
		object.scale.setScalar(this.points[i].size);
	}

	writeTransform(i, object, mode, axis) {
		const p = this.points[i];
		if (mode === 'translate') p.pos = object.position.toArray().map(round);
		if (mode === 'scale') { // a cube: the axis that is pulled sets the size
			const pulled = object.scale.getComponent(Math.max(0, 'XYZ'.indexOf(axis[0])));
			p.size = Math.max(0.1, round(Math.abs(pulled)));
			object.scale.setScalar(p.size);
		}
	}

	wire() { return BOX; }

	// ------------------------------------------------------------------------------------------ list

	render() {
		this.root.innerHTML = `
			<div class="muted small">Water state only. Each point floats the vehicle; points with a splash chance also throw up water where the hull meets the surface.</div>
			<table class="sp-list"></table>
			<div class="le-buttons"><button data-do="add">Add copy</button><button data-do="mirror" title="Add a copy on the other side (x to -x)">Mirror</button><button data-do="remove">Remove</button></div>
			<div class="sp-point"></div>
			<label class="check"><input type="checkbox" data-set="solo"> Splash from the selected point only</label>`;
		this.root.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', () => this[b.dataset.do]()));
		this.root.querySelectorAll('[data-set]').forEach((box) => {
			box.checked = this[box.dataset.set];
			box.addEventListener('change', () => { this[box.dataset.set] = box.checked; this.apply(); });
		});
		this.refresh();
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
			this.host.bar.setStatus('A vehicle needs at least one buoyancy point.', 'error');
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
			['Size (m)', 0.1, Math.max(20, p.size), 0.1, p.size, (v) => { p.size = v; }, 0.1],
			['Chance', 0, 1, 0.01, p.splash || 0, (v) => { if (v > 0) p.splash = v; else delete p.splash; }, 0, 1],
		];
		for (const row of rows) box.appendChild(numberRow(row, () => { this.edited(); this.renderList(); }));
	}

	/** Per frame while the list is shown: splashes per second of each point. */
	updateRates(now) {
		if (!this.rateCells) return;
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
	}
}

export { SplashEditor };
