import {Object3D, Vector3} from "three";
import {callBodyActivation, getBodyByPointer, rayTest} from "../../../application/utils/PhysicsUtils.js";
import {activateWorldEffects} from "../../../3d/three/assets/WorldEffect.js";
import {evt} from "../../../application/event/evt.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {blastForest} from "../../world/woods/ForestPhysics.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";
import {blastBuildings} from "../../world/sites/StructureShape.js";
import {reportBlast, reportHit} from "./WeaponHits.js";

// Finds what a flying missile hits, a step ahead of its nose, and sets off its explosion there (Weapon option hit_fx).
// The ray starts at the nose, outside the missile's own body, and reaches past this step's travel, so neither a fast
// missile nor the margin around the terrain slips between two steps.

const REACH = 1;            // m past the step's travel
const BLAST_SPEED = 10;     // m/s; explosion spawners give their particles' speeds (pVelSpread) in this
const up = new Vector3(0, 1, 0);
const from = new Vector3();
const to = new Vector3();
const hitPos = new Vector3();
const hitNormal = new Vector3();
const position = new Vector3();
const velocity = new Vector3();
const direction = new Vector3();
const impulse = new Vector3();
const blast = new Object3D();
const splashEvt = { pos: new Vector3(), normal: new Vector3(), velocity: new Vector3(), hitDot: 1 };

/** An explosion: its effects, and its blast { radius, impulse } on trees, buildings and vehicles around; either can be missing. */
function explode(pos, hitFx, pressure) {
    if (pressure) {
        blastForest(pos, pressure);
        blastBuildings(pos, pressure);
        reportBlast(pos, pressure);
    }
    if (!hitFx) return;
    blast.position.copy(pos);
    blast.up.set(BLAST_SPEED, BLAST_SPEED, BLAST_SPEED); // the spread scales with it on each axis: out to all sides
    activateWorldEffects(blast, hitFx);
}

function splash(pos) {
    splashEvt.pos.copy(pos).setY(0.5);
    splashEvt.normal.copy(up);
    splashEvt.velocity.copy(up);
    evt.dispatch(ENUMS.Event.SPLASH_OCEAN, splashEvt);
}

/** The missile's momentum on the body it hit, at the hit (relative to the body's centre). */
function push(body, mass) {
    const origin = body.getWorldTransform().getOrigin();
    impulse.copy(velocity).multiplyScalar(mass);
    from.set(hitPos.x - origin.x(), hitPos.y - origin.y(), hitPos.z - origin.z());
    AmmoAPI.applyForceAtPointToBody(impulse, from, body);
}

/** Checks one physics step of a missile's flight; on a hit sets off the explosion and returns true. */
function missileImpact(missile, noseLength, hitFx, pressure, stepTime) {
    const body = missile.getAmmoBody();
    if (!body) return false;
    const origin = body.getWorldTransform().getOrigin();
    const linear = body.getLinearVelocity();
    position.set(origin.x(), origin.y(), origin.z());
    velocity.set(linear.x(), linear.y(), linear.z());

    if (position.y < 0) {
        hitPos.copy(position).setY(0);
        splash(hitPos);
        explode(hitPos, hitFx, pressure);
        return true;
    }

    // Already below the ground: dropped from so low that it got there before it could hit anything.
    const ground = terrainAt(position);
    if (position.y < ground) {
        hitPos.copy(position).setY(ground);
        explode(hitPos, hitFx, pressure);
        return true;
    }

    const speed = velocity.length();
    direction.copy(velocity);
    if (speed < 1) direction.set(0, -1, 0);
    direction.normalize();
    from.copy(position).addScaledVector(direction, noseLength);
    to.copy(from).addScaledVector(direction, speed * stepTime + REACH);
    const hit = rayTest(from, to, hitPos, hitNormal);
    if (!hit) return false;
    callBodyActivation(hit.ptr, speed * missile.getMass());
    reportHit(hit.ptr, speed * missile.getMass(), hitPos);
    const target = getBodyByPointer(hit.ptr);
    if (target) push(target, missile.getMass());
    explode(hitPos, hitFx, pressure);
    return true;
}

export { missileImpact, explode };
