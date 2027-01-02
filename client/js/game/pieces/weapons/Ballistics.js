import {Vector3} from "three";
import {rayTest} from "../../../application/utils/PhysicsUtils.js";
import {getPhysicsWorldConfig} from "../../../application/physics/PhysicsConfig.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";

// How shells, bombs and rockets fall, and where they will hit. The flying shell (ActiveBullet) and its prediction take
// the same step, so they agree.

const world = getPhysicsWorldConfig();

const GROUND_SPACING = 20;  // m of flight between two looks at the ground's height
const RAY_SPACING = 200;    // m of flight, at most, that is tested for bodies as one straight line ...
const RAY_TIME = 0.25;      // s ... and at most so long, as the path is bent
const PATH_POINTS = 96;
const HIGHEST = 300;        // m over the ground: nothing that stands there is higher
const LOOK_AHEAD = 0.25;    // s

const next = new Vector3();
const groundFrom = new Vector3();
const rayFrom = new Vector3();
const rayHit = new Vector3();
const rayNormal = new Vector3();

/** One step of a shell: its new velocity, and in out where it gets to. */
function stepShell(position, velocity, drag, stepTime, out) {
    velocity.y += world.gravity * stepTime;
    out.copy(position).addScaledVector(velocity, stepTime);
    velocity.multiplyScalar(drag);
    return out;
}

/** Whether something in flight could hit the ground or what stands on it soon: only then does it have to have a body. */
function isNearGround({x, y, z}, velocity) {
    if (y < terrainAt(next.set(x, y, z)) + HIGHEST) return true;
    next.addScaledVector(velocity, LOOK_AHEAD);
    return next.y < terrainAt(next) + HIGHEST;
}

/** What predictImpact fills in; path: x, y, z of points on the way, the impact last. */
function createImpact() {
    return {hit: false, time: 0, position: new Vector3(), path: new Float32Array(PATH_POINTS * 3), pathLength: 0};
}

function addPathPoint(impact, track, position) {
    if (track.skip-- > 0) return;
    if (impact.pathLength === PATH_POINTS) { // full: keep every second one
        for (let i = 1; i < PATH_POINTS / 2; i++) impact.path.copyWithin(i * 3, i * 6, i * 6 + 3);
        impact.pathLength = PATH_POINTS / 2;
        track.every *= 2;
    }
    position.toArray(impact.path, impact.pathLength++ * 3);
    track.skip = track.every - 1;
}

/**
 * Follows a flight until it hits the ground, the sea or a body.
 * @param {Vector3} position  where it starts; moved along
 * @param {Vector3} velocity  moved along
 * @param {{stepTime, lifetime, armed}} flight  seconds; it goes through bodies until armed
 * @param {function} step  (position, velocity, age, out): one step of flight
 * @returns {boolean} whether it hits anything within its lifetime
 */
function predictImpact(position, velocity, flight, step, impact) {
    const {stepTime, lifetime, armed} = flight;
    const track = {every: 1, skip: 0};
    let toGround = 0, sinceRay = 0, rayAge = 0;
    impact.hit = false;
    impact.pathLength = 0;
    addPathPoint(impact, track, position);
    groundFrom.copy(position);
    rayFrom.copy(position);
    for (let age = 0; age < lifetime;) {
        step(position, velocity, age, next);
        age += stepTime;
        const travelled = next.distanceTo(position);
        position.copy(next);
        toGround += travelled;
        sinceRay += travelled;

        let landed = false;
        if (toGround >= GROUND_SPACING || position.y < 0) {
            toGround = 0;
            const ground = Math.max(0, terrainAt(position));
            if (position.y < ground) {
                // Between the last look and this one: where the straight line meets the ground here.
                const drop = groundFrom.y - position.y;
                if (drop > 0) position.lerp(groundFrom, Math.min(1, (ground - position.y) / drop));
                landed = true;
            } else {
                groundFrom.copy(position);
            }
        }

        if (landed || sinceRay >= RAY_SPACING || age - rayAge >= RAY_TIME) {
            if (rayAge >= armed && rayTest(rayFrom, position, rayHit, rayNormal)) {
                position.copy(rayHit);
                landed = true;
            }
            sinceRay = 0;
            rayAge = age;
            rayFrom.copy(position);
            if (!landed) addPathPoint(impact, track, position);
        } else if (rayAge < armed && age >= armed) {
            sinceRay = 0;
            rayAge = age;
            rayFrom.copy(position);
        }

        if (landed) {
            track.skip = 0;
            addPathPoint(impact, track, position);
            impact.hit = true;
            impact.time = age;
            impact.position.copy(position);
            return true;
        }
    }
    return false;
}

export {isNearGround, stepShell, predictImpact, createImpact};
