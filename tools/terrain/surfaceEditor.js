// Surface editing in the viewport: lay out, move and resize axis-aligned surfaces (runways, aprons) on the ground
// map's texel grid; draw them over the terrain.
//
//   drag on the ground        lay out a new surface of the chosen type
//   click a surface           select it; drag inside to move it
//   drag an edge or corner    resize the selected surface
//   Delete / Backspace        delete the selected surface
//
// The end heights follow the base terrain whenever the surface's shape changes (typed heights hold until then).
// Undo entries hold a copy of all surfaces (swap()).

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { unionRect } from './roads.js';
import { SURFACE_DEFAULTS, SURFACE_TYPES, surfaceAxis, surfaceRect } from './surfaces.js';

class SurfaceEditor {
	constructor(layers, { onChange }) {
		this.layers = layers;
		this.onChange = onChange || (() => {});
		this.selected = -1;
		this.newType = 'runway';
		this.drag = null;
		this.stroke = null;
		this.dirty = false;
	}

	get surfaces() {
		return this.layers.surfaces;
	}

	get surface() {
		return this.surfaces[this.selected] || null;
	}

	get texel() {
		return this.layers.ground ? this.layers.ground.texelSize : this.layers.spacing / 2;
	}

	snapshot() {
		return { surfaces: structuredClone(this.surfaces), selected: this.selected };
	}

	// ------------------------------------------------------------------------------------------ edits

	edit(surface, fn) {
		const before = this.layers.surfaceFootprint(surface);
		fn(surface);
		this.layers.invalidate(unionRect(before, this.layers.surfaceFootprint(surface)));
		this.dirty = true;
		this.onChange();
	}

	select(i) {
		this.selected = i;
		this.onChange();
	}

	/** End heights from the base terrain: the mean along each end. */
	sampleHeights(s) {
		const t = this.texel;
		const axis = surfaceAxis(s);
		const mean = (e) => {
			let sum = 0;
			const n = 5;
			for (let k = 0; k < n; k++) {
				const f = (k + 0.5) / n;
				const x = axis === 'z' ? (s.x0 + (s.x1 - s.x0 + 1) * f) * t : ((e ? s.x1 : s.x0) + 0.5) * t;
				const z = axis === 'z' ? ((e ? s.z1 : s.z0) + 0.5) * t : (s.z0 + (s.z1 - s.z0 + 1) * f) * t;
				sum += this.layers.baseHeightAt(x, z);
			}
			return Math.round((sum / n) * 10) / 10;
		};
		s.heights = [mean(0), mean(1)];
	}

	/** Change the rectangle of a surface (texels, clamped to the map) and re-sample its end heights. */
	setRect(s, x0, z0, x1, z1) {
		const max = (this.layers.ground ? this.layers.ground.side : this.layers.side * 2) - 1;
		const c = (v) => Math.max(0, Math.min(max, v));
		this.edit(s, () => {
			s.x0 = c(Math.min(x0, x1)); s.x1 = c(Math.max(x0, x1));
			s.z0 = c(Math.min(z0, z1)); s.z1 = c(Math.max(z0, z1));
			this.sampleHeights(s);
		});
	}

	deleteSelected() {
		const s = this.surface;
		if (!s) return false;
		this.layers.invalidate(this.layers.surfaceFootprint(s));
		this.surfaces.splice(this.selected, 1);
		this.dirty = true;
		this.select(-1);
		return true;
	}

	setProp(key, value) {
		const s = this.surface;
		if (!s) return;
		this.edit(s, () => {
			s[key] = value;
			if (key === 'type' && SURFACE_TYPES[value]) s.shoulder = SURFACE_TYPES[value].shoulder;
		});
	}

	/** Set one end's entry of a per-end array (designators, overrun, heights). */
	setEnd(key, end, value) {
		const s = this.surface;
		if (!s) return;
		this.edit(s, () => {
			const arr = (s[key] || [SURFACE_DEFAULTS[key][0], SURFACE_DEFAULTS[key][1]]).slice();
			arr[end] = value;
			s[key] = arr;
		});
	}

	level() {
		const s = this.surface;
		if (!s) return;
		const h = Math.round(((s.heights[0] + s.heights[1]) / 2) * 10) / 10;
		this.edit(s, () => { s.heights = [h, h]; });
	}

	heightsFromGround() {
		const s = this.surface;
		if (s) this.edit(s, () => this.sampleHeights(s));
	}

	// ------------------------------------------------------------------------------------------ pointer

	texelAt(hit) {
		return [Math.floor(hit.x / this.texel), Math.floor(hit.z / this.texel)];
	}

	/** Which edges of a surface a ground point grabs (within tol metres), or null. */
	edgesAt(s, hit, tol) {
		const r = surfaceRect(s, this.texel);
		if (hit.x < r.minX - tol || hit.x > r.maxX + tol || hit.z < r.minZ - tol || hit.z > r.maxZ + tol) return null;
		const e = {
			minX: Math.abs(hit.x - r.minX) <= tol, maxX: Math.abs(hit.x - r.maxX) <= tol,
			minZ: Math.abs(hit.z - r.minZ) <= tol, maxZ: Math.abs(hit.z - r.maxZ) <= tol,
		};
		if (e.minX && e.maxX) e.maxX = false;
		if (e.minZ && e.maxZ) e.maxZ = false;
		return e.minX || e.maxX || e.minZ || e.maxZ ? e : null;
	}

	surfaceAt(hit) {
		const order = this.surfaces.map((_, i) => i).reverse();
		if (this.selected >= 0) order.unshift(this.selected);
		for (const i of order) {
			const r = surfaceRect(this.surfaces[i], this.texel);
			if (hit.x >= r.minX && hit.x <= r.maxX && hit.z >= r.minZ && hit.z <= r.maxZ) return i;
		}
		return -1;
	}

	/** Pointer down on ground point hit; camDist sets how close to an edge counts. Returns true when dragging. */
	down(hit, camDist) {
		if (!hit) return false;
		this.stroke = { ...this.snapshot(), dirty: this.dirty };
		const [gx, gz] = this.texelAt(hit);
		const tol = Math.max(this.texel * 1.5, camDist * 0.012);
		const sel = this.surface;
		const edges = sel && this.edgesAt(sel, hit, tol);
		if (edges) {
			this.drag = { mode: 'resize', edges, rect: [sel.x0, sel.z0, sel.x1, sel.z1] };
			return true;
		}
		const i = this.surfaceAt(hit);
		if (i >= 0) {
			const s = this.surfaces[i];
			this.select(i);
			this.drag = { mode: 'move', start: [gx, gz], rect: [s.x0, s.z0, s.x1, s.z1] };
			return true;
		}
		const type = this.newType;
		const s = {
			...structuredClone(SURFACE_DEFAULTS), type, shoulder: SURFACE_TYPES[type].shoulder,
			name: `${SURFACE_TYPES[type].label} ${this.surfaces.filter((o) => o.type === type).length + 1}`,
			x0: gx, z0: gz, x1: gx, z1: gz,
		};
		this.surfaces.push(s);
		this.selected = this.surfaces.length - 1;
		this.setRect(s, gx, gz, gx, gz);
		this.drag = { mode: 'create', anchor: [gx, gz] };
		return true;
	}

	move(hit) {
		const s = this.surface;
		if (!this.drag || !hit || !s) return;
		const [gx, gz] = this.texelAt(hit);
		const d = this.drag;
		if (d.mode === 'create') {
			this.setRect(s, d.anchor[0], d.anchor[1], gx, gz);
		} else if (d.mode === 'move') {
			const dx = gx - d.start[0], dz = gz - d.start[1];
			const [x0, z0, x1, z1] = d.rect;
			if (x0 + dx !== s.x0 || z0 + dz !== s.z0) this.setRect(s, x0 + dx, z0 + dz, x1 + dx, z1 + dz);
		} else if (d.mode === 'resize') {
			let [x0, z0, x1, z1] = d.rect;
			if (d.edges.minX) x0 = Math.min(gx, x1);
			if (d.edges.maxX) x1 = Math.max(gx, x0);
			if (d.edges.minZ) z0 = Math.min(gz, z1);
			if (d.edges.maxZ) z1 = Math.max(gz, z0);
			if (x0 !== s.x0 || x1 !== s.x1 || z0 !== s.z0 || z1 !== s.z1) this.setRect(s, x0, z0, x1, z1);
		}
	}

	/** End of a pointer action: the undo entry's stroke, or null when nothing changed. */
	up() {
		const d = this.drag;
		this.drag = null;
		const s = this.surface;
		// A click on empty ground lays out a 1 x 1 surface: treat it as a deselect instead.
		if (d && d.mode === 'create' && s && s.x1 - s.x0 < 1 && s.z1 - s.z0 < 1) {
			this.layers.invalidate(this.layers.surfaceFootprint(s));
			this.surfaces.splice(this.selected, 1);
			this.select(-1);
		}
		const st = this.stroke;
		this.stroke = null;
		if (!st) return null;
		if (JSON.stringify(st.surfaces) === JSON.stringify(this.surfaces)) {
			this.dirty = st.dirty; // nothing changed (a click that selected or deselected)
			return null;
		}
		delete st.dirty;
		return st;
	}

	swap(st) {
		const current = this.snapshot();
		const before = this.layers.footprintAll([], this.surfaces);
		this.layers.setSurfaces(st.surfaces);
		this.layers.invalidate(unionRect(before, this.layers.footprintAll([], this.surfaces)));
		st.surfaces = current.surfaces;
		this.selected = this.surfaces[st.selected] ? st.selected : -1;
		st.selected = current.selected;
		this.dirty = true;
		this.onChange();
	}

	// ------------------------------------------------------------------------------------------ drawing

	draw(camera, heightAt) {
		const line = { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, color: 'WHITE' };
		const cross = { pos: { x: 0, y: 0, z: 0 }, color: 'YELLOW', size: 1 };
		const lift = 1;
		const seg = (x0, z0, x1, z1, color) => {
			const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 20));
			for (let k = 0; k < n; k++) {
				const ax = x0 + ((x1 - x0) * k) / n, az = z0 + ((z1 - z0) * k) / n;
				const bx = x0 + ((x1 - x0) * (k + 1)) / n, bz = z0 + ((z1 - z0) * (k + 1)) / n;
				line.from.x = ax; line.from.z = az; line.from.y = heightAt(ax, az) + lift;
				line.to.x = bx; line.to.z = bz; line.to.y = heightAt(bx, bz) + lift;
				line.color = color;
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
			}
		};
		this.surfaces.forEach((s, i) => {
			const r = surfaceRect(s, this.texel);
			const selected = i === this.selected;
			const color = selected ? 'YELLOW' : s.type === 'runway' ? 'WHITE' : 'CYAN';
			seg(r.minX, r.minZ, r.maxX, r.minZ, color);
			seg(r.maxX, r.minZ, r.maxX, r.maxZ, color);
			seg(r.maxX, r.maxZ, r.minX, r.maxZ, color);
			seg(r.minX, r.maxZ, r.minX, r.minZ, color);
			if (s.type === 'runway') {
				// The long axis.
				const axis = surfaceAxis(s);
				const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2;
				if (axis === 'z') seg(cx, r.minZ, cx, r.maxZ, selected ? 'ORANGE' : 'GREY');
				else seg(r.minX, cz, r.maxX, cz, selected ? 'ORANGE' : 'GREY');
			}
			if (!selected) return;
			const handles = [[r.minX, r.minZ], [r.maxX, r.minZ], [r.maxX, r.maxZ], [r.minX, r.maxZ],
				[(r.minX + r.maxX) / 2, r.minZ], [r.maxX, (r.minZ + r.maxZ) / 2], [(r.minX + r.maxX) / 2, r.maxZ], [r.minX, (r.minZ + r.maxZ) / 2]];
			for (const [x, z] of handles) {
				const y = heightAt(x, z) + lift;
				cross.pos.x = x; cross.pos.y = y; cross.pos.z = z;
				const dist = Math.hypot(camera.position.x - x, camera.position.y - y, camera.position.z - z);
				cross.size = Math.max(1.5, dist * 0.009);
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, cross);
			}
		});
	}
}

export { SurfaceEditor };
