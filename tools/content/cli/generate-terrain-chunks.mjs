#!/usr/bin/env node
// Terrain streaming file generator CLI (see tools/content/terrainChunks.js): height chunks, ground chunks, map tiles.
//
//   npm run gen:terrain-chunks                 cut every height grid, ground map and map image into its streaming files
//   npm run gen:terrain-chunks -- <id>...      only these height descriptors / terrains
//   npm run gen:terrain-chunks -- --check      only report stale files; exit 1 if any

import { exportAll } from '../terrainChunks.js';

const args = process.argv.slice(2);
const check = args.includes('--check');
const ids = args.filter((a) => !a.startsWith('--'));
let stale = 0;
for (const r of exportAll({ check, ids })) {
	stale += r.written + r.removed + (r.descriptor ? 1 : 0);
	const verb = check ? 'stale' : 'written';
	console.log(`${r.id} ${r.kind}: ${r.written} file(s) ${verb}, ${r.unchanged} unchanged, ${r.removed} ${check ? 'extra' : 'removed'}${r.descriptor ? `, doc field ${check ? 'out of date' : 'updated'}` : ''}`);
}
if (check) {
	console.log(stale ? 'terrain streaming files out of date: run npm run gen:terrain-chunks' : 'terrain streaming files are up to date');
	process.exit(stale ? 1 : 0);
}
