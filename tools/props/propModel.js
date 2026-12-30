// Prop documents for the prop editor: loading, editing and saving buildings, structures, trees and plants.
//
//   building   world:Building {structures: [entry ids]}; entry world:BuildingStructure {entry_id: structure, pos, rot, scale}
//   structure  world:Structure {shapes: [entry ids]};    entry world:StructureShape {entry_id: shape, pos, rot, scale}
//   shape      world:BuildingShape {batched, physical}   (world:BatchedBuilding {batch, model}, physics:PhysicalShape)
//   tree       world:Tree {size: [min, max], batch, trunks, branches}
//   plant      world:Plant {size: [min, max], batch, model}
//
// Entries are documents of their own, in a folder named after their parent next to it
// (<parent dir>/<parent id>/<parent id>__structures_<entry>.json). The model edits the raw envelopes and writes them
// back through the content API (validated against their schemas).

import { docPath, fetchDoc, listDocIds, loadIndex } from '../shared/contentClient.js';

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

const clone = (v) => JSON.parse(JSON.stringify(v));

class PropModel {
	constructor(kind, id) {
		this.kind = kind;
		this.id = id;
		this.doc = null; // the prop's envelope
		this.path = null;
		this.saved = null; // JSON of the state as loaded / saved, per document path
		this.entries = []; // building / structure: [{id, path, doc}]
		this.removed = []; // paths of entry documents to delete on save
	}

	get meta() {
		return KINDS[this.kind];
	}

	get data() {
		return this.doc.data;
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
		const e = this.entries[i];
		if (e) e.doc.data[key] = value.map((v) => Math.round(v * 10000) / 10000);
	}
}

/** Whether an id is in the content index (for entries written by this editor before the index caught up). */
async function isIndexed(id) {
	await loadIndex();
	return !!docPath(id);
}

export { KINDS, PropModel, fetchData, listProps, listChildren, isIndexed };
