#!/usr/bin/env node
// Terrain chunk generator CLI (see tools/content/terrainChunks.js).
//
//   npm run gen:terrain-chunks                 cut every world:TerrainHeights grid into its chunk files
//   npm run gen:terrain-chunks -- <id>...      only these height descriptors
//   npm run gen:terrain-chunks -- --check      only report stale chunks; exit 1 if any

import { heightDescriptors, exportHeightChunks } from '../terrainChunks.js';

const args = process.argv.slice(2);
const check = args.includes('--check');
const ids = args.filter((a) => !a.startsWith('--'));
const list = heightDescriptors().filter((e) => !ids.length || ids.includes(e.doc.data.id));
if (ids.length && list.length !== ids.length) {
	console.error('unknown height descriptor(s):', ids.filter((id) => !list.some((e) => e.doc.data.id === id)).join(', '));
	process.exit(1);
}
let stale = 0;
for (const entry of list) {
	const r = exportHeightChunks(entry, { check });
	const changes = r.written + r.removed + (r.descriptor ? 1 : 0);
	stale += changes;
	const verb = check ? 'stale' : 'written';
	console.log(`${r.id}: ${r.written} chunk(s) ${verb}, ${r.unchanged} unchanged, ${r.removed} ${check ? 'extra' : 'removed'}${r.descriptor ? `, descriptor ${check ? 'out of date' : 'updated'}` : ''}`);
}
if (check) {
	console.log(stale ? 'terrain chunks out of date: run npm run gen:terrain-chunks' : 'terrain chunks are up to date');
	process.exit(stale ? 1 : 0);
}
