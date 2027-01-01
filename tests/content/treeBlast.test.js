import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {JOINT, trunkShape} from '../../client/js/game/world/woods/TrunkShape.js';
import {blastAt, blastOnTrunk} from '../../client/js/game/world/woods/TrunkBlast.js';

const assets = fileURLToPath(new URL('../../data/json/assets/', import.meta.url));
const read = (path) => JSON.parse(readFileSync(assets + path, 'utf8')).data;
const UP = {x: 0, y: 1, z: 0};

test('a blast is strongest at the burst and ends at its radius', () => {
    const blast = {radius: 20, impulse: 400};
    assert.equal(blastAt(blast, 0), 400);
    assert.equal(blastAt(blast, 10), 100);
    assert.equal(blastAt(blast, 20), 0);
    assert.equal(blastAt(blast, 50), 0);
});

test('a blast pushes a trunk away from it, and below its middle when it goes off at its foot', () => {
    const push = {}, at = {};
    const total = blastOnTrunk({radius: 20, impulse: 400}, {x: -5, y: 0, z: 0}, {radius: 1, length: 12}, {x: 0, y: 6, z: 0}, UP, push, at);
    assert.ok(total > 0 && push.x > 0 && Math.abs(push.z) < 1e-9);
    assert.ok(at.y < 0);
    assert.equal(blastOnTrunk({radius: 3, impulse: 400}, {x: -5, y: 0, z: 0}, {radius: 1, length: 12}, {x: 0, y: 6, z: 0}, UP, push, at), 0);
    assert.deepEqual(push, {x: 0, y: 0, z: 0});
});

test('whatever explodes has a blast, and it fells a trunk beside it but none at its radius', () => {
    const {trunks, wood} = read('models/batches/batch_trees_leafy.json');
    const shape = trunkShape(trunks['leafy_trunk_1'], 30, JOINT);
    const strength = Math.PI * shape.radius ** 2 * wood.strength;
    const felled = (blast, gap) => blastOnTrunk(blast, {x: shape.radius + gap, y: 0, z: 0}, shape,
        {x: 0, y: shape.center[1], z: 0}, UP, {}, {}) >= strength;
    for (const name of readdirSync(assets + 'game/weapons')) {
        for (const {options} of read('game/weapons/' + name).attachments) {
            const blast = options.blast || (options.bullet && options.bullet.blast);
            const explodes = [...options.hit_fx || [], ...(options.bullet && options.bullet.blast_fx) || []].length > 0;
            if (explodes) assert.ok(blast, name);
            if (!blast) continue;
            assert.ok(felled(blast, 0.5), `${name}: beside it`);
            assert.ok(!felled(blast, blast.radius), `${name}: at its radius`);
        }
    }
});
