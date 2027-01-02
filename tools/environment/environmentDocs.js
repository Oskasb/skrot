// The documents the environment tool edits: every environment with its colours, the sky and all clouds. An edit changes
// them here and goes to disk with save(); undo and redo put back whole documents.

import { fetchDoc, listDocIds, writeContent } from '../shared/contentClient.js';

const LIST = 'environments';
const SKY = 'sky_default';
const START = 'environments__current'; // the light a game starts with, before it changes to the chosen environment
const PARTS = ['sun', 'ambient', 'fog'];

const clone = (v) => JSON.parse(JSON.stringify(v));

class EnvironmentDocs {
	constructor(onChange) {
		this.onChange = onChange; // after every change, also undo and redo
		this.docs = new Map(); // id -> {path, doc, saved: JSON of the data on disk, null for a new document}
		this.undone = [];
		this.done = [];
		this.before = null;
	}

	async load() {
		const add = async (id) => {
			const { path, doc } = await fetchDoc(id);
			this.docs.set(id, { path, doc: clone(doc), saved: JSON.stringify(doc.data) });
			return doc.data;
		};
		const clouds = await listDocIds((id) => id.startsWith('clouds_'));
		const [list] = await Promise.all([add(LIST), add(SKY), ...clouds.map(add)]);
		await Promise.all(list.items.map(async (id) => Promise.all((await add(id)).configs.map(add))));
	}

	data(id) { return this.docs.get(id).doc.data; }
	get sky() { return this.data(SKY); }
	environments() { return this.data(LIST).items.filter((id) => id !== START).map((id) => this.data(id)); }
	/** The document with the sun, ambient or fog colour of an environment. */
	part(environment, name) { return environment.configs.map((id) => this.data(id)).find((d) => d.entry_id === name); }
	cloudIds() { return [...this.docs.keys()].filter((id) => id.startsWith('clouds_')).sort(); }

	/** An environment as ThreeEnvironment.applyEdit takes it. */
	values(environment) {
		const configs = {};
		for (const name of PARTS) {
			const { color, density } = this.part(environment, name);
			configs[name] = density === undefined ? { color } : { color, density };
		}
		return { sky: environment.sky, clouds: environment.clouds, configs };
	}

	// ---- edits

	snapshot() {
		return new Map([...this.docs].map(([id, { path, doc, saved }]) => [id, { path, saved, text: JSON.stringify(doc) }]));
	}

	/** Changes the data; calls with the same drag open make one undo step, until commit(). */
	edit(change) {
		this.before ||= this.snapshot();
		change();
		this.onChange();
	}

	commit() {
		const before = this.before;
		this.before = null;
		if (!before || ![...this.docs].some(([id, d]) => before.get(id)?.text !== JSON.stringify(d.doc))) return;
		this.done.push(before);
		if (this.done.length > 100) this.done.shift();
		this.undone.length = 0;
		this.onChange();
	}

	restore(from, to) {
		this.commit();
		const snapshot = from.pop();
		if (!snapshot) return;
		to.push(this.snapshot());
		const docs = new Map();
		for (const [id, { path, text }] of snapshot) docs.set(id, { path, doc: JSON.parse(text), saved: this.docs.get(id)?.saved ?? null });
		// A document saved after this step stays: it is on disk.
		for (const [id, d] of this.docs) if (!docs.has(id) && d.saved !== null) docs.set(id, d);
		this.docs = docs;
		this.onChange();
	}

	undo() { this.restore(this.done, this.undone); }
	redo() { this.restore(this.undone, this.done); }

	add(id, like, change) {
		const source = this.docs.get(like);
		const doc = clone(source.doc);
		doc._meta.lineage = { author: 'skrot', createdAt: new Date().toISOString() };
		doc.data.id = id;
		change?.(doc.data);
		this.docs.set(id, { path: source.path.replaceAll(like, id), doc, saved: null });
	}

	static nameProblem(name, taken) {
		if (!/^[a-z][a-z0-9_]*$/.test(name) || name.includes('__')) return 'A name has small letters, numbers and single _ only.';
		return taken ? `There is already one named ${name}.` : null;
	}

	/** A copy of an environment under another name. Returns its data. */
	copyEnvironment(environment, name) {
		const id = `${LIST}__${name}`;
		const problem = EnvironmentDocs.nameProblem(name, this.docs.has(id));
		if (problem) throw new Error(problem);
		this.edit(() => {
			this.add(id, environment.id, (data) => {
				data.entry_id = name;
				data.configs = data.configs.map((part) => part.replace(environment.id, id));
			});
			for (const part of environment.configs) {
				const source = this.docs.get(part);
				const partId = part.replace(environment.id, id);
				this.add(partId, part);
				this.docs.get(partId).path = source.path.replaceAll(environment.id, id);
			}
			this.data(LIST).items.push(id);
		});
		this.commit();
		return this.data(id);
	}

	/** A copy of the clouds under another name, given to the environment. Returns its id. */
	copyClouds(from, name, environment) {
		const id = `clouds_${name}`;
		const problem = EnvironmentDocs.nameProblem(name, this.docs.has(id));
		if (problem) throw new Error(problem);
		this.edit(() => {
			this.add(id, from);
			environment.clouds = id;
		});
		this.commit();
		return id;
	}

	// ---- disk

	/** The environments, parts and clouds that are on disk and not here yet; and not those that are gone. */
	async loadMissing() {
		const add = async (id) => {
			if (this.docs.has(id)) return this.data(id);
			const { path, doc } = await fetchDoc(id);
			this.docs.set(id, { path, doc: clone(doc), saved: JSON.stringify(doc.data) });
			return doc.data;
		};
		const clouds = await listDocIds((id) => id.startsWith('clouds_'));
		await Promise.all(clouds.map(add));
		await Promise.all(this.data(LIST).items.map(async (id) => Promise.all((await add(id)).configs.map(add))));
		const used = new Set(this.environments().map((e) => e.clouds));
		for (const id of this.cloudIds()) if (this.docs.get(id).saved !== null && !clouds.includes(id) && !used.has(id)) this.docs.delete(id);
	}

	/**
	 * Documents changed on disk: takes them over, all but those with unsaved edits. Returns {taken: ids, conflicts: ids};
	 * take(id) then shows the version on disk, keep(id) goes on with the edits.
	 */
	async follow(change) {
		this.commit();
		const taken = [], conflicts = [];
		for (const id of change.ids) {
			const here = this.docs.get(id);
			if (!here) continue;
			const { doc } = await fetchDoc(id);
			const text = JSON.stringify(doc.data);
			if (text === here.saved) continue;
			if (JSON.stringify(here.doc.data) === here.saved) {
				Object.assign(here, { doc: clone(doc), saved: text });
				taken.push(id);
			} else conflicts.push(id);
		}
		await this.loadMissing();
		return { taken, conflicts };
	}

	async take(id) {
		const { doc } = await fetchDoc(id);
		Object.assign(this.docs.get(id), { doc: clone(doc), saved: JSON.stringify(doc.data) });
		await this.loadMissing();
		this.onChange();
	}

	async keep(id) {
		this.docs.get(id).saved = JSON.stringify((await fetchDoc(id)).doc.data);
		this.onChange();
	}

	unsaved() {
		return [...this.docs].filter(([, d]) => JSON.stringify(d.doc.data) !== d.saved).map(([id]) => id);
	}

	async save() {
		this.commit();
		const ids = this.unsaved();
		// Saving over what another tab or tool saved since would drop its changes.
		for (const id of ids) {
			const { saved } = this.docs.get(id);
			if (saved === null) continue;
			const { doc } = await fetchDoc(id);
			if (JSON.stringify(doc.data) !== saved) throw new Error(`${id} changed on disk since this tab loaded it. Nothing was saved. Choose which version to use first.`);
		}
		const writes = ids.map((id) => ({ path: this.docs.get(id).path, doc: clone(this.docs.get(id).doc) }));
		await writeContent({ writes });
		writes.forEach(({ doc }) => { const d = this.docs.get(doc.data.id); if (d) d.saved = JSON.stringify(doc.data); });
		this.onChange();
		return ids;
	}

	/** Back to what is on disk, as one undo step. */
	revert() {
		this.edit(() => {
			for (const [id, d] of [...this.docs]) {
				if (d.saved === null) this.docs.delete(id);
				else d.doc.data = JSON.parse(d.saved);
			}
		});
		this.commit();
	}
}

export { EnvironmentDocs, PARTS };
