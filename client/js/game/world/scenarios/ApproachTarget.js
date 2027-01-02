import {Vector3} from "../../../../../libs/three/Three.Core.js";
import {getBodyVelocity} from "../../../application/utils/PhysicsUtils.js";
import {approachGround, glideHeight, levelApproach, runwayApproach} from "../../../application/utils/LandingRunway.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";

// What ApproachStart puts an aircraft on the approach to: a carrier, which moves, a runway on land, or a place it flies
// towards on the level.
//
//   glideslope             degrees
//   isClosed()             it is gone
//   direction(out)         horizontal unit vector of the landing, in the world
//   point(distance, out)   world point on the glideslope, metres before where it leads
//   velocity(out)          its own horizontal velocity, m/s

/** @param {ControllablePiece} ship  a carrier whose lights (and landing aid) are ready */
function carrierTarget(ship) {
    const aid = ship.lights.landingAid;
    return {
        glideslope: aid.config.glideslope,
        isClosed: () => ship.closed,
        direction: (out) => aid.landingDirection(ship.getObj3d(), out),
        point: (distance, out) => aid.approachPoint(ship.getObj3d(), distance, 0, 0, out),
        velocity: (out) => out.copy(getBodyVelocity(ship.getAmmoBody())).setY(0)
    };
}

function groundTarget(approach, glideslope, above) {
    const height = terrainAt(new Vector3(approach.aim[0], 0, approach.aim[1])) + above;
    return {
        glideslope: glideslope,
        isClosed: () => false,
        direction: (out) => out.set(approach.dir[0], 0, approach.dir[1]),
        point: function(distance, out) {
            const [x, z] = approachGround(approach, distance);
            return out.set(x, height + glideHeight(distance, glideslope), z);
        },
        velocity: (out) => out.set(0, 0, 0)
    };
}

/** @param {object} runway  {ends, over, touchdown, glideslope}, see game:ScenarioControllable. Needs the terrain. */
function runwayTarget(runway) {
    return groundTarget(runwayApproach(runway, runway.over, runway.touchdown), runway.glideslope, 0);
}

/** @param {object} level  {at, bearing, height}, see game:ScenarioControllable. Needs the terrain. */
function levelTarget(level) {
    return groundTarget(levelApproach(level.at, level.bearing), 0, level.height);
}

export {carrierTarget, runwayTarget, levelTarget}
