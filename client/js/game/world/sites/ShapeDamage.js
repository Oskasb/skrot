// How much a shape of a building takes. Hitpoints are in the unit of weapons' hits: the momentum (kg m/s) of what hits it.

const HITPOINTS = 300;          // of a shape of 1 m3, where its document (world:BuildingShape) says nothing
const BLAST_DAMAGE = 3;         // for each unit of a blast's impulse, in its middle
const IMPACT_FREE = 3;          // m/s it can be stopped by, when it falls on something, without harm ...
const IMPACT_BREAKS = 13;       // ... and by which it breaks, however strong it is

/** Hitpoints of a shape of that size (m): more for bigger ones, but not as much more as they have mass. */
function hitpointsOf({x, y, z}, perShape = HITPOINTS) {
    return perShape * Math.cbrt(Math.abs(x * y * z));
}

/** strength: of the blast where the shape is, 1 in its middle to 0 at its radius. */
function blastDamage(strength, impulse) {
    return Math.max(0, strength) * impulse * BLAST_DAMAGE;
}

/** What falling on something takes of a shape's hitpoints (0 to 1). slowed: m/s of its speed lost at once. */
function impactShare(slowed) {
    return Math.min(1, Math.max(0, (slowed - IMPACT_FREE) / (IMPACT_BREAKS - IMPACT_FREE)));
}

/** The shapes that one falls on: box is where it is now. Those falling too are left out: their boxes are where they were. */
function findStruck(box, faller, shapes) {
    const struck = [];
    for (const shape of shapes) {
        const {info} = shape;
        if (shape === faller || info.broken || info.dynamicActive && !info.carries) continue;
        if (info.box.intersectsBox(box) && (info.box.min.y + info.box.max.y) / 2 < box.max.y) struck.push(shape);
    }
    return struck;
}

export {hitpointsOf, blastDamage, impactShare, findStruck};
