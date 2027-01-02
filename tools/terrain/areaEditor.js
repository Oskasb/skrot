// Areas in the editor: the outline, kind and design settings of sites (each in its own world:Site document) and of
// terrain areas (the terrain's world:TerrainAreas document), drawn over the terrain.
//
//   drawing (draw(), addSite(), addTerrainArea()): each click adds a corner; a click on the first one, or Enter,
//                          closes the outline; Backspace takes the last corner back, Escape stops
//   click an area          select it (the smallest one there)
//   drag a corner          move it
//   Shift+click a side     add a corner; Alt+click a corner, or Delete, removes one
//   drag inside            move the outline of the selected area
//
// An area is {kind: 'site' | 'terrain', id}. Undo entries hold a copy of everything that can be edited (swap()).

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { crossesItself, nearestSide, outlineContains, outlineMiddle, outlineSize } from '../../client/js/application/utils/AreaShape.js';
import { areaType } from '../../client/js/application/utils/AreaTypes.js';

const GRAB_PX = 11;     // how near the pointer grabs a corner or a side
const MOVE_PX = 6;      // the pointer moves this far before an outline moves with it
const LINE_STEP = 25;   // m between the points of a side that follow the ground
const MAX_STEPS = 24;   // per side

const SITE_KEYS = ['pos', 'label', 'category', 'area', 'design']; // what this editor changes of a site
// The order of the keys in the documents, so that the same content is always the same text.
const SITE_ORDER = ['id', 'label', 'category', 'terrain', 'pos', 'area', 'design'];
const AREA_ORDER = ['id', 'label', 'type', 'area', 'blend', 'design'];
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

function ordered(data, order) {
	const out = {};
	for (const k of [...order, ...Object.keys(data)]) if (data[k] !== undefined && !(k in out)) out[k] = data[k];
	if (out.design) out.design = Object.fromEntries(Object.entries(out.design).sort(([a], [b]) => (a < b ? -1 : 1)));
	return out;
}

/** A document as it is written: areas still without an outline are not part of it. */
function written(doc) {
	const { areas } = doc.data;
	return { ...doc, data: areas
		? { ...doc.data, areas: areas.filter((a) => a.area).map((a) => ordered(a, AREA_ORDER)) }
		: ordered(doc.data, SITE_ORDER) };
}

const textOf = (doc) => JSON.stringify(written(doc));

class AreaEditor {
	/** onEdit(before): an edit is done; before is the snapshot taken ahead of it, for undo. */
	constructor({ toScreen, heightAt, onEdit, onChange, onStatus }) {
		this.toScreen = toScreen;
		this.heightAt = heightAt;
		this.onEdit = onEdit || (() => {});
		this.onChange = onChange || (() => {});
		this.onStatus = onStatus || (() => {});
		this.sites = new Map(); // id -> {path, doc, saved: textOf the document on disk, null for a new site}
		this.terrain = null;    // {path, doc, saved}: the TerrainAreas document
		this.selected = null;   // {kind, id}
		this.corner = -1;
		this.drawing = null;    // corners of the outline being drawn for the selected area
		this.drag = null;
		this.before = null;     // snapshot ahead of the drag or the drawing going on
	}

	// ------------------------------------------------------------------------------------------ the areas

	/** sites: [{path, doc}]; terrain: {path, doc, isNew} (isNew: not on disk yet). */
	load(sites, terrain) {
		for (const { path, doc } of sites) this.sites.set(doc.data.id, { path, doc, saved: textOf(doc) });
		this.terrain = { path: terrain.path, doc: terrain.doc, saved: terrain.isNew ? null : textOf(terrain.doc) };
		this.onChange();
	}

	/** The document is another one on disk now: take() shows that one, keep() goes on with the edits. */
	changedOnDisk(entry, doc) {
		return {
			take: () => {
				Object.assign(entry, { doc, saved: textOf(doc) });
				this.corner = -1;
				if (this.selected && !this.data()) this.select(null);
				this.onChange();
			},
			keep: () => {
				entry.saved = textOf(doc);
				this.onChange();
			},
		};
	}

	get terrainAreas() {
		return this.terrain ? this.terrain.doc.data.areas : [];
	}

	/** All of them: [{kind, id, type, data}]; data.area is the outline, missing when there is none. */
	list() {
		return [
			...[...this.sites.values()].map(({ doc }) => ({ kind: 'site', id: doc.data.id, type: doc.data.category, data: doc.data })),
			...this.terrainAreas.map((a) => ({ kind: 'terrain', id: a.id, type: a.type, data: a })),
		];
	}

	/** The data of an area (default: the selected one), or null. */
	data(ref = this.selected) {
		if (!ref) return null;
		if (ref.kind === 'site') return this.sites.get(ref.id)?.doc.data || null;
		return this.terrainAreas.find((a) => a.id === ref.id) || null;
	}

	isSelected(a) {
		return !!this.selected && this.selected.kind === a.kind && this.selected.id === a.id;
	}

	/** The smallest area at a ground point, the selected one only if it is that. */
	areaAt(hit) {
		let found = null, size = Infinity;
		for (const a of this.list()) {
			if (!a.data.area || !outlineContains(a.data.area, hit.x, hit.z)) continue;
			const s = outlineSize(a.data.area);
			if (s < size) { size = s; found = a; }
		}
		return found;
	}

	// ------------------------------------------------------------------------------------------ edits

	select(ref) {
		this.stopDrawing();
		this.selected = ref ? { kind: ref.kind, id: ref.id } : null;
		this.corner = -1;
		this.onChange();
	}

	/** Set a field of the selected area; undefined or '' removes it. */
	setProp(key, value) {
		const d = this.data();
		if (!d) return;
		if (value === undefined || value === '') delete d[key];
		else d[key] = value;
		this.onChange();
	}

	setDesign(key, value) {
		const d = this.data();
		if (!d) return;
		const design = { ...d.design };
		if (value === undefined) delete design[key];
		else design[key] = value;
		this.setProp('design', Object.keys(design).length ? design : undefined);
	}

	freeId(base, taken) {
		let id = base;
		for (let i = 2; taken(id); i++) id = `${base}_${i}`;
		return id;
	}

	/** A new site on a terrain, selected, its outline to be drawn; it gets its position then. path(id): where its document goes. */
	addSite(label, category, terrain, taken, path) {
		this.stopDrawing();
		const before = this.snapshot();
		const name = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || category;
		const id = this.freeId(`site_${name}`, (x) => this.sites.has(x) || taken(x));
		const doc = {
			_meta: { $schema: 'urn:skrot:world:Site', lineage: { author: 'skrot', createdAt: new Date().toISOString() }, status: 'DRAFT' },
			data: { id, label, category, terrain, pos: null },
		};
		this.sites.set(id, { path: path(id), doc, saved: null });
		this.selected = { kind: 'site', id };
		this.startDrawing(before);
	}

	addTerrainArea(type) {
		this.stopDrawing();
		const before = this.snapshot();
		const id = this.freeId(type, (x) => this.terrainAreas.some((a) => a.id === x));
		this.terrainAreas.push({ id, type });
		this.selected = { kind: 'terrain', id };
		this.startDrawing(before);
	}

	/** Takes the selected area away: a terrain area or an unsaved site altogether, of a saved site the outline only. */
	remove() {
		this.stopDrawing();
		const ref = this.selected;
		if (!this.data()) return;
		if (ref.kind === 'terrain') {
			this.terrainAreas.splice(this.terrainAreas.findIndex((a) => a.id === ref.id), 1);
			this.select(null);
		} else if (this.sites.get(ref.id).saved === null) {
			this.sites.delete(ref.id);
			this.select(null);
		} else {
			this.setOutline(undefined);
		}
	}

	setOutline(outline) {
		const d = this.data();
		if (!d) return;
		if (outline) {
			d.area = outline.map(([x, z]) => [Math.round(x), Math.round(z)]);
			if (this.selected.kind === 'site' && !d.pos) {
				const [x, z] = outlineMiddle(d.area).map(Math.round);
				d.pos = [x, Math.round(this.heightAt(x, z)), z];
			}
		} else {
			delete d.area;
		}
		this.corner = -1;
		this.onChange();
	}

	removeCorner(i = this.corner) {
		const outline = this.data()?.area;
		if (!outline || i < 0 || i >= outline.length) return false;
		if (outline.length <= 3) { this.onStatus('An outline needs at least three corners.'); return false; }
		this.setOutline(outline.filter((_, k) => k !== i));
		return true;
	}

	// ------------------------------------------------------------------------------------------ drawing

	/** before: the snapshot undo goes back to. */
	startDrawing(before = this.snapshot()) {
		if (!this.data()) return;
		this.before = before;
		this.drawing = [];
		this.corner = -1;
		this.onChange();
	}

	/** Stops without an outline; an area that never got one goes again. */
	stopDrawing() {
		if (!this.drawing) return;
		this.drawing = this.before = null;
		this.dropEmpty();
		this.onChange();
	}

	dropEmpty() {
		const areas = this.terrainAreas;
		for (let i = areas.length - 1; i >= 0; i--) if (!areas[i].area) areas.splice(i, 1);
		for (const [id, s] of this.sites) if (s.saved === null && !s.doc.data.area) this.sites.delete(id);
		if (!this.data()) this.selected = null;
	}

	/** Closes the outline being drawn. True when it became the area's. */
	finishDrawing() {
		const outline = this.drawing;
		if (!outline) return false;
		if (outline.length < 3) { this.onStatus('An outline needs at least three corners.'); return false; }
		if (crossesItself(outline)) { this.onStatus('The outline crosses itself: take corners back with Backspace.'); return false; }
		this.drawing = null;
		this.setOutline(outline);
		this.onStatus('');
		this.commit();
		return true;
	}

	/** Ends the drag or drawing that began with this.before: one undo step, if it changed anything. */
	commit() {
		const before = this.before;
		this.before = null;
		if (before) this.onEdit(before);
	}

	// ------------------------------------------------------------------------------------------ pointer

	screenDistance(x, z, sx, sy) {
		const p = this.toScreen(x, this.heightAt(x, z), z);
		return p ? Math.hypot(p.x - sx, p.y - sy) : Infinity;
	}

	/** The corner under the pointer, or -1. */
	cornerAt(outline, sx, sy) {
		let best = -1, distance = GRAB_PX;
		outline.forEach(([x, z], i) => {
			const d = this.screenDistance(x, z, sx, sy);
			if (d <= distance) { distance = d; best = i; }
		});
		return best;
	}

	/** Pointer down at (sx, sy), on ground point hit. Returns true when a drag starts. */
	down(sx, sy, hit, { shift, alt }) {
		if (this.drawing) {
			if (this.drawing.length > 2 && this.cornerAt([this.drawing[0]], sx, sy) === 0) this.finishDrawing();
			else if (hit) { this.drawing.push([Math.round(hit.x), Math.round(hit.z)]); this.onChange(); }
			return false;
		}
		this.before = this.snapshot();
		const outline = this.data()?.area;
		if (outline) {
			const corner = this.cornerAt(outline, sx, sy);
			if (corner >= 0) {
				if (alt) { this.removeCorner(corner); this.commit(); return false; }
				this.corner = corner;
				this.drag = { mode: 'corner' };
				this.onChange();
				return true;
			}
			const side = shift && hit && nearestSide(outline, hit.x, hit.z);
			if (side && this.screenDistance(side.point[0], side.point[1], sx, sy) <= GRAB_PX * 2) {
				outline.splice(side.side + 1, 0, [Math.round(hit.x), Math.round(hit.z)]);
				this.corner = side.side + 1;
				this.drag = { mode: 'corner' };
				this.onChange();
				return true;
			}
		}
		const area = hit && this.areaAt(hit);
		if (!area || !this.isSelected(area)) {
			this.before = null;
			if (hit) this.select(area);
			return false;
		}
		this.drag = { mode: 'move', from: [hit.x, hit.z], start: clone(outline), moving: false };
		return true;
	}

	move(hit) {
		if (!hit || !this.drag) return;
		const outline = this.data()?.area;
		if (!outline) return;
		if (this.drag.mode === 'corner') {
			outline[this.corner] = [Math.round(hit.x), Math.round(hit.z)];
		} else {
			const { from, start } = this.drag;
			const dx = Math.round(hit.x - from[0]), dz = Math.round(hit.z - from[1]);
			if (!this.drag.moving) {
				const a = this.toScreen(from[0], this.heightAt(from[0], from[1]), from[1]), b = this.toScreen(hit.x, hit.y, hit.z);
				if (!a || !b || Math.hypot(a.x - b.x, a.y - b.y) < MOVE_PX) return;
				this.drag.moving = true;
			}
			start.forEach(([x, z], i) => { outline[i] = [x + dx, z + dz]; });
		}
		this.onChange();
	}

	up() {
		this.drag = null;
		this.commit();
	}

	// ------------------------------------------------------------------------------------------ undo and saving

	snapshot() {
		const sites = {};
		for (const [id, s] of this.sites) sites[id] = { entry: s, values: Object.fromEntries(SITE_KEYS.map((k) => [k, clone(s.doc.data[k])])) };
		return { sites, areas: clone(this.terrainAreas), selected: this.selected && { ...this.selected } };
	}

	/** What a snapshot holds of the documents, to tell whether an edit changed anything. */
	static key(snapshot) {
		return JSON.stringify([Object.entries(snapshot.sites).map(([id, s]) => [id, s.values]), snapshot.areas]);
	}

	swap(s) {
		const current = this.snapshot();
		this.drawing = this.drag = this.before = null;
		this.corner = -1;
		// A site saved since then stays, without its outline: its document exists.
		for (const [id, site] of this.sites) {
			if (s.sites[id]) continue;
			if (site.saved === null) this.sites.delete(id);
			else delete site.doc.data.area;
		}
		for (const [id, { entry, values }] of Object.entries(s.sites)) {
			this.sites.set(id, entry);
			for (const [k, v] of Object.entries(values)) {
				if (v === undefined) delete entry.doc.data[k];
				else entry.doc.data[k] = clone(v);
			}
		}
		if (this.terrain) this.terrain.doc.data.areas = clone(s.areas);
		this.selected = s.selected;
		if (!this.data()) this.selected = null;
		Object.assign(s, current);
		this.onChange();
	}

	/** The documents that differ from disk: [{path, doc, saved}]. */
	changed() {
		const out = [...this.sites.values()].filter((s) => (s.saved === null ? !!s.doc.data.area : textOf(s.doc) !== s.saved));
		const t = this.terrain;
		if (t && (t.saved === null ? t.doc.data.areas.some((a) => a.area) : textOf(t.doc) !== t.saved)) out.push(t);
		return out;
	}

	markSaved(entries) {
		for (const e of entries) e.saved = textOf(e.doc);
		this.onChange();
	}

	/** Names of areas whose outline crosses itself. */
	problems() {
		return this.list().filter((a) => a.data.area && crossesItself(a.data.area)).map((a) => a.data.label || a.id);
	}

	// ------------------------------------------------------------------------------------------ drawing on the terrain

	draw(camera, pointer) {
		const line = { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, color: 'WHITE' };
		const side = ([ax, az], [bx, bz], color) => {
			const n = Math.max(1, Math.min(MAX_STEPS, Math.ceil(Math.hypot(bx - ax, bz - az) / LINE_STEP)));
			for (let k = 0; k < n; k++) {
				const x0 = ax + ((bx - ax) * k) / n, z0 = az + ((bz - az) * k) / n;
				const x1 = ax + ((bx - ax) * (k + 1)) / n, z1 = az + ((bz - az) * (k + 1)) / n;
				line.from.x = x0; line.from.z = z0; line.from.y = this.heightAt(x0, z0) + 2;
				line.to.x = x1; line.to.z = z1; line.to.y = this.heightAt(x1, z1) + 2;
				line.color = color;
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
			}
		};
		const corner = ([x, z], color) => {
			const y = this.heightAt(x, z) + 2;
			const distance = Math.hypot(camera.position.x - x, camera.position.y - y, camera.position.z - z);
			evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, { pos: { x, y, z }, color, size: Math.max(1, distance * 0.012) });
		};
		for (const a of this.list()) {
			const outline = a.data.area;
			const selected = this.isSelected(a);
			if (!outline || (selected && this.drawing)) continue;
			outline.forEach((p, i) => side(p, outline[(i + 1) % outline.length], selected ? 'YELLOW' : areaType(a.kind, a.type).line));
			if (selected) outline.forEach((p, i) => corner(p, i === this.corner ? 'RED' : 'YELLOW'));
		}
		if (this.drawing) {
			this.drawing.forEach((p, i) => {
				corner(p, i === 0 ? 'GREEN' : 'YELLOW');
				if (i) side(this.drawing[i - 1], p, 'YELLOW');
			});
			if (pointer && this.drawing.length) side(this.drawing[this.drawing.length - 1], [pointer.x, pointer.z], 'GREY');
		}
	}
}

export { AreaEditor, written, textOf };
