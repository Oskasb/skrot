// Every tree that is drawn as a plane far away has its pictures: made in the props tool (Make pictures).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data');
const FOREST = path.join(DATA, 'json/assets/world/forest');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).data;
const readAll = (dir) => fs.readdirSync(dir).map((file) => read(path.join(dir, file)));

test('tree planes have a picture of every tree with each of its trunks and branches', () => {
	const planes = new Map(readAll(path.join(FOREST, 'planes')).map((d) => [d.id, d]));
	for (const tree of readAll(path.join(FOREST, 'trees'))) {
		for (const lod of tree.lods || []) {
			const doc = planes.get(lod.planes);
			assert.ok(doc, `${tree.id}: ${lod.planes}`);
			assert.equal(doc.batch, tree.batch, tree.id);
			for (const trunk of tree.trunks) for (const branch of tree.branches) {
				assert.ok(doc.trees.some((t) => t.tree === tree.id && t.trunk === trunk && t.branch === branch), `${tree.id}: ${trunk} + ${branch}`);
			}
		}
	}
});

test('the textures of tree planes have a square cell for each picture', () => {
	for (const doc of readAll(path.join(FOREST, 'planes'))) {
		for (const id of [doc.color_texture, doc.shape_texture]) {
			const png = fs.readFileSync(path.join(DATA, 'assets/images/textures', `${read(path.join(DATA, 'json/assets/textures', `${id}.json`)).file}.png`));
			const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
			assert.equal(width / doc.directions, height / (doc.trees.length * doc.heights.length), id);
		}
	}
});
