// How large a buffer on the GPU is kept: particles (ParticlePool), batched meshes (AssetBatchGeometry) and instanced
// meshes (GeometryInstance). It follows the items in use, with a margin, in both directions:
//   - it grows at once when they do not fit, by at least the margin, so a rising count costs few resizes
//   - it shrinks when it has been at least twice too large for SHRINK_SECONDS
// The owner replaces its buffers when fit() returns another capacity, and then tells so with set().

const MARGIN = 1.5;         // over the items in use
const STEADY_MARGIN = 1.25; // over the items that are known to come
const SHRINK_SECONDS = 10;

class BufferCapacity {
    /** @param min the smallest capacity, also the step of its sizes; ceiling: the largest */
    constructor(min, ceiling = Infinity) {
        this.min = min;
        this.ceiling = ceiling;
        this.capacity = Math.min(min, ceiling);
        this.peak = 0;          // most items needed since the last look at shrinking
        this.nextShrink = null;
    }

    sizeFor(count, steady) {
        const wanted = Math.max(count * MARGIN, steady * STEADY_MARGIN, this.min);
        return Math.min(Math.ceil(wanted / this.min) * this.min, this.ceiling);
    }

    /** The capacity to have for `needed` items at a time (s); steady: how many are known to come. */
    fit(needed, now, steady = 0) {
        this.peak = Math.max(this.peak, needed);
        if (needed > this.capacity) return Math.max(this.capacity, this.sizeFor(needed, steady));
        if (this.nextShrink === null) this.nextShrink = now + SHRINK_SECONDS;
        if (now < this.nextShrink) return this.capacity;
        const fitting = this.sizeFor(this.peak, steady);
        this.nextShrink = now + SHRINK_SECONDS;
        this.peak = needed;
        return fitting * 2 <= this.capacity ? fitting : this.capacity;
    }

    set(capacity) {
        this.capacity = capacity;
        this.peak = 0;
        this.nextShrink = null;
    }
}

export { BufferCapacity };
