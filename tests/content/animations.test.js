// The built glb of every animation set holds the clips its documents list (tools/import/build-animations.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data');

function files(dir) {
	return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
}

function glbJson(file) {
	const b = fs.readFileSync(file);
	return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
}

test('animation sets match their built glb', () => {
	const docs = new Map(files(path.join(DATA, 'json/assets/characters')).map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).map((d) => [d.data.id, d]));
	const glbs = new Map(files(path.join(DATA, 'assets/models/characters')).filter((f) => f.endsWith('.glb')).map((f) => [path.basename(f, '.glb'), f]));
	const sets = [...docs.values()].filter((d) => d._meta.$schema === 'urn:skrot:characters:AnimationSet');
	assert.ok(sets.length > 0);
	for (const { data: set } of sets) {
		assert.ok(glbs.has(set.file), `${set.id}: ${set.file}.glb is missing, run node tools/import/build-animations.mjs ${set.id}`);
		const clips = set.clips.map((id) => docs.get(id).data);
		const built = glbJson(glbs.get(set.file)).animations.map((a) => a.name);
		assert.deepEqual(built, clips.map((c) => c.entry_id), `${set.id}: run node tools/import/build-animations.mjs ${set.id}`);
		for (const clip of clips) {
			for (const source of [clip.source, clip.legs]) assert.ok(!source || glbs.has(source), `${clip.id}: no ${source}.glb`);
		}
	}
});
