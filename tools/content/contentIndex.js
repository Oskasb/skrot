// The content index (data/json/index.json) and the content bundle (data/content_bundle.json), both generated from the
// files under data/. Used by the editor server (Server/editor/FileProcessor.js) and for the published site
// (tools/content/cli/build-index.mjs).
//
//   index    { <file name>: { path, root, folder, format, hash } }, what the client resolves names with. The hash is of
//            the file's content, so it is the same on every computer and changes only when the content does.
//            A folder of streamed files (<heights>.chunks/, <map>.tiles/) is one entry, format "folder", with the hash
//            of each file in it: { ..., files: { <file>: hash } }. These are found by path, not by name.
//   bundle   { <document name>: [hash, document] }, every JSON document in one file, for a client that has none yet.
//
// The client (client/js/data_pipeline/ContentStore.js) keeps what it has loaded and fetches what has another hash.

import fs from 'node:fs';
import path from 'node:path';
import { contentHash, isHashedAsText } from './contentHash.js';

const INDEX_FILE = 'json/index.json';
const BUNDLE_FILE = 'content_bundle.json';
const GENERATED = new Set([INDEX_FILE, BUNDLE_FILE]);
const DESIGNS = 'json/design'; // why the content is as it is: for its makers, neither loaded nor published
const STREAMED_FOLDER = /\.(chunks|tiles)$/;

// The index is keyed by file name, so files sharing a name (model.FBX next to model.glb) compete for one entry. A format
// the client loads wins over other runtime formats, which win over source formats; then the alphabetically first format,
// then file path.
const CLIENT_FORMATS = ['json', 'glb', 'png', 'r32'];
const SOURCE_FORMATS = ['fbx', 'blend', 'max', 'ma', 'mb', 'psd', 'xcf', 'kra'];

function rank(format) {
	if (CLIENT_FORMATS.includes(format.toLowerCase())) return 0;
	return SOURCE_FORMATS.includes(format.toLowerCase()) ? 2 : 1;
}

const before = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The index entry of a file by its path under data/: its name, and the folders as the client puts the url together. */
function entryOf(rel) {
	const parts = rel.split('/');
	const [name, format = ''] = parts.pop().split('.');
	const folders = ['data', ...parts];
	return {
		name, rel,
		entry: { path: folders.slice(1, -2).map((f) => f + '/').join(''), root: folders[folders.length - 2] ?? '', folder: folders[folders.length - 1], format },
	};
}

class ContentIndex {
	constructor(dataDir) {
		this.dataDir = dataDir;
		this.files = new Map(); // path under data/ -> { mtimeMs, size, hash, text (documents) }
	}

	/**
	 * Bring the hashes up to date with the files on disk; only files with another date or size are read.
	 * Returns the paths whose content is new or changed, and those that are gone.
	 */
	scan() {
		const changed = [], found = new Set();
		const walk = (dir) => {
			for (const ent of fs.readdirSync(path.join(this.dataDir, dir), { withFileTypes: true })) {
				const rel = dir ? `${dir}/${ent.name}` : ent.name;
				if (rel === DESIGNS) continue;
				if (ent.isDirectory()) walk(rel);
				else if (!GENERATED.has(rel) && !/\.tmp$/i.test(rel)) {
					if (this.update(rel)) changed.push(rel);
					if (this.files.has(rel)) found.add(rel);
				}
			}
		};
		walk('');
		const removed = [...this.files.keys()].filter((rel) => !found.has(rel));
		for (const rel of removed) this.files.delete(rel);
		return { changed, removed };
	}

	/** True when the file's content is new or changed. A file that cannot be read now keeps its entry. */
	update(rel) {
		const full = path.join(this.dataDir, rel);
		const known = this.files.get(rel);
		try {
			const { mtimeMs, size } = fs.statSync(full);
			if (known && known.mtimeMs === mtimeMs && known.size === size) return false;
			const bytes = fs.readFileSync(full);
			const hash = contentHash(bytes, isHashedAsText(rel));
			this.files.set(rel, { mtimeMs, size, hash, text: rel.startsWith('json/') && rel.endsWith('.json') ? bytes.toString('utf8') : null });
			return !known || known.hash !== hash;
		} catch (error) {
			if (error.code !== 'ENOENT') console.log('Content index: could not read', rel, error.message);
			return false;
		}
	}

	hashOf(rel) {
		return this.files.get(rel)?.hash;
	}

	/** The index as text, an entry per line: a change to one file is a change to one line. */
	indexText() {
		const chosen = new Map(), folders = new Map();
		for (const [rel, { hash }] of this.files) {
			const dir = path.posix.dirname(rel);
			if (STREAMED_FOLDER.test(dir)) {
				if (!folders.has(dir)) folders.set(dir, []);
				folders.get(dir).push([path.posix.basename(rel), hash]);
				continue;
			}
			const file = { ...entryOf(rel), hash };
			const other = chosen.get(file.name);
			const wins = !other || (rank(file.entry.format) - rank(other.entry.format)
				|| before(file.entry.format, other.entry.format) || before(rel, other.rel)) < 0;
			if (wins) chosen.set(file.name, file);
		}
		const entries = [...chosen.values()].map(({ name, entry, hash }) => [name, { ...entry, hash }]);
		for (const [dir, files] of folders) {
			const { entry } = entryOf(`${dir}/x`);
			files.sort((a, b) => before(a[0], b[0]));
			entries.push([path.posix.basename(dir), { ...entry, format: 'folder', files: Object.fromEntries(files) }]);
		}
		entries.sort((a, b) => before(a[0], b[0]));
		return '{\n' + entries.map(([name, entry]) => `${JSON.stringify(name)}:${JSON.stringify(entry)}`).join(',\n') + '\n}\n';
	}

	/** Every document with its hash. One that is not valid JSON at the moment is left out: the client asks for it alone. */
	bundleText() {
		const out = [];
		for (const [rel, { hash, text }] of this.files) {
			if (text === null) continue;
			try {
				out.push(`${JSON.stringify(path.posix.basename(rel, '.json'))}:${JSON.stringify([hash, JSON.parse(text)])}`);
			} catch { /* being written, or broken: the audit reports it */ }
		}
		return '{\n' + out.sort(before).join(',\n') + '\n}\n';
	}

	/** Write the index if it differs from the file. */
	writeIndex() {
		const file = path.join(this.dataDir, INDEX_FILE);
		const text = this.indexText();
		let current = null;
		try { current = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { /* none yet */ }
		if (current === text) return false;
		fs.writeFileSync(file, text);
		return true;
	}

	writeBundle() {
		fs.writeFileSync(path.join(this.dataDir, BUNDLE_FILE), this.bundleText());
	}
}

export { ContentIndex, INDEX_FILE, BUNDLE_FILE, GENERATED, entryOf };
