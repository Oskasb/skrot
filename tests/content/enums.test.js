// The enum master doc (data/json/enums/enums_master.json) against the code that uses its groups:
// ENUMS.js, and the code that still copies a set by hand (the `mirrors` of a group).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMasterGroups } from '../../tools/content/enums.js';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { SURFACE_TYPES } from '../../tools/terrain/surfaces.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const groups = readMasterGroups();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const matches = (text, re) => [...text.matchAll(re)].map((m) => m[1]);
const sorted = (list) => [...list].sort();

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
	WeaponClass: () => matches(read('client/js/application/utils/PoolUtils.js'), /registerPool\((Weapon\w+)\)/g),
	RoadSurfaceType: () => Object.keys(SURFACE_TYPES),
	ParticleGeometryType: () => matches(read('client/js/3d/three/fx/NodeParticleGeometry.js'), /geometries\['(\w+)'\]\s*=/g),
};

test('hand-made copies of enum sets equal the master doc', () => {
	for (const [name, group] of Object.entries(groups)) {
		if (!group.mirrors) continue;
		assert.ok(MIRRORS[name], `no mirror check for ${name} in tests/content/enums.test.js`);
		assert.deepEqual(sorted(MIRRORS[name]()), sorted(group.values), `${group.mirrors.join(', ')} differs from master group ${name}`);
	}
});
