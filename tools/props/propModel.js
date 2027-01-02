// Prop documents for the prop editor: loading, editing and saving buildings, structures, trees and plants.
//
//   building   world:Building {structures: [entry ids]}; entry world:BuildingStructure {entry_id: structure, pos, rot, scale}
//   structure  world:Structure {shapes: [entry ids]};    entry world:StructureShape {entry_id: shape, pos, rot, scale}
//   shape      world:BuildingShape {batched, physical}   (world:BatchedBuilding {batch, model}, physics:PhysicalShape)
//   tree       world:Tree {size: [min, max], batch, trunks, branches, placement, small_branches}; its components, in tree
//              sizes, are the trunk, the upper part ("branch") and then the small branches: arranged by a few numbers
//              until one is changed by hand, then listed one by one
//   plant      world:Plant {size: [min, max], batch, model, placement}; its component is its model, in plant sizes
//
// Buildings and structures can hold simpler versions of themselves (lods, client/js/game/world/lod/PropLod.js):
// [{screen_size, shapes: [{batched, pos, rot, scale}]}]. The model edits one version at a time (level): 0 is the prop
// itself, whose components are its entries, n is lods[n-1], whose components are its shapes.
//
// Entries are documents of their own, in a folder named after their parent next to it
// (<parent dir>/<parent id>/<parent id>__structures_<entry>.json). The model edits the raw envelopes and writes them
// back through the content API (validated against their schemas).

import { docPath, fetchDoc, listDocIds, loadIndex } from '../shared/contentClient.js';

import { COMPONENTS, UNMOVED, componentPlaces } from '../../client/js/game/world/woods/ComponentPlaces.js';
import { smallBranches, toPlaced } from '../../client/js/game/world/woods/SmallBranches.js';
import { Euler, Quaternion, Vector3 } from 'three';

const KINDS = {
	building: { label: 'Buildings', list: 'structures', child: 'structure', entrySchema: 'urn:skrot:world:BuildingStructure', entryPart: 'structures' },
	structure: { label: 'Structures', list: 'shapes', child: 'shape', entrySchema: 'urn:skrot:world:StructureShape', entryPart: 'shapes' },
	tree: { label: 'Trees' },
	plant: { label: 'Plants' },
};

const dataCache = new Map();
/** A document's data by id (cached; the editor's own edits are kept in the model, not here). */
function fetchData(id) {
	if (!dataCache.has(id)) dataCache.set(id, fetchDoc(id).then((r) => r.doc.data));
	return dataCache.get(id);
}

/** Reads these documents anew the next time: they were saved. */
function forgetData(ids) {
	for (const id of ids) dataCache.delete(id);
}

/** The documents a prop is made of, as far as they have been read: its own, and what those name in turn. */
async function usedDocs(model) {
	const ids = new Set([model.id, ...model.entries.map((e) => e.id)]);
	const visit = async (value) => {
		if (typeof value === 'string') {
			if (ids.has(value) || !dataCache.has(value)) return;
			ids.add(value);
			await visit(await dataCache.get(value).catch(() => null));
		} else if (value && typeof value === 'object') {
			for (const part of Object.values(value)) await visit(part);
		}
	};
	await visit([model.data, model.entries.map((e) => e.doc.data)]);
	return ids;
}

/** Ids of the props of a kind. */
async function listProps(kind) {
	const index = await loadIndex();
	const inFolder = (id, root, folder) => index[id].root === root && index[id].folder === folder;
	if (kind === 'building') return listDocIds((id) => id.startsWith('building_'));
	if (kind === 'structure') return listDocIds((id) => id.startsWith('structure_'));
	if (kind === 'tree') return listDocIds((id) => inFolder(id, 'forest', 'trees'));
	if (kind === 'plant') return listDocIds((id) => inFolder(id, 'vegetation', 'plants'));
	return [];
}

/** Ids a building can hold (structures) or a structure (shapes). */
async function listChildren(kind) {
	if (kind === 'building') return listDocIds((id) => id.startsWith('structure_'));
	if (kind === 'structure') return listDocIds((id) => id.startsWith('shape_'));
	return [];
}

/** What a simpler version can be made of: batched models, the low poly ones first. */
async function listProxies() {
	const ids = await listDocIds((id) => id.startsWith('batched_'));
	const isProxy = (id) => id.startsWith('batched_proxy_');
	return [...ids.filter(isProxy), ...ids.filter((id) => !isProxy(id))];
}

const UP = new Vector3(0, 1, 0);
const NEW_BRANCH = { pos: [0, 0.8, 0], rot: [1, 0, 0], scale: [0.5, 0.5, 0.5] }; // in tree sizes
const NEW_PATTERN = { count: 8, heights: [0.55, 1.2], sizes: [0.5, 0.3], tilts: [75, 20] };
const SAME = 0.00015; // values closer than this were only rounded
const SMALLEST = 0.02; // scale of a part of a tree or plant
const MODEL_UNMOVED = { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
const LABELS = ['Trunk', 'Upper part'];

const clone = (v) => JSON.parse(JSON.stringify(v));
const rounded = (values, digits = 4) => values.map((v) => +v.toFixed(digits));
const quaternionOf = (rot) => new Quaternion().setFromEuler(new Euler(...rot));
const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class PropModel {
	constructor(kind, id) {
		this.kind = kind;
		this.id = id;
		this.doc = null; // the prop's envelope
		this.path = null;
		this.saved = null; // JSON of the state as loaded / saved, per document path
		this.entries = []; // building / structure: [{id, path, doc}]
		this.removed = []; // paths of entry documents to delete on save
		this.level = 0; // the version being edited
	}

	get meta() {
		return KINDS[this.kind];
	}

	get data() {
		return this.doc.data;
	}

	get lods() {
		return this.data.lods || [];
	}

	/** The components of the version being edited: [{name, data: {pos, rot, scale}}]. */
	get items() {
		if (this.kind === 'plant') return [{ name: this.data.model, data: this.data.placement || MODEL_UNMOVED }];
		if (this.kind === 'tree') {
			if (this.level > 0) return [];
			const models = [this.choice.trunk, this.choice.branch];
			return [
				...this.places.map(({ pos, rot, scale }, i) => ({ name: `${LABELS[i]}: ${models[i]}`, data: { pos, rot, scale } })),
				...this.placed.map(({ model, pos, rot, size }) => ({ name: model, data: { pos, rot, scale: [size, size, size] } })),
			];
		}
		if (this.level > 0) return (this.lods[this.level - 1].shapes || []).map((s) => ({ name: s.batched, data: s }));
		return this.entries.map((e) => ({ name: e.doc.data.entry_id, data: e.doc.data }));
	}

	/** How many of the items the prop always has: they can be moved, but not removed or copied. */
	get fixedItems() {
		return this.kind === 'tree' ? COMPONENTS.length : this.kind === 'plant' ? 1 : 0;
	}

	async load() {
		const { path, doc } = await fetchDoc(this.id);
		this.path = path;
		this.doc = clone(doc);
		this.entries = [];
		this.removed = [];
		if (this.meta.list) {
			for (const entryId of doc.data[this.meta.list] || []) {
				const e = await fetchDoc(entryId);
				this.entries.push({ id: entryId, path: e.path, doc: clone(e.doc) });
			}
		}
		if (this.kind === 'tree') {
			this.batch = await fetchData(doc.data.batch);
			this.choice = { trunk: doc.data.trunks[0], branch: doc.data.branches[0] };
		}
		this.markSaved();
		return this;
	}

	snapshotState() {
		return JSON.stringify({ doc: this.doc, entries: this.entries.map((e) => e.doc) });
	}

	markSaved() {
		this.savedDoc = JSON.stringify(this.doc);
		this.savedEntries = new Map(this.entries.map((e) => [e.path, JSON.stringify(e.doc)]));
		this.removed = [];
	}

	/** Undo snapshot of the whole prop. */
	snapshot() {
		return { doc: clone(this.doc), entries: clone(this.entries), removed: [...this.removed] };
	}

	restore(s) {
		this.doc = clone(s.doc);
		this.entries = clone(s.entries);
		this.removed = [...s.removed];
		this.level = Math.min(this.level, this.lods.length);
	}

	/** Documents that differ from disk: {writes: [{path, doc}], deletes: [path]}. */
	changes() {
		const writes = [];
		if (JSON.stringify(this.doc) !== this.savedDoc) writes.push({ path: this.path, doc: this.doc });
		for (const e of this.entries) {
			if (this.savedEntries.get(e.path) !== JSON.stringify(e.doc)) writes.push({ path: e.path, doc: e.doc });
		}
		const keep = new Set(this.entries.map((e) => e.path));
		const deletes = this.removed.filter((p) => this.savedEntries.has(p) && !keep.has(p));
		return { writes, deletes };
	}

	// ------------------------------------------------------------------------------------------ simpler versions

	/** Adds a version after the others; content: its {shapes}, or of a tree {planes}. Returns its level. */
	addLod(screenSize, content) {
		this.data.lods = [...this.lods, { screen_size: screenSize, ...content }];
		return this.lods.length;
	}

	removeLod(level) {
		this.lods.splice(level - 1, 1);
		if (!this.lods.length) delete this.data.lods;
		this.level = 0;
	}

	// ------------------------------------------------------------------------------------------ small branches

	/** The batch's models for small branches. */
	get smallModels() {
		return this.batch.geometries.filter((name) => name.includes('_small_'));
	}

	/** Where the trunk and the upper part are (componentPlaces). */
	get places() {
		return componentPlaces(this.data.placement);
	}

	/** Where the small branches are on the trunk and branch chosen (choice), as smallBranches has them. */
	get branches() {
		return smallBranches(this.id, this.data.small_branches, [this.choice.trunk, this.choice.branch].map((name) => this.batch.trunks[name]), this.places);
	}

	/** The same as a list in the document. */
	get placed() {
		const spec = this.data.small_branches;
		return (spec && spec.placed) || toPlaced(this.branches, this.places);
	}

	/** That list, from now on kept in the document. */
	placeByHand() {
		const placed = this.placed;
		this.data.small_branches ||= { models: this.smallModels, ...clone(NEW_PATTERN) };
		this.data.small_branches.placed = placed;
		return placed;
	}

	/** Arranges all small branches again, by changed numbers. */
	arrange(changes = {}) {
		const spec = { models: this.smallModels, ...clone(NEW_PATTERN), ...this.data.small_branches, ...changes };
		delete spec.placed;
		this.data.small_branches = spec;
	}

	// ------------------------------------------------------------------------------------------ components

	/** Add a component to the version being edited. Returns its index. */
	addItem(name, transform = {}) {
		if (this.kind === 'tree') {
			const { pos, rot, scale } = { ...clone(NEW_BRANCH), ...transform };
			return this.fixedItems + this.placeByHand().push({ model: name, pos, rot, size: scale[0] }) - 1;
		}
		if (this.level === 0) return this.addEntry(name, transform);
		const { shapes } = this.lods[this.level - 1];
		shapes.push({ batched: name, pos: transform.pos || [0, 5, 0], rot: transform.rot || [0, 0, 0], scale: transform.scale || [10, 10, 10] });
		return shapes.length - 1;
	}

	duplicateItem(i) {
		if (this.kind === 'tree') { // further around the stem
			const { model, part, pos, rot, size } = this.placed[i - this.fixedItems];
			const turn = new Quaternion().setFromAxisAngle(UP, 0.7);
			const { x, y, z } = new Euler().setFromQuaternion(quaternionOf(rot).premultiply(turn));
			const at = this.addItem(model, { pos: [...pos], scale: [size] });
			if (part !== undefined) this.placed[at - this.fixedItems].part = part;
			this.setTransform(at, 'rot', [x, y, z]);
			return at;
		}
		if (this.level === 0) return this.duplicateEntry(i);
		const s = this.lods[this.level - 1].shapes[i];
		return s ? this.addItem(s.batched, { pos: [s.pos[0] + 2, s.pos[1], s.pos[2] + 2], rot: [...s.rot], scale: [...s.scale] }) : -1;
	}

	removeItem(i) {
		if (this.kind === 'tree') this.placeByHand().splice(i - this.fixedItems, 1);
		else if (this.level === 0) this.removeEntry(i);
		else this.lods[this.level - 1].shapes.splice(i, 1);
	}

	// ------------------------------------------------------------------------------------------ entries

	/** A free entry id for a child: <prop>__<part>_<child>, then _2, _3 ... */
	entryIdFor(childId) {
		const base = `${this.id}__${this.meta.entryPart}_${childId}`;
		const taken = new Set(this.entries.map((e) => e.id));
		for (const p of this.savedEntries.keys()) taken.add(p.split('/').pop().replace(/\.json$/, ''));
		if (!taken.has(base)) return base;
		for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
	}

	/** Add a child entry (a structure to a building, a shape to a structure). Returns its index. */
	addEntry(childId, transform = {}) {
		const id = this.entryIdFor(childId);
		const dir = this.path.replace(/\.json$/, ''); // entries live in a folder named after the prop
		const doc = {
			_meta: { $schema: this.meta.entrySchema, lineage: { author: 'skrot', createdAt: new Date().toISOString() }, status: 'DRAFT' },
			data: {
				id, entry_id: childId,
				pos: transform.pos || [0, 0, 0], rot: transform.rot || [0, 0, 0], scale: transform.scale || [1, 1, 1],
			},
		};
		this.entries.push({ id, path: `${dir}/${id}.json`, doc });
		this.data[this.meta.list] = this.entries.map((e) => e.id);
		return this.entries.length - 1;
	}

	duplicateEntry(i) {
		const e = this.entries[i];
		if (!e) return -1;
		const d = e.doc.data;
		return this.addEntry(d.entry_id, { pos: [d.pos[0] + 2, d.pos[1], d.pos[2] + 2], rot: [...d.rot], scale: [...d.scale] });
	}

	removeEntry(i) {
		const e = this.entries[i];
		if (!e) return;
		this.entries.splice(i, 1);
		if (this.savedEntries.has(e.path)) this.removed.push(e.path);
		this.data[this.meta.list] = this.entries.map((x) => x.id);
	}

	setTransform(i, key, value) {
		const item = this.items[i];
		if (!item) return;
		const values = rounded(value);
		if (this.kind !== 'tree' && this.kind !== 'plant') {
			item.data[key] = values;
			return;
		}
		const old = item.data[key];
		const changed = values.reduce((most, v, n) => (Math.abs(v - old[n]) > Math.abs(values[most] - old[most]) ? n : most), 0);
		if (Math.abs(values[changed] - old[changed]) < SAME) return;
		if (i < this.fixedItems) {
			this.placeComponent(i, { ...clone(item.data), [key]: key === 'scale' ? values.map((v) => Math.max(v, SMALLEST)) : values });
			return;
		}
		const branch = this.placeByHand()[i - this.fixedItems];
		if (key === 'scale') branch.size = Math.max(values[changed], SMALLEST); // the same in all directions
		else branch[key] = values;
		if (key === 'pos') delete branch.part; // it grows on what is at its height
	}

	/** Moves a tree's trunk or upper part with the small branches on it, or a plant's model. place: {pos, rot, scale} */
	placeComponent(i, place) {
		const { data } = this;
		if (this.kind === 'plant') {
			if (isSame(place, MODEL_UNMOVED)) delete data.placement;
			else data.placement = place;
			return;
		}
		const before = this.places;
		const { [COMPONENTS[i]]: _, ...others } = data.placement || {};
		const placement = isSame(place, UNMOVED[COMPONENTS[i]]) ? others : { ...others, [COMPONENTS[i]]: place };
		if (Object.keys(placement).length) data.placement = placement;
		else delete data.placement;
		if (data.small_branches && data.small_branches.placed) this.carryBranches(i, before);
	}

	/** Small branches placed by hand stay where they are on a part that was moved: before, the places until then. */
	carryBranches(i, before) {
		const was = before[i], now = this.places[i];
		const back = was.quaternion.clone().invert();
		const stretch = new Vector3(...now.scale).divide(new Vector3(...was.scale));
		for (const branch of this.data.small_branches.placed) {
			branch.part ??= branch.pos[1] < before[1].pos[1] ? 0 : 1;
			if (branch.part !== i) continue;
			const pos = new Vector3(...branch.pos).sub(new Vector3(...was.pos)).applyQuaternion(back).multiply(stretch);
			const turned = quaternionOf(branch.rot).premultiply(back).premultiply(now.quaternion);
			const { x, y, z } = new Euler().setFromQuaternion(turned);
			// Finer than what is typed: a drag moves them many times.
			branch.pos = rounded(pos.applyQuaternion(now.quaternion).add(new Vector3(...now.pos)).toArray(), 6);
			branch.rot = rounded([x, y, z], 6);
		}
	}
}

/** Whether an id is in the content index (for entries written by this editor before the index caught up). */
async function isIndexed(id) {
	await loadIndex();
	return !!docPath(id);
}

export { KINDS, PropModel, usedDocs, fetchData, forgetData, listProps, listProxies, listChildren, isIndexed };
