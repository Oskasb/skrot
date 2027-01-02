// How fast the pilot of the hunt mode wants to fly to come to its place behind the target, and to stay there.
// Imports nothing of the game: tests use it.

const FAR = 2000; // m: far off to the side or turned away "ahead" says little, then it is the distance that counts

/**
 * @param hunt  of game:FlightAssist
 * @param {number} ahead  m along the target's course to the place behind it; negative: in front of it
 * @param {number} distance  m to that place
 * @param {number} targetSpeed  m/s
 * @returns {number} m/s
 */
function speedBehind(hunt, ahead, distance, targetSpeed, hasBrake) {
    const {share, by} = hasBrake ? hunt.slowing.brake : hunt.slowing.none;
    const metres = distance > FAR ? distance : ahead;
    const closing = Math.min(Math.abs(metres) * share, Math.sqrt(2 * by * Math.abs(metres)));
    const faster = Math.max(hunt.closing.least, Math.min(hunt.closing.most, Math.sign(metres) * closing));
    return Math.max(hunt.speed.slowest, targetSpeed + faster);
}

export {speedBehind};
