import {Vector3} from "../../../../../libs/three/Three.Core.js";
import {getBodyVelocity} from "../../../application/utils/PhysicsUtils.js";
import {approachGround, glideHeight, runwayApproach} from "../../../application/utils/LandingRunway.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";

// What ApproachStart puts an aircraft on the approach to: a carrier, which moves, or a runway on land.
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

/** @param {object} runway  {ends, over, touchdown, glideslope}, see game:ScenarioControllable. Needs the terrain. */
function runwayTarget(runway) {
    const approach = runwayApproach(runway, runway.over, runway.touchdown);
    const height = terrainAt(new Vector3(approach.aim[0], 0, approach.aim[1]));
    return {
        glideslope: runway.glideslope,
        isClosed: () => false,
        direction: (out) => out.set(approach.dir[0], 0, approach.dir[1]),
        point: function(distance, out) {
            const [x, z] = approachGround(approach, distance);
            return out.set(x, height + glideHeight(distance, runway.glideslope), z);
        },
        velocity: (out) => out.set(0, 0, 0)
    };
}

export {carrierTarget, runwayTarget}
