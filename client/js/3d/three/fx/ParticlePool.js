import { BufferCapacity } from '../BufferCapacity.js';

// The size of a particle pool (ParticleNodes), and how many particles an emitter adds. No GPU work here.
//
// A pool is a ring: new particles go in at the cursor, and the live ones are the slots behind it. Its capacity follows
// what is alive (BufferCapacity). Running emitters tell what they will have alive in the end (particles per second *
// lifetime), so an engine that starts grows its pool once, not step by step. At the ceiling the newest particles replace
// the oldest.

const MIN_CAPACITY = 64;
const DEFAULT_CEILING = 16384;  // of a pool without a max_instance_count: 1 MB of buffers
const BATCH_LIFE_SHARE = 0.05;  // particles whose ends are this close (share of the lifetime) are counted as one batch

const REFERENCE_FPS = 60;       // the frame rate the per-frame values of an emission are meant for
const MAX_PER_UPDATE = 512;     // particles of one emitter in one frame, after a stall

class ParticlePool {
    constructor(ceiling) {
        this.size = new BufferCapacity(MIN_CAPACITY, Math.max(1, ceiling || DEFAULT_CEILING));
        this.cursor = 0;    // slot of the next particle
        this.live = 0;      // slots behind the cursor that may hold a live particle
        this.batches = [];  // { count, end, open: latest end it still takes }, oldest first
    }

    get capacity() {
        return this.size.capacity;
    }

    /** Lets go of the particles that have ended. */
    expire(now) {
        let ended = 0;
        while (ended < this.batches.length && this.batches[ended].end <= now) {
            this.live -= this.batches[ended].count;
            ended++;
        }
        if (ended > 0) this.batches.splice(0, ended);
    }

    /** The capacity to have before `count` particles are added; steady: what the running emitters keep alive. */
    capacityFor(now, count, steady) {
        return this.size.fit(this.live + count, now, steady);
    }

    /**
     * Changes the capacity. Returns the slot ranges to copy ({ from, to, count }): the live particles, oldest first,
     * go to the start of the new ring.
     */
    resize(capacity) {
        const keep = Math.min(this.live, capacity);
        const from = (this.cursor - keep + this.capacity) % this.capacity;
        const first = Math.min(keep, this.capacity - from);
        const ranges = [];
        if (first > 0) ranges.push({ from, to: 0, count: first });
        if (keep > first) ranges.push({ from: 0, to: first, count: keep - first });
        this.size.set(capacity);
        this.cursor = keep % capacity;
        this.trim();
        return ranges;
    }

    /** Takes `count` slots for particles that live until `end` at most. Returns the first. */
    add(now, count, end) {
        const start = this.cursor;
        if (count <= 0) return start;
        this.cursor = (this.cursor + count) % this.capacity;
        this.live += count;
        const last = this.batches[this.batches.length - 1];
        if (last && end <= last.open) {
            last.count += count;
            last.end = Math.max(last.end, end);
        } else {
            this.batches.push({ count, end, open: end + (end - now) * BATCH_LIFE_SHARE });
        }
        this.trim();
        return start;
    }

    /** The oldest particles have been replaced where more are counted than there are slots. */
    trim() {
        while (this.live > this.capacity) {
            const oldest = this.batches[0];
            const lost = Math.min(oldest.count, this.live - this.capacity);
            oldest.count -= lost;
            this.live -= lost;
            if (oldest.count === 0) this.batches.shift();
        }
    }
}

/**
 * Particles per second of a running emitter. The spacings and the max per frame are counted in frames at 60 fps, so that
 * an effect has the same density at any frame rate.
 * @param emission { rate, maxPerFrame, spacingPath, spacingTravel }
 * @param rateFactor of this emitter on the rate
 * @param pathSpeed of the emitter (m/s)
 * @param travelSpeed of the particles (m/s)
 */
function particlesPerSecond(emission, rateFactor, pathSpeed, travelSpeed) {
    let perFrame = emission.rate * rateFactor / REFERENCE_FPS;
    if (emission.spacingPath > 0) perFrame = Math.max(perFrame, Math.ceil(pathSpeed / REFERENCE_FPS / emission.spacingPath));
    if (emission.spacingTravel > 0) perFrame = Math.max(perFrame, Math.ceil(travelSpeed / REFERENCE_FPS / emission.spacingTravel));
    return Math.min(perFrame, emission.maxPerFrame) * REFERENCE_FPS;
}

export { ParticlePool, particlesPerSecond, DEFAULT_CEILING, MAX_PER_UPDATE, MIN_CAPACITY };
