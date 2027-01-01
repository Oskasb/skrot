import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_CAPACITY, ParticlePool, particlesPerSecond } from '../../client/js/3d/three/fx/ParticlePool.js';

/** Runs a pool with the particles themselves, as the GPU holds them; every live one must still be there. */
function simulate(pool, seconds, fps, emit, state = { now: 0, slots: new Array(pool.capacity).fill(null), resizes: [] }) {
    const alive = state.alive ??= [];
    for (let i = 0; i < seconds * fps; i++) {
        state.now += 1 / fps;
        const { count, life, steady = 0 } = emit(state.now);
        pool.expire(state.now);
        const capacity = pool.capacityFor(state.now, count, steady);
        if (capacity !== pool.capacity) {
            const slots = new Array(capacity).fill(null);
            for (const r of pool.resize(capacity)) for (let k = 0; k < r.count; k++) slots[r.to + k] = state.slots[r.from + k];
            state.slots = slots;
            state.resizes.push(capacity);
        }
        const start = pool.add(state.now, count, state.now + life);
        for (let k = 0; k < count; k++) {
            const particle = { end: state.now + life * Math.random() };
            state.slots[(start + k) % pool.capacity] = particle;
            alive.push(particle);
        }
        for (let k = alive.length - 1; k >= 0; k--) if (alive[k].end <= state.now) alive.splice(k, 1);
        if (pool.capacity < pool.size.ceiling) {
            const held = new Set(state.slots);
            assert.ok(alive.every((p) => held.has(p)), `a live particle was lost at ${state.now.toFixed(2)} s`);
        }
    }
    return state;
}

test('a running emitter sizes its pool once, and the pool shrinks when it stops', () => {
    const pool = new ParticlePool();
    const state = simulate(pool, 6, 60, () => ({ count: 10, life: 2, steady: 1200 }));
    assert.deepEqual(state.resizes, [1536]);
    simulate(pool, 25, 60, () => ({ count: 0, life: 2 }), state);
    assert.equal(pool.capacity, MIN_CAPACITY);
    assert.equal(pool.live, 0);
});

test('no live particle is lost while the demand goes up and down', () => {
    const pool = new ParticlePool();
    const state = simulate(pool, 60, 30, (now) => ({ count: Math.floor(Math.random() * (now % 30 < 10 ? 40 : 3)), life: 0.5 + Math.random() * 2 }));
    assert.ok(state.resizes.length >= 3, 'it was resized');
    assert.ok(state.resizes.length < 15, 'but not all the time');
});

test('at the ceiling the newest particles replace the oldest', () => {
    const pool = new ParticlePool(100);
    simulate(pool, 5, 60, () => ({ count: 7, life: 10, steady: 4200 }));
    assert.equal(pool.capacity, 100);
    assert.equal(pool.live, 100);
});

test('the density of an emission does not follow the frame rate', () => {
    const flame = { rate: 900, maxPerFrame: 24, spacingPath: 0, spacingTravel: 0 };
    assert.equal(particlesPerSecond(flame, 1.2, 200, 80), 1080);
    assert.equal(particlesPerSecond(flame, 3, 200, 80), 24 * 60);
    const smoke = { rate: 0.5, maxPerFrame: 1, spacingPath: 1, spacingTravel: 6 };
    assert.equal(particlesPerSecond(smoke, 1, 150, 90), 60);
    const trail = { rate: 60, maxPerFrame: 24, spacingPath: 1, spacingTravel: 0 };
    assert.equal(particlesPerSecond(trail, 1, 290, 0), 300);
});
