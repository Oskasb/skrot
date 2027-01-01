// Gives the buildings and structures that have no simpler versions yet generated ones (tools/props/lodGenerate.js), to
// be refined in the props tool.
//
//   node tools/content/props/buildingLods.mjs [--force] [--dry] [id ...]     --force: replace those they have

import { generateLod, SCREEN_SIZE } from '../../props/lodGenerate.js';
import { writeContent } from '../contentWrite.js';
import { buildingShapes, data, doc, files, idsOf, shapesOf } from './propDocs.mjs';

const args = process.argv.slice(2);
const force = args.includes('--force'), dry = args.includes('--dry');
const only = args.filter((a) => !a.startsWith('--'));

const writes = [];
function give(id, kind, full, shapes) {
	const d = data(id);
	if (only.length && !only.includes(id)) return;
	if (d.lods && !force) return;
	const lod = generateLod(shapes, kind);
	const simpler = kind === 'structure' || lod.length <= shapes.length * 0.7;
	console.log(`${id}: ${full} shapes -> ${lod.length}${simpler ? '' : ' (its structures\' own versions do)'}  ${lod.map((s) => `${s.batched.replace('batched_', '')} ${s.scale.map((v) => +v.toFixed(1)).join('x')}`).slice(0, 5).join(', ')}`);
	if (simpler) d.lods = [{ screen_size: SCREEN_SIZE[kind], shapes: lod }];
	else if (d.lods) delete d.lods;
	else return;
	writes.push({ path: files.get(id), doc: doc(id) });
}

for (const id of idsOf('structure')) give(id, 'structure', data(id).shapes.length, shapesOf(data(id)));
for (const id of idsOf('building')) {
	const { full, shapes } = buildingShapes(id);
	give(id, 'building', full, shapes);
}
if (writes.length && !dry) console.log(writeContent({ writes }).written.length, 'documents written');
