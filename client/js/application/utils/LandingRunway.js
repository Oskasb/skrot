// Landing approaches to the runways on land (game:LandingSetup). Pure geometry, no three: the tests run it in node.
//
// A runway is its two painted thresholds, [x, z] in the world. An approach comes in over one of them ("over": its
// index) and lands towards the other; it aims at the touchdown point, some way in from the threshold it passes.

const DEG = 180 / Math.PI;
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']; // -Z is north

/**
 * @param {object} runway  {ends: [[x, z], [x, z]]}
 * @param {number} over  index of the threshold it comes in over
 * @param {number} touchdown  metres from that threshold to the aim point
 * @returns {{dir: number[], aim: number[], bearing: number, compass: string, length: number}}
 *   dir: horizontal unit vector [x, z] of the landing; aim: [x, z]; bearing: degrees, 0 is north and 90 east
 */
function runwayApproach(runway, over, touchdown) {
    const from = runway.ends[over], to = runway.ends[1 - over];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const dir = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    const bearing = (Math.round(Math.atan2(dir[0], -dir[1]) * DEG) + 360) % 360;
    return {
        dir,
        aim: [from[0] + dir[0] * touchdown, from[1] + dir[1] * touchdown],
        bearing,
        compass: COMPASS[Math.round(bearing / 45) % 8],
        length
    };
}

/** The same for a flight towards a place, [x, z], in a direction of so many degrees: {dir, aim}. */
function levelApproach(at, bearing) {
    return {dir: [Math.sin(bearing / DEG), -Math.cos(bearing / DEG)], aim: at};
}

/** [x, z] on the approach, metres before the aim point. */
function approachGround(approach, distance) {
    return [approach.aim[0] - approach.dir[0] * distance, approach.aim[1] - approach.dir[1] * distance];
}

/** Metres above the aim point on a glideslope of so many degrees, metres before it. */
function glideHeight(distance, glideslope) {
    return Math.tan(glideslope / DEG) * distance;
}

/** Index of the end of a runway that is nearer to a place. */
function nearerEnd(runway, x, z) {
    const [a, b] = runway.ends.map((end) => Math.hypot(x - end[0], z - end[1]));
    return a <= b ? 0 : 1;
}

/**
 * Where a place is on the way in over an end of a runway.
 * @returns {{dir: number[], length: number, before: number, aside: number}}
 *   before: metres to go to that end, negative past it; aside: metres to the right of the centreline
 */
function alongRunway(runway, over, x, z) {
    const {dir, length} = runwayApproach(runway, over, 0);
    const dx = x - runway.ends[over][0], dz = z - runway.ends[over][1];
    return {dir, length, before: -(dx * dir[0] + dz * dir[1]), aside: dz * dir[0] - dx * dir[1]};
}

export {runwayApproach, levelApproach, nearerEnd, alongRunway, approachGround, glideHeight}
