// What an explosion does to a trunk. Its blast is an impulse per area (Pa s): "impulse" where it goes off, falling off
// with the square of the distance left to "radius", where it ends (Weapon option blast). No imports: tests use it.

const PIECES = 8; // a trunk is looked at in this many pieces along its length: a near blast does not reach all of it

/** Pa s at a distance (m) from the burst. */
function blastAt(blast, distance) {
    if (distance >= blast.radius) return 0;
    const left = 1 - Math.max(distance, 0) / blast.radius;
    return blast.impulse * left * left;
}

/**
 * The blast on a trunk, away from the burst.
 * @param {{radius, impulse}} blast
 * @param {{x, y, z}} burst
 * @param {{radius, length}} shape  of the trunk (TrunkShape)
 * @param {{x, y, z}} center  of the trunk
 * @param {{x, y, z}} axis  of the trunk, unit
 * @param {{x, y, z}} push  out: the momentum it gets, kg m/s
 * @param {{x, y, z}} at  out: where that acts, from the centre, m
 * @returns {number}  kg m/s the wood takes, summed along the trunk
 */
function blastOnTrunk(blast, burst, shape, center, axis, push, at) {
    const area = 2 * shape.radius * shape.length / PIECES;
    let total = 0, along = 0;
    push.x = push.y = push.z = 0;
    for (let i = 0; i < PIECES; i++) {
        const offset = ((i + 0.5) / PIECES - 0.5) * shape.length;
        const x = center.x + axis.x * offset - burst.x;
        const y = center.y + axis.y * offset - burst.y;
        const z = center.z + axis.z * offset - burst.z;
        const distance = Math.hypot(x, y, z);
        const momentum = blastAt(blast, distance - shape.radius) * area;
        if (momentum === 0) continue;
        total += momentum;
        along += momentum * offset;
        const scale = momentum / Math.max(distance, 0.01);
        push.x += x * scale;
        push.y += y * scale;
        push.z += z * scale;
    }
    const offset = total > 0 ? along / total : 0;
    at.x = axis.x * offset;
    at.y = axis.y * offset;
    at.z = axis.z * offset;
    return total;
}

export {blastAt, blastOnTrunk};
