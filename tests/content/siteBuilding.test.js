// A building has its structures only while they are needed: near, close to something that moves, or broken.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { Vector3 } from '../../libs/three/math/Vector3.js';
import { Object3D } from '../../libs/three/core/Object3D.js';

const lib = (path) => new URL(`../../${path}`, import.meta.url).href;
const physics = new Map(); // 'x_y' -> callbacks
const drawn = { version: null };
const fate = { isLost: false, collapses: 0 };
const cell = ({ x, y }) => `${x}_${y}`;
const size = new Vector3();

class ProxyShapes {
	show(shapes) { drawn.version = shapes; }
	hide() { drawn.version = null; }
}

function createStructure(id) {
	const struct = { id, isRemoved: false, info: { shapes: [], disturbed: new Set() }, removeStructure() { struct.isRemoved = true; } };
	struct.call = { setLod() {}, cover() { struct.isCovered = true; }, updateLod() { struct.isCovered = false; } };
	return struct;
}

globalThis.siteBuildingTest = {
	isLost: () => fate.isLost, collapse() { fate.collapses++; },
	poolFetch: () => null, poolReturn() {}, createStructure, ProxyShapes, MATH: {
		obj3dFromConfig(obj, { pos, scale }) { obj.position.fromArray(pos); obj.scale.fromArray(scale); obj.quaternion.identity(); },
	},
	jsonAsset: (name, callback) => callback(building),
	terrainAt: () => 0, whenDetailed: (points, radius, callback) => callback(),
	registerGroundLodCallback: (index, callback) => callback(8), unregisterGroundLodCallback() {},
	gridIndexForPos(pos, store, side) { store.set(Math.floor(pos.x / side), Math.floor(pos.z / side)); },
	getBaseGridSize: () => 350, minLodLevelByBoxSize: () => 1, addLodProp() {}, removeLodProp() {},
	physIndexForPos(pos, store) { store.set(Math.floor(pos.x / 50), Math.floor(pos.z / 50)); },
	registerPhysicsGridCallback: (index, callback) => physics.set(cell(index), callback),
	unregisterPhysicsGridCallback: (index) => physics.delete(cell(index)),
	inheritAsParent(child, parent) { child.position.add(parent.position); },
};
const stubs = {
	'PoolUtils.js': ['poolFetch', 'poolReturn'], 'AssetUtils.js': ['jsonAsset'], 'BuildingStructure.js': ['createStructure'], 'MATH.js': ['MATH'],
	'ModelUtils.js': ['inheritAsParent'], 'TerrainData.js': ['terrainAt'], 'TerrainStreaming.js': ['whenDetailed'],
	'GroundBoundLodBox.js': ['registerGroundLodCallback', 'unregisterGroundLodCallback'], 'GridUtils.js': ['gridIndexForPos'],
	'GroundBoundLodGrid.js': ['getBaseGridSize', 'minLodLevelByBoxSize'], 'ProxyShapes.js': ['ProxyShapes'],
	'BuildingCollapse.js': ['collapse', 'isLost'], 'PropLodView.js': ['addLodProp', 'removeLodProp'], 'PhysicsLodGrid.js': ['physIndexForPos', 'registerPhysicsGridCallback', 'unregisterPhysicsGridCallback'],
};
const hooks = registerHooks({
	resolve(specifier, context, next) {
		const names = context.parentURL?.endsWith('/SiteBuilding.js') && stubs[specifier.split('/').pop()];
		if (names) return { url: `data:text/javascript,${names.map((n) => `export const ${n} = globalThis.siteBuildingTest.${n};`).join('')}`, shortCircuit: true };
		return next(specifier === 'three' ? lib('libs/three/Three.WebGPU.js') : specifier, context);
	},
});
const { SiteBuilding } = await import('../../client/js/game/world/sites/SiteBuilding.js');
hooks.deregister();

const far = { screen_size: 0.1, shapes: [{ pos: [0, 20, 0], rot: [0, 0, 0], scale: [60, 40, 40] }] };
const entry = (id) => ({ id, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
const building = { id: 'b', structures: [entry('base'), entry('walls'), entry('roof')], lods: [far] };

/** A standing building, and frame(size on screen, seconds later, structures there is time for). */
function stand() {
	const state = { isDisturbed: false, setDocument() {} };
	const b = new SiteBuilding(), at = new Object3D();
	at.position.set(1000, 0, 1000);
	b.info.state = state;
	b.call.applyTrx(at, 1);
	b.call.load('b', 1);
	let time = 0;
	const frame = (onScreen, seconds = 0.01, budget = 99) => {
		time += seconds;
		b.call.updateLod({ time, sizeOf: () => onScreen, hasTime: () => budget-- > 0 });
	};
	const loaded = () => b.info.structures.forEach((s) => { s.info.shapes = [{}]; });
	return { b, state, frame, loaded, count: () => b.info.structures.length };
}

test('far away it is its simple version, without structures, and has its box', () => {
	const { b, frame, count } = stand();
	frame(0.05);
	assert.equal(count(), 0);
	assert.equal(drawn.version, far.shapes);
	assert.deepEqual(b.info.box.getSize(size).toArray(), [60, 40, 40]);
});

test('near, it makes them as time allows and is drawn as the simple version until they have loaded', () => {
	const { frame, loaded, count } = stand();
	frame(0.2, 0.01, 2);
	assert.equal(count(), 2);
	frame(0.2, 0.01, 2);
	assert.equal(count(), 3);
	assert.equal(drawn.version, far.shapes, 'not loaded yet');
	loaded();
	frame(0.2);
	assert.equal(drawn.version, null);
	frame(0.05, 5);
	assert.equal(count(), 3, 'kept for a while');
	assert.equal(drawn.version, far.shapes);
	frame(0.05, 20);
	assert.equal(count(), 0);
});

test('something that moves in its squares brings them at once, however far the camera is', () => {
	const { b, frame, count } = stand();
	assert.ok(physics.size >= 2);
	physics.values().next().value(5);
	assert.equal(count(), 3);
	frame(0.01);
	physics.values().next().value(0);
	frame(0.01, 20);
	assert.equal(count(), 0);
	b.call.closeBuilding();
	assert.equal(physics.size, 0);
});

test('a broken building keeps them', () => {
	const { state, frame, count } = stand();
	state.isDisturbed = true;
	frame(0.01);
	frame(0.01, 60);
	assert.equal(count(), 3);
});

test('where a shape gives way, every shape of the building is asked whether it rested on it', () => {
	const { b, frame, loaded } = stand();
	frame(0.2);
	loaded();
	const asked = [], box = {};
	b.info.structures.forEach((s) => { s.info.shapes = [{ call: { loseSupport: (gone) => asked.push(gone) } }]; });
	b.call.loseSupport(box);
	assert.deepEqual(asked, [box, box, box]);
});

test('it collapses once, when it has lost too much and all of it is there', () => {
	const { b, state, frame, loaded } = stand();
	state.isDisturbed = true;
	frame(0.01);
	b.call.noteBroken();
	frame(0.01);
	loaded();
	frame(0.01);
	assert.equal(fate.collapses, 0, 'it has not lost enough');
	fate.isLost = true;
	frame(0.01);
	assert.equal(fate.collapses, 0, 'nothing broke since');
	b.call.noteBroken();
	frame(0.01);
	b.call.noteBroken();
	frame(0.01);
	assert.equal(fate.collapses, 1);
	assert.ok(state.isCollapsed);
});
