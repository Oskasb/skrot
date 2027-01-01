// The physics primitive of a tree component: a capsule or cylinder along its trunk, from the batch document's "trunks"
// (models:ModelBatch), in the geometry's units: { shape, radius, from, to }. No imports: tests use it.

// A tree is two components: the second one starts this far up the first, in tree sizes.
const JOINT = 0.5;

/**
 * The primitive at a tree's size. Cut at the joint where another component goes on, so the two do not overlap.
 * @returns {{shape, radius, length, center: number[], axis: number[]}}  m, relative to the component's origin; axis: unit
 */
function trunkShape(trunk, size, cutAtJoint) {
    const from = trunk.from;
    let to = trunk.to;
    if (cutAtJoint && to[1] > JOINT) {
        const part = (JOINT - from[1]) / (to[1] - from[1]);
        to = to.map((value, i) => from[i] + (value - from[i]) * part);
    }
    const along = to.map((value, i) => (value - from[i]) * size);
    const length = Math.hypot(...along);
    return {
        shape: trunk.shape,
        // A capsule's round ends are part of its length.
        radius: trunk.shape === 'capsule' ? Math.min(trunk.radius * size, length * 0.49) : trunk.radius * size,
        length,
        center: to.map((value, i) => (value + from[i]) * 0.5 * size),
        axis: along.map((value) => value / length)
    };
}

/** m3 */
function trunkVolume({shape, radius, length}) {
    const area = Math.PI * radius * radius;
    return shape === 'capsule' ? area * (length - 2 * radius) + area * radius * 4 / 3 : area * length;
}

export {JOINT, trunkShape, trunkVolume};
