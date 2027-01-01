// The batched mesh draws each geometry once, and its instances reach the GPU when its buffers are replaced.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const core = new URL('../../libs/three/Three.Core.js', import.meta.url).href;
const hooks = registerHooks({ resolve: (s, c, next) => (s === 'three' ? { url: core, shortCircuit: true } : next(s, c)) });
const { GroupedBatchedMesh } = await import('../../client/js/3d/three/assets/GroupedBatchedMesh.js');
hooks.deregister();
const { BoxGeometry, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry } = await import(core);

const camera = new PerspectiveCamera();

function mixedMesh() {
	const mesh = new GroupedBatchedMesh(16, 100, 200, new MeshBasicMaterial());
	const ids = [new BoxGeometry(), new PlaneGeometry()].map((g) => mesh.addGeometry(g));
	for (let i = 0; i < 8; i++) mesh.addInstance(ids[i % 2]);
	return mesh;
}

const update = (mesh) => mesh._updateDrawParameters(camera, mesh.geometry, mesh.material, 'merged');

test('mixed instances are one draw call per geometry', () => {
	const mesh = mixedMesh();
	mesh.deleteInstance(2);
	update(mesh);
	assert.equal(mesh._mergedDrawCount, 2);
	assert.deepEqual([...mesh._mergedDrawInstanceCounts.slice(0, 2)], [3, 4]);
	assert.deepEqual([...mesh._mergedDrawCounts.slice(0, 2)], [36, 6]);
	assert.deepEqual([...mesh._indirectTexture.image.data.slice(0, 7)], [0, 4, 6, 1, 3, 5, 7]);
});

test('new buffers are uploaded without an instance changing', () => {
	const mesh = mixedMesh();
	update(mesh);
	mesh.setInstanceCount(8);
	assert.ok(mesh._matricesTexture.version > 0, 'matrices');
	update(mesh);
	assert.ok(mesh._indirectTexture.version > 0, 'draw order');
	assert.deepEqual([...mesh._indirectTexture.image.data.slice(0, 8)], [0, 2, 4, 6, 1, 3, 5, 7]);
});
