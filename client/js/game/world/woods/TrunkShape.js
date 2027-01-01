// The physics primitive of a tree component: a capsule or cylinder along its trunk, from the batch document's "trunks"
// (models:ModelBatch), in the geometry's units: { shape, radius, from, to }. No imports: tests use it.

// A tree is two components: the second one starts this far up, in tree sizes, unless its document moves it (ComponentPlaces).
const JOINT = 0.5;
const SHORTEST = 0.1; // of a primitive: what is left of it at least where it is cut

/**
 * The primitive at the scale its component is drawn at: a number, or one for each of x, y and z.
 * end: a height in the geometry's units where another component goes on. It is cut there, so the two do not overlap.
 * @returns {{shape, radius, length, center: number[], axis: number[]}}  m, relative to the component's origin; axis: unit
 */
function trunkShape(trunk, scale, end = Infinity) {
    const scales = typeof scale === 'number' ? [scale, scale, scale] : scale;
    const from = trunk.from;
    let to = trunk.to;
    if (to[1] > end) {
        const part = Math.max((end - from[1]) / (to[1] - from[1]), SHORTEST);
        to = to.map((value, i) => from[i] + (value - from[i]) * part);
    }
    const along = to.map((value, i) => (value - from[i]) * scales[i]);
    const length = Math.hypot(...along);
    const radius = trunk.radius * Math.sqrt(scales[0] * scales[2]);
    return {
        shape: trunk.shape,
        // A capsule's round ends are part of its length.
        radius: trunk.shape === 'capsule' ? Math.min(radius, length * 0.49) : radius,
        length,
        center: to.map((value, i) => (value + from[i]) * 0.5 * scales[i]),
        axis: along.map((value) => value / length)
    };
}

/** m3 */
function trunkVolume({shape, radius, length}) {
    const area = Math.PI * radius * radius;
    return shape === 'capsule' ? area * (length - 2 * radius) + area * radius * 4 / 3 : area * length;
}

export {JOINT, trunkShape, trunkVolume};
