// Road editing in the viewport: place, insert, drag and delete spline nodes; draw the roads over the terrain.
//
//   click on the ground       add a node at the selected end of the selected road (no road selected: a new road)
//   drag a node               move it (its height follows the base terrain)
//   Shift+click near a road   insert a node into the selected road
//   Alt+click a node          delete it (Delete / Backspace: the selected node)
//   Escape                    deselect, so the next click starts a new road
//
// Changes recompose the affected terrain through TerrainLayers. Undo entries hold a copy of all roads (swap()).

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { ROAD_DEFAULTS, unionRect } from './roads.js';

const PICK_PX = 14;

class RoadEditor {
	constructor(layers, { toScreen, heightAt, onChange }) {
		this.layers = layers;
		this.toScreen = toScreen; // (x, y, z) -> {x, y} in CSS pixels or null
		this.heightAt = heightAt; // live terrain height
		this.onChange = onChange || (() => {});
		this.selected = { road: -1, node: -1 };
		this.defaults = { ...ROAD_DEFAULTS };
		this.drag = null;
		this.stroke = null;
		this.dirty = false;
	}

	get roads() {
		return this.layers.roads;
	}

	get road() {
		return this.roads[this.selected.road] || null;
	}

	snapshot() {
		return { roads: structuredClone(this.roads), selected: { ...this.selected } };
	}

	// ------------------------------------------------------------------------------------------ edits

	/** Change a road and recompose the area it covered before and covers after. */
	edit(road, fn) {
		const before = this.layers.footprint(road);
		fn(road);
		this.layers.changed(road);
		this.layers.invalidate(unionRect(before, this.layers.footprint(road)));
		this.dirty = true;
		this.onChange();
	}

	nodeAt(x, z) {
		return [round2(x), round2(this.layers.baseHeightAt(x, z)), round2(z)];
	}

	select(road, node = -1) {
		this.selected = { road, node };
		this.onChange();
	}

	newRoad() {
		this.select(-1, -1);
	}

	addRoad(hit) {
		const road = { ...this.defaults, name: `Road ${this.roads.length + 1}`, nodes: [] };
		this.roads.push(road);
		this.edit(road, (r) => r.nodes.push(this.nodeAt(hit.x, hit.z)));
		this.select(this.roads.length - 1, 0);
	}

	/** Extend the selected road from its selected end (the start when its first node is selected). */
	extend(hit) {
		const road = this.road;
		const atStart = this.selected.node === 0 && road.nodes.length > 1;
		this.edit(road, (r) => {
			if (atStart) r.nodes.unshift(this.nodeAt(hit.x, hit.z));
			else r.nodes.push(this.nodeAt(hit.x, hit.z));
		});
		this.select(this.selected.road, atStart ? 0 : road.nodes.length - 1);
	}

	/** Insert a node into the selected road near a ground point; false when the point is not near it. */
	insert(hit) {
		const road = this.road;
		if (!road || road.nodes.length < 2) return false;
		const samples = this.layers.samplesOf(road);
		let best = null, bestD = Math.max(road.width, 25);
		for (const p of samples) {
			const d = Math.hypot(p.x - hit.x, p.z - hit.z);
			if (d < bestD) { bestD = d; best = p; }
		}
		if (!best) return false;
		const at = best.seg + 1;
		this.edit(road, (r) => r.nodes.splice(at, 0, this.nodeAt(hit.x, hit.z)));
		this.select(this.selected.road, at);
		return true;
	}

	deleteNode(roadIndex = this.selected.road, nodeIndex = this.selected.node) {
		const road = this.roads[roadIndex];
		if (!road || nodeIndex < 0 || nodeIndex >= road.nodes.length) return false;
		this.edit(road, (r) => r.nodes.splice(nodeIndex, 1));
		if (road.nodes.length === 0) {
			this.roads.splice(roadIndex, 1);
			this.select(-1, -1);
		} else {
			this.select(roadIndex, Math.min(nodeIndex, road.nodes.length - 1));
		}
		return true;
	}

	deleteRoad(index = this.selected.road) {
		const road = this.roads[index];
		if (!road) return false;
		this.layers.invalidate(this.layers.footprint(road));
		this.roads.splice(index, 1);
		this.layers.changed(road);
		this.dirty = true;
		this.select(-1, -1);
		return true;
	}

	/** Set a property of the selected road (width, paved, ...). */
	setProp(key, value) {
		const road = this.road;
		if (!road) { this.defaults[key] = value; return; }
		this.edit(road, (r) => { r[key] = value; });
		if (key !== 'name') this.defaults[key] = value;
	}

	/** Set the selected node's height (m); null snaps it to the base terrain. */
	setNodeHeight(y) {
		const road = this.road;
		const node = road && road.nodes[this.selected.node];
		if (!node) return;
		this.edit(road, () => { node[1] = round2(y === null ? this.layers.baseHeightAt(node[0], node[2]) : y); });
	}

	// ------------------------------------------------------------------------------------------ pointer

	/** Node under a screen point: {road, node} or null. The selected road wins ties. */
	pickNode(px, py) {
		let best = null, bestD = PICK_PX;
		const order = this.roads.map((_, i) => i);
		if (this.selected.road >= 0) order.unshift(this.selected.road);
		for (const ri of order) {
			const road = this.roads[ri];
			if (!road) continue;
			road.nodes.forEach((n, ni) => {
				const s = this.toScreen(n[0], n[1], n[2]);
				if (!s) return;
				const d = Math.hypot(s.x - px, s.y - py);
				if (d < bestD - (ri === this.selected.road ? 0.5 : 0)) { bestD = d; best = { road: ri, node: ni }; }
			});
		}
		return best;
	}

	/**
	 * Pointer down at screen point (px, py) over ground point hit (may be null when over a node in the sky).
	 * Returns true when it starts a drag (the caller then sends move() and up()).
	 */
	down(px, py, hit, { shift = false, alt = false } = {}) {
		this.stroke = this.snapshot();
		const picked = this.pickNode(px, py);
		if (picked) {
			if (alt) { this.deleteNode(picked.road, picked.node); return false; }
			this.select(picked.road, picked.node);
			this.drag = picked;
			return true;
		}
		if (!hit || alt) return false;
		if (shift && this.insert(hit)) { this.drag = { ...this.selected }; return true; }
		if (this.road) this.extend(hit);
		else this.addRoad(hit);
		this.drag = { ...this.selected };
		return true;
	}

	move(hit) {
		if (!this.drag || !hit) return;
		const road = this.roads[this.drag.road];
		if (!road) return;
		this.edit(road, (r) => { r.nodes[this.drag.node] = this.nodeAt(hit.x, hit.z); });
	}

	/** End of a pointer action: returns the undo entry's stroke, or null when nothing changed. */
	up() {
		this.drag = null;
		const s = this.stroke;
		this.stroke = null;
		if (!s || JSON.stringify(s.roads) === JSON.stringify(this.roads)) return null;
		return s;
	}

	/** Undo / redo: swap the roads with the stroke's copy. */
	swap(s) {
		const current = this.snapshot();
		const before = this.layers.footprintAll();
		this.layers.setRoads(s.roads);
		this.layers.invalidate(unionRect(before, this.layers.footprintAll()));
		s.roads = current.roads;
		this.selected = { ...s.selected };
		s.selected = current.selected;
		if (!this.road) this.selected = { road: -1, node: -1 };
		this.dirty = true;
		this.onChange();
	}

	// ------------------------------------------------------------------------------------------ drawing

	draw(camera) {
		const line = { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, color: 'CYAN' };
		const cross = { pos: { x: 0, y: 0, z: 0 }, color: 'WHITE', size: 1 };
		const lift = 0.8;
		const surfaceY = (road, p) => (road.grade ? p.y : this.heightAt(p.x, p.z)) + lift;
		this.roads.forEach((road, ri) => {
			const selected = ri === this.selected.road;
			const samples = this.layers.samplesOf(road);
			const stride = selected ? 2 : 4; // 4 m / 8 m
			for (let k = 0; k < samples.length - 1; k += stride) {
				const a = samples[k], b = samples[Math.min(samples.length - 1, k + stride)];
				set(line.from, a.x, surfaceY(road, a), a.z);
				set(line.to, b.x, surfaceY(road, b), b.z);
				line.color = selected ? 'YELLOW' : 'CYAN';
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
				if (selected) {
					// Paved edges.
					const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
					const nx = (-dz / len) * road.width / 2, nz = (dx / len) * road.width / 2;
					for (const side of [1, -1]) {
						set(line.from, a.x + nx * side, surfaceY(road, a), a.z + nz * side);
						set(line.to, b.x + nx * side, surfaceY(road, b), b.z + nz * side);
						line.color = 'ORANGE';
						evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
					}
				}
			}
			road.nodes.forEach((n, ni) => {
				const dist = Math.hypot(camera.position.x - n[0], camera.position.y - n[1], camera.position.z - n[2]);
				const isSel = selected && ni === this.selected.node;
				set(cross.pos, n[0], n[1] + lift, n[2]);
				cross.size = Math.max(1.5, dist * (isSel ? 0.014 : 0.009));
				cross.color = isSel ? 'RED' : selected ? 'YELLOW' : 'WHITE';
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, cross);
				set(line.from, n[0], n[1], n[2]);
				set(line.to, n[0], n[1] + cross.size * 2.5, n[2]);
				line.color = cross.color;
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
			});
		});
	}
}

function set(v, x, y, z) {
	v.x = x; v.y = y; v.z = z;
}

function round2(v) {
	return Math.round(v * 100) / 100;
}

export { RoadEditor };
