// Gives the buildings of the city a first simpler version for the distance a street away: all their structures as those'
// own first versions (a few boxes for a floor), in one. The building then needs its structures, with hundreds of shapes,
// only when it fills a good part of the view. Its structures keep their detail until they are about as large on screen.
//
//   node tools/content/props/nearLods.mjs [--dry]     again after a structure or its simpler version has changed

import { writeContent } from '../contentWrite.js';
import { buildingShapes, data, doc, files } from './propDocs.mjs';
import { cityBuildings } from './cityBuildings.mjs';

const BUILDING_SIZE = 0.7;  // of the view's height
const STRUCTURE_SIZE = 0.7;
const FEW_SHAPES = 60;      // a building with fewer has no use for it
const FINEST_GENERATED = 0.1; // the next version's size: one above it is from here

const round = (v, digits) => +v.toFixed(digits) || 0;
const dry = process.argv.includes('--dry');
const changed = new Set();

for (const id of cityBuildings()) {
	const { full, shapes } = buildingShapes(id);
	const building = data(id);
	if (full < FEW_SHAPES || !building.lods) continue;
	const near = shapes.map(({ batched, pos, rot, scale }) => ({
		batched, pos: pos.map((v) => round(v, 3)), rot: rot.map((v) => round(v, 5)), scale: scale.map((v) => round(v, 3)),
	}));
	building.lods = [{ screen_size: BUILDING_SIZE, shapes: near }, ...building.lods.filter((lod) => lod.screen_size <= FINEST_GENERATED)];
	changed.add(id);
	for (const entry of building.structures) {
		const structure = data(data(entry).entry_id);
		if (!structure.lods) continue;
		structure.lods[0].screen_size = STRUCTURE_SIZE;
		changed.add(structure.id);
	}
	console.log(`${id}: ${full} shapes -> ${near.length}`);
}
const writes = [...changed].map((id) => ({ path: files.get(id), doc: doc(id) }));
if (!dry) console.log(writeContent({ writes }).written.length, 'documents written');
