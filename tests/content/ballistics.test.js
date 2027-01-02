// Shells bring the physics of the ground and the buildings below them only when they could hit them soon.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { Vector3 } from '../../libs/three/math/Vector3.js';

globalThis.groundTest = ({ x }) => x > 500 ? 1500 : 0; // a cliff
const stubs = { 'PhysicsUtils.js': 'export const rayTest = () => null;', 'TerrainData.js': 'export const terrainAt = (pos) => globalThis.groundTest(pos);' };
const hooks = registerHooks({
	resolve(specifier, context, next) {
		const code = context.parentURL?.endsWith('/Ballistics.js') && stubs[specifier.split('/').pop()];
		if (code) return { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true };
		return next(specifier === 'three' ? new URL('../../libs/three/Three.WebGPU.js', import.meta.url).href : specifier, context);
	},
});
const { isNearGround } = await import('../../client/js/game/pieces/weapons/Ballistics.js');
hooks.deregister();

test('a shell is near the ground below the height of a tall tower, when it dives to it, and before a cliff', () => {
	const level = new Vector3(0, 0, 1000), at = new Vector3(0, 1400, 0);
	assert.equal(isNearGround(at, level), false);
	assert.equal(isNearGround(at.setY(250), level), true);
	assert.equal(isNearGround(at.setY(500), new Vector3(0, -1000, 0)), true);
	assert.equal(isNearGround(at.set(300, 1400, 0), new Vector3(1000, 0, 0)), true);
	assert.deepEqual(at.toArray(), [300, 1400, 0], 'left as it was');
});
