// The enum master doc (data/json/enums/enums_master.json) against the code that uses its groups:
// ENUMS.js, and the code that still copies a set by hand (the `mirrors` of a group).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMasterGroups, checkEnumOutputs, buildEnumOutputs } from '../../tools/content/enums.js';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { SURFACE_TYPES } from '../../tools/terrain/surfaces.js';
import { SITE_CATEGORIES, TERRAIN_AREA_TYPES } from '../../client/js/application/utils/AreaTypes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const groups = readMasterGroups();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const matches = (text, re) => [...text.matchAll(re)].map((m) => m[1]);
const sorted = (list) => [...list].sort();

test('generated enum schemas and ENUMS.generated.js match the master doc (run npm run gen:enums)', () => {
	assert.deepEqual(checkEnumOutputs(groups), []);
});

test('the staleness check notices a changed master doc', () => {
	const changed = structuredClone(groups);
	changed.InstanceStatus.values.push('STATUS_NEW');
	changed.Extra = { description: 'x', source: 'master', values: ['A'] };
	delete changed.PointStatus;
	const problems = checkEnumOutputs(changed).map((p) => `${p.problem} ${p.file}`).sort();
	assert.deepEqual(problems, [
		'extra data/schemas/enums/PointStatus.schema.json',
		'missing data/schemas/enums/Extra.schema.json',
		'stale client/js/application/ENUMS.generated.js',
		'stale data/schemas/enums/InstanceStatus.schema.json',
	]);
	assert.ok(buildEnumOutputs(changed).get(path.join(ROOT, 'client/js/application/ENUMS.generated.js')).includes("STATUS_NEW: 'STATUS_NEW'"));
});

test('master groups are in ENUMS with the same names, in order', () => {
	for (const [name, group] of Object.entries(groups)) {
		assert.ok(ENUMS[name], `ENUMS.${name} is missing`);
		assert.deepEqual(Object.keys(ENUMS[name]), group.values, `ENUMS.${name} keys differ from the master doc`);
		if (group.source === 'master') {
			for (const v of group.values) assert.equal(ENUMS[name][v], v, `ENUMS.${name}.${v}`);
		}
	}
});

// How to read each hand-made copy of a set. Every group with `mirrors` needs an entry here.
const MIRRORS = {
	JointCall: () => matches(read('client/js/application/utils/ControlUtils.js'), /jointCalls\["(\w+)"\]\s*=/g),
	LightTextureValue: () => {
		const decl = read('client/js/3d/three/textures/LightTexture.js').match(/LIGHT_TEXTURE_VALUES\s*=\s*\[([^\]]*)\]/);
		return matches(decl[1], /'(\w+)'/g);
	},
	LightTextureInstrument: () => {
		const src = read('client/js/3d/three/textures/LightTexture.js');
		return matches(src.slice(src.indexOf('switch (inst.type)')), /case '(\w+)':/g);
	},
	WeaponClass: () => matches(read('client/js/startup/GamePools.js'), /^ {8}(Weapon\w+),\r?$/gm),
	RoadSurfaceType: () => Object.keys(SURFACE_TYPES),
	SiteCategory: () => Object.keys(SITE_CATEGORIES),
	TerrainAreaType: () => Object.keys(TERRAIN_AREA_TYPES),
	ParticleGeometryType: () => matches(read('client/js/3d/three/fx/NodeParticleGeometry.js'), /geometries\['(\w+)'\]\s*=/g),
};

test('hand-made copies of enum sets equal the master doc', () => {
	for (const [name, group] of Object.entries(groups)) {
		if (!group.mirrors) continue;
		assert.ok(MIRRORS[name], `no mirror check for ${name} in tests/content/enums.test.js`);
		assert.deepEqual(sorted(MIRRORS[name]()), sorted(group.values), `${group.mirrors.join(', ')} differs from master group ${name}`);
	}
});
