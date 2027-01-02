import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {Object3D} from "three/webgpu";
import {MATH} from "../../../application/MATH.js";
import {applyActiveBulletForce, callBodyActivation, getBodyByPointer, rayTest} from "../../../application/utils/PhysicsUtils.js";
import {activateWorldEffects} from "../../../3d/three/assets/WorldEffect.js";
import {createGeometryInstance} from "../../../3d/three/assets/GeometryInstance.js";
import {evt} from "../../../application/event/evt.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {activatePhysicsProbe} from "../../../application/physics/PhysicsLodGrid.js";
import {isNearGround, stepShell} from "./Ballistics.js";
import {explode} from "./MissileImpact.js";
import {reportHit} from "./WeaponHits.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

const tempVec = new Vector3();
const defaultHitFx = ["particles_hit_cannon"]

// Bullet values a Weapon bullet block (game:Weapon) can set.
const BULLET_DEFAULTS = {
    drag: 0.999,         // velocity factor per physics step
    tracer_interval: 3,  // every 3rd pooled bullet draws a tracer
    tracer_scale: 3,     // tracer size relative to the bullet
    arming_time: 0.02    // seconds before the bullet can hit anything
};

function bulletValue(bulletData, key) {
    return typeof bulletData[key] === 'number' ? bulletData[key] : BULLET_DEFAULTS[key];
}

const splashEvt ={
    pos:new Vector3(),
    normal:new Vector3(),
    velocity: new Vector3(),
    hitDot:0
}



let bulletIndex = 0;

class ActiveBullet {

    constructor() {

        const obj3d = new Object3D();
        const vel = new Vector3();
        const bullet = this;


        const info = {
            age:0,
            mass:0.1,
            duration:1,
            hit_fx:defaultHitFx,
            geometryInstance: null,
            drag: BULLET_DEFAULTS.drag,
            tracerScale: BULLET_DEFAULTS.tracer_scale,
            armingTime: BULLET_DEFAULTS.arming_time,
            bulletIndex:bulletIndex
        }
        this.info = info;
        bulletIndex++;

        function updateVisualBullet() {
            if (info.geometryInstance !== null) {
                obj3d.scale.multiplyScalar(info.tracerScale);
                info.geometryInstance.call.applyTrxObj(obj3d);
            }

        }

        function updatePhysicalBullet(stepTime) {

            info.age += stepTime;

            if (info.age > info.duration) {
                closeBullet();
                return;
            }

            stepShell(obj3d.position, vel, info.drag, stepTime, tempVec);
            obj3d.scale.set(info.caliber, info.caliber, tempVec.distanceTo(obj3d.position))
            obj3d.lookAt(tempVec);

            if (info.age > info.armingTime) {

                const rayHit = rayTest(obj3d.position, tempVec, obj3d.position, tempVec);

                if (rayHit) {

                    obj3d.up.copy(tempVec);
                    activateWorldEffects(obj3d, info.hit_fx)
                    explode(obj3d.position, info.blast_fx, info.blast);
                    callBodyActivation(rayHit.ptr, vel.length() * info.mass)
                    reportHit(rayHit.ptr, vel.length() * info.mass, obj3d.position);
                    const body = getBodyByPointer(rayHit.ptr);
                    if (body !== null) {
                        applyActiveBulletForce(bullet, obj3d.position, vel, body)
                    }
                    closeBullet();

                    return;
                }

            }

            obj3d.position.copy(tempVec);

            if (obj3d.position.y < 0) {
                splashEvt.hitDot = 1;
                splashEvt.pos.copy(obj3d.position);
                splashEvt.pos.y = 0.5;
                splashEvt.velocity.set(0, 1,0);
                splashEvt.normal.set(0, 1,0);
                evt.dispatch(ENUMS.Event.SPLASH_OCEAN, splashEvt)
                explode(splashEvt.pos, info.blast_fx, info.blast);
                closeBullet()
            } else if (isNearGround(obj3d.position, vel)) {
                activatePhysicsProbe(obj3d.position)
            }

        }

        function fireBullet(sourceObj3d, sourceVelV3, exitVelMPS, bulletData) {
            info.age = 0;
            info.mass = bulletData.mass;
            info.duration = bulletData.duration;
            info.caliber = bulletData.caliber || 0.1;
            info.hit_fx = bulletData.hit_fx || defaultHitFx;
            info.blast_fx = bulletData.blast_fx || null;
            info.blast = bulletData.blast || null;
            info.drag = bulletValue(bulletData, 'drag');
            info.tracerScale = bulletValue(bulletData, 'tracer_scale');
            info.armingTime = bulletValue(bulletData, 'arming_time');
            const tracerInterval = bulletValue(bulletData, 'tracer_interval');

            if (info.bulletIndex % tracerInterval === 1 % tracerInterval) {
                info.geometryInstance = createGeometryInstance("bullet_tracer", 'material_instances_8x8_add');
            } else {
                info.geometryInstance = null;
            }

            vel.set(0, 0, exitVelMPS);
            vel.applyQuaternion(sourceObj3d.quaternion);
            vel.add(sourceVelV3)

            if (bulletData.spread) {
               const rndV = MATH.randomVector();
               rndV.multiplyScalar(MATH.randomBetween(0, bulletData.spread));
               vel.add(rndV);
            }

            obj3d.position.copy(sourceObj3d.position);
            AmmoAPI.registerPhysicsStepCallback(updatePhysicalBullet);
            registerPrerenderCallback(updateVisualBullet);
        }

        function closeBullet() {
            AmmoAPI.unregisterPhysicsStepCallback(updatePhysicalBullet);
            unregisterPrerenderCallback(updateVisualBullet);
            if (info.geometryInstance !== null) {
                info.geometryInstance.call.closeGeoInstance();
            }
            poolReturn(bullet)
        }

        this.call = {
            fireBullet:fireBullet
        }
    }

}

function fireBullet(sourceObj3d, sourceVelV3, exitVelMPS, bulletData) {
    let bullet = poolFetch('ActiveBullet');
    bullet.call.fireBullet(sourceObj3d, sourceVelV3, exitVelMPS, bulletData)
}


export {
    bulletValue,
    ActiveBullet,
    fireBullet
}