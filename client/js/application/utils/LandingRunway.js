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

/** [x, z] on the approach, metres before the aim point. */
function approachGround(approach, distance) {
    return [approach.aim[0] - approach.dir[0] * distance, approach.aim[1] - approach.dir[1] * distance];
}

/** Metres above the aim point on a glideslope of so many degrees, metres before it. */
function glideHeight(distance, glideslope) {
    return Math.tan(glideslope / DEG) * distance;
}

export {runwayApproach, approachGround, glideHeight}
