// Terrain height chunks on disk: cuts each height grid (world:TerrainHeights, data/assets/.../<heights>.r32) into the
// chunk pyramid the game streams (client/js/3d/three/terrain/TerrainChunks.js has the layout and file format) and
// writes the descriptor's "chunks" field.
//
// The chunk files go to <heights>.chunks/ next to the .r32. A chunk whose bytes are unchanged is not rewritten, so a
// save touches only the chunks under the edit; chunk files of a pyramid that no longer has them are removed.

import fs from 'node:fs';
import path from 'node:path';
import { DEFAULTS } from './audit.js';
import { writeContent } from './contentWrite.js';
import { chunkLevels, chunkDescriptor, cutChunk, encodeChunk, chunkFileName, chunkFolder, PAGE_AREA } from '../../client/js/3d/three/terrain/TerrainChunks.js';

const REPO_ROOT = path.resolve(DEFAULTS.contentRoot, '../..');
const DATA_ASSETS = path.join(REPO_ROOT, 'data', 'assets');
const HEIGHTS_URN = 'urn:skrot:world:TerrainHeights';

function listJson(dir, out = []) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const abs = path.join(dir, entry.name);
		if (entry.isDirectory()) listJson(abs, out);
		else if (entry.name.endsWith('.json') && !DEFAULTS.exclude.includes(entry.name)) out.push(abs);
	}
	return out;
}

/** Every world:TerrainHeights document: [{ abs, rel, doc }]. */
export function heightDescriptors() {
	const list = [];
	for (const abs of listJson(DEFAULTS.contentRoot)) {
		let doc;
		try { doc = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { continue; }
		if (doc?._meta?.$schema === HEIGHTS_URN) list.push({ abs, rel: path.relative(REPO_ROOT, abs).split(path.sep).join('/'), doc });
	}
	return list;
}

/** The .r32 file of a heights basename under data/assets, or null. */
function findHeightFile(basename, dir = DATA_ASSETS) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const abs = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name.endsWith('.chunks')) continue;
			const found = findHeightFile(basename, abs);
			if (found) return found;
		} else if (entry.name === basename + '.r32') return abs;
	}
	return null;
}

/**
 * Cut one descriptor's grid into chunk files and set its "chunks" field.
 * @returns {{id, written: number, unchanged: number, removed: number, descriptor: boolean}}
 */
export function exportHeightChunks(entry, { check = false } = {}) {
	const data = entry.doc.data;
	const file = findHeightFile(data.heights);
	if (!file) throw new Error(`${entry.rel}: no height file ${data.heights}.r32 under data/assets`);
	const bytes = fs.readFileSync(file);
	const grid = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
	if (grid.length !== data.width * data.height) {
		throw new Error(`${entry.rel}: ${data.heights}.r32 has ${grid.length} samples, not ${data.width} x ${data.height}`);
	}
	const folder = chunkFolder(file);
	const levels = chunkLevels(data.width, data.height);
	const page = new Float32Array(PAGE_AREA);
	const keep = new Set();
	let written = 0, unchanged = 0, removed = 0;
	if (!check) fs.mkdirSync(folder, { recursive: true });
	for (const info of levels) {
		for (let cz = 0; cz < info.chunksZ; cz++) {
			for (let cx = 0; cx < info.chunksX; cx++) {
				const name = chunkFileName(info.level, cx, cz);
				keep.add(name);
				const out = encodeChunk(cutChunk(grid, data.width, info, cx, cz, page));
				const abs = path.join(folder, name);
				if (fs.existsSync(abs) && Buffer.from(out).equals(fs.readFileSync(abs))) {
					unchanged++;
					continue;
				}
				written++;
				if (!check) fs.writeFileSync(abs, out);
			}
		}
	}
	if (fs.existsSync(folder)) {
		for (const name of fs.readdirSync(folder)) {
			if (name.endsWith('.hchunk') && !keep.has(name)) {
				removed++;
				if (!check) fs.unlinkSync(path.join(folder, name));
			}
		}
	}
	const wanted = chunkDescriptor(data.width, data.height);
	const descriptor = JSON.stringify(data.chunks) !== JSON.stringify(wanted);
	if (descriptor && !check) {
		data.chunks = wanted;
		writeContent({ writes: [{ path: entry.rel, doc: entry.doc }] });
	}
	return { id: data.id, written, unchanged, removed, descriptor };
}

/** Export the chunks of every descriptor whose grid is the given .r32 file (absolute path); [] if none. */
export function exportChunksForHeightFile(absFile) {
	const base = path.basename(absFile, '.r32');
	return heightDescriptors().filter((e) => e.doc.data.heights === base).map((e) => exportHeightChunks(e));
}
