import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bodyPoolKey} from '../../client/js/application/physics/BodyPool.js';

const folder = fileURLToPath(new URL('../../data/json/assets/physical/', import.meta.url));

function physicalShapes() {
    return readdirSync(folder).filter((name) => name.endsWith('.json')).flatMap((name) => {
        const {id, shapes = []} = JSON.parse(readFileSync(folder + name, 'utf8')).data;
        return shapes.map((shape) => ({id, shape}));
    });
}

const keyOf = (shape) => bodyPoolKey(shape.asset || shape.shape, shape.scale.join('_'), shape.mass, shape.convex, shape.children);

test('physical documents share a body pool only with the same mass and hulls', () => {
    const pools = new Map();
    const shapes = physicalShapes();
    assert.ok(shapes.some(({id}) => id === 'physical_f14') && shapes.some(({id}) => id === 'physical_j29'));
    for (const {id, shape} of shapes) {
        const other = pools.get(keyOf(shape));
        if (other) assert.deepEqual([shape.mass, shape.children], [other.shape.mass, other.shape.children], id + ' and ' + other.id);
        pools.set(keyOf(shape), {id, shape});
    }
    assert.notEqual(...['physical_f14', 'physical_j29'].map((id) => keyOf(shapes.find((s) => s.id === id).shape)));
});

test('the same shape gets the same pool, so its bodies are reused', () => {
    for (const {shape} of physicalShapes()) assert.equal(keyOf(structuredClone(shape)), keyOf(shape));
});
