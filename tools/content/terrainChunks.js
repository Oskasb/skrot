// Terrain streaming files on disk, cut from the files the terrain tool edits:
//
//   heights  world:TerrainHeights, <heights>.r32  ->  <heights>.chunks/<level>_<x>_<z>.hchunk      (descriptor "chunks")
//   ground   world:Terrain ground, <ground>.png   ->  <ground>.chunks/<level>_<x>_<z>.gchunk       (doc "groundChunks")
//   map      the world photographed               ->  <map>.tiles/<level>_<x>_<y>.webp             (doc "mapTiles")
//            by tools/worldmap
//
// client/js/3d/three/terrain/TerrainChunks.js has the chunk layouts and the height file format. A ground chunk is the
// chunk's ground page (GROUND_PAGE_SIDE^2 RGBA, cutGroundChunk) compressed with zlib (the browser inflates it with
// DecompressionStream('deflate')). Map tiles are MAP_TILE x MAP_TILE pictures, halved level by level down to one tile.
//
// Each file goes next to its source. A file whose bytes are unchanged is not rewritten, so a save touches only what
// the edit changed; files of a pyramid that no longer has them are removed.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DEFAULTS } from './audit.js';
import { writeContent } from './contentWrite.js';
import { decodePng } from './png.js';
import {
	chunkLevels, groundLevels, chunkDescriptor, cutChunk, encodeChunk, chunkFileName, chunkFolder, PAGE_AREA,
	GROUND_RATIO, GROUND_CHUNK, GROUND_BORDER, GROUND_PAGE_BYTES, cutGroundChunk, groundChunkFileName, groundChunkFolder
} from '../../client/js/3d/three/terrain/TerrainChunks.js';

const REPO_ROOT = path.resolve(DEFAULTS.contentRoot, '../..');
const DATA_ASSETS = path.join(REPO_ROOT, 'data', 'assets');
const HEIGHTS_URN = 'urn:skrot:world:TerrainHeights';
const TERRAIN_URN = 'urn:skrot:world:Terrain';
const MAP_TILE = 512;
const MAP_FOLDER = path.join(DATA_ASSETS, 'images', 'textures');
export const GROUND_CHUNK_FORMAT = 'rgba8-deflate';

function listJson(dir, out = []) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const abs = path.join(dir, entry.name);
		if (entry.isDirectory()) listJson(abs, out);
		else if (entry.name.endsWith('.json') && !DEFAULTS.exclude.includes(entry.name)) out.push(abs);
	}
	return out;
}

function docsOf(urn) {
	const list = [];
	for (const abs of listJson(DEFAULTS.contentRoot)) {
		let doc;
		try { doc = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { continue; }
		if (doc?._meta?.$schema === urn) list.push({ abs, rel: path.relative(REPO_ROOT, abs).split(path.sep).join('/'), doc });
	}
	return list;
}

/** Every world:TerrainHeights document: [{ abs, rel, doc }]. */
export function heightDescriptors() {
	return docsOf(HEIGHTS_URN);
}

/** Every world:Terrain document: [{ abs, rel, doc }]. */
export function terrainDocs() {
	return docsOf(TERRAIN_URN);
}

/** The file <basename><ext> under data/assets (outside generated folders), or null. */
function findAsset(basename, ext, dir = DATA_ASSETS) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const abs = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name.endsWith('.chunks') || entry.name.endsWith('.tiles')) continue;
			const found = findAsset(basename, ext, abs);
			if (found) return found;
		} else if (entry.name === basename + ext) return abs;
	}
	return null;
}

/** Write the files { name: bytes } into folder, leaving unchanged ones; remove files with the extension not listed. */
function syncFolder(folder, files, ext, check) {
	let written = 0, unchanged = 0, removed = 0;
	if (!check) fs.mkdirSync(folder, { recursive: true });
	for (const [name, bytes] of files) {
		const abs = path.join(folder, name);
		if (fs.existsSync(abs) && Buffer.from(bytes).equals(fs.readFileSync(abs))) { unchanged++; continue; }
		written++;
		if (!check) fs.writeFileSync(abs, bytes);
	}
	if (fs.existsSync(folder)) {
		for (const name of fs.readdirSync(folder)) {
			if (name.endsWith(ext) && !files.has(name)) {
				removed++;
				if (!check) fs.unlinkSync(path.join(folder, name));
			}
		}
	}
	return { written, unchanged, removed };
}

/** Set a field of a document's data (written through the content API) when it differs; returns whether it did. */
function setField(entry, key, value, check) {
	if (JSON.stringify(entry.doc.data[key]) === JSON.stringify(value)) return false;
	if (!check) {
		entry.doc.data[key] = value;
		writeContent({ writes: [{ path: entry.rel, doc: entry.doc }] });
	}
	return true;
}

// ------------------------------------------------------------------------------------------------------------ heights

/**
 * Cut one height descriptor's grid into chunk files and set its "chunks" field.
 * @returns {{id, kind, written: number, unchanged: number, removed: number, descriptor: boolean}}
 */
export function exportHeightChunks(entry, { check = false } = {}) {
	const data = entry.doc.data;
	const file = findAsset(data.heights, '.r32');
	if (!file) throw new Error(`${entry.rel}: no height file ${data.heights}.r32 under data/assets`);
	const bytes = fs.readFileSync(file);
	const grid = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
	if (grid.length !== data.width * data.height) {
		throw new Error(`${entry.rel}: ${data.heights}.r32 has ${grid.length} samples, not ${data.width} x ${data.height}`);
	}
	const page = new Float32Array(PAGE_AREA);
	const files = new Map();
	for (const info of chunkLevels(data.width, data.height)) {
		for (let cz = 0; cz < info.chunksZ; cz++) {
			for (let cx = 0; cx < info.chunksX; cx++) {
				files.set(chunkFileName(info.level, cx, cz), encodeChunk(cutChunk(grid, data.width, info, cx, cz, page)));
			}
		}
	}
	const r = syncFolder(chunkFolder(file), files, '.hchunk', check);
	const descriptor = setField(entry, 'chunks', chunkDescriptor(data.width, data.height), check);
	return { id: data.id, kind: 'heights', ...r, descriptor };
}

// ------------------------------------------------------------------------------------------------------------- ground

/** RGBA bytes of an image scaled to width x height (nearest texel: the channels are indices). */
function scaleNearest(img, width, height) {
	if (img.width === width && img.height === height) return img.rgba;
	const out = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++) {
		const sy = Math.min(img.height - 1, Math.floor((y + 0.5) * img.height / height));
		for (let x = 0; x < width; x++) {
			const sx = Math.min(img.width - 1, Math.floor((x + 0.5) * img.width / width));
			out.set(img.rgba.subarray((sy * img.width + sx) * 4, (sy * img.width + sx) * 4 + 4), (y * width + x) * 4);
		}
	}
	return out;
}

/** The height descriptor data a world:Terrain doc uses. */
function heightsOf(entry) {
	const h = heightDescriptors().find((e) => e.doc.data.id === entry.doc.data.heights);
	if (!h) throw new Error(`${entry.rel}: no height descriptor ${entry.doc.data.heights}`);
	return h.doc.data;
}

/** The bytes of a zlib file that already holds the page, else null: compressing is slow and most chunks stay the same. */
function compressedAs(file, page) {
	try {
		const bytes = fs.readFileSync(file);
		return zlib.inflateSync(bytes).equals(page) ? bytes : null;
	} catch {
		return null; // not there, or not a chunk
	}
}

/** Cut a terrain's ground map into ground chunk files (groundLevels) and set its "groundChunks" field. */
export function exportGroundChunks(entry, { check = false } = {}) {
	const data = entry.doc.data;
	const file = findAsset(data.ground, '.png');
	if (!file) throw new Error(`${entry.rel}: no ground map ${data.ground}.png under data/assets`);
	const heights = heightsOf(entry);
	const width = heights.width * GROUND_RATIO, height = heights.height * GROUND_RATIO;
	const rgba = scaleNearest(decodePng(fs.readFileSync(file)), width, height);
	const levels = groundLevels(heights.width, heights.height);
	const page = new Uint8Array(GROUND_PAGE_BYTES);
	const folder = groundChunkFolder(file);
	const files = new Map();
	for (const info of levels) {
		for (let cz = 0; cz < info.chunksZ; cz++) {
			for (let cx = 0; cx < info.chunksX; cx++) {
				cutGroundChunk(rgba, width, height, info, cx, cz, page);
				const name = groundChunkFileName(info.level, cx, cz);
				files.set(name, compressedAs(path.join(folder, name), page) || zlib.deflateSync(page, { level: 9 }));
			}
		}
	}
	const r = syncFolder(folder, files, '.gchunk', check);
	const descriptor = setField(entry, 'groundChunks', { size: GROUND_CHUNK, border: GROUND_BORDER, levels: levels.length, format: GROUND_CHUNK_FORMAT }, check);
	return { id: data.id, kind: 'ground', ...r, descriptor };
}

// ---------------------------------------------------------------------------------------------------------------- map

/**
 * The files of a photographed map, by name (<level>_<x>_<y>.webp); throws unless the pyramid is complete.
 * @param {{width: number, height: number, levels: number, tiles: Object<string, string>}} body tiles: base64-encoded WebP
 */
export function photographedTiles({ width, height, levels, tiles }) {
	const files = new Map();
	for (let level = 0; level < levels; level++) {
		const across = Math.ceil(width / 2 ** level / MAP_TILE), down = Math.ceil(height / 2 ** level / MAP_TILE);
		for (let ty = 0; ty < down; ty++) {
			for (let tx = 0; tx < across; tx++) {
				const name = `${level}_${tx}_${ty}.webp`;
				const bytes = Buffer.from(tiles?.[name] ?? '', 'base64');
				if (bytes.toString('latin1', 8, 12) !== 'WEBP') throw new Error(`map tile ${name} is missing or not WebP`);
				files.set(name, bytes);
			}
		}
	}
	if (files.size === 0 || files.size !== Object.keys(tiles).length) throw new Error('the map tiles do not match the size of the map');
	return files;
}

/** Write the map tiles of a terrain photographed by tools/worldmap ({ terrain, ...photographedTiles }), and set its "mapTiles" field. */
export function writeMapTiles(body) {
	const entry = terrainDocs().find((e) => e.doc.data.id === body?.terrain);
	if (!entry) throw new Error(`no terrain ${body?.terrain}`);
	const files = photographedTiles(body);
	if (!entry.doc.data.map) throw new Error(`${entry.rel} names no map`);
	const r = syncFolder(path.join(MAP_FOLDER, `${entry.doc.data.map}.tiles`), files, '.webp');
	const { levels, width, height } = body;
	setField(entry, 'mapTiles', { size: MAP_TILE, levels, width, height });
	return { id: entry.doc.data.id, ...r };
}

// ---------------------------------------------------------------------------------------------------------------- all

/** Every export: heights of every descriptor, ground of every terrain that has it. */
export function exportAll({ check = false, ids = [] } = {}) {
	const pick = (e) => !ids.length || ids.includes(e.doc.data.id);
	const results = heightDescriptors().filter(pick).map((e) => exportHeightChunks(e, { check }));
	for (const e of terrainDocs().filter(pick)) {
		if (e.doc.data.ground) results.push(exportGroundChunks(e, { check }));
	}
	return results;
}

/** The exports fed by an asset file just written (absolute path): .r32 heights, .png ground maps. */
export function exportForAssetFile(absFile) {
	const ext = path.extname(absFile).toLowerCase();
	const base = path.basename(absFile, path.extname(absFile));
	if (ext === '.r32') {
		return heightDescriptors().filter((e) => e.doc.data.heights === base).map((e) => exportHeightChunks(e));
	}
	if (ext === '.png') {
		const results = [];
		for (const e of terrainDocs()) {
			if (e.doc.data.ground === base) results.push(exportGroundChunks(e));
		}
		return results;
	}
	return [];
}
