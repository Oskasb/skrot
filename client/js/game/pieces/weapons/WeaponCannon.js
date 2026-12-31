import {bulletValue, fireBullet} from "./ActiveBullet.js";
import {predictImpact, stepShell} from "./Ballistics.js";
import {activateWorldEffects, preloadWorldEffects} from "../../../3d/three/assets/WorldEffect.js";
import {Object3D, Vector3} from "three/webgpu";

// The muzzle effect's emitter: placed at the muzzle, its up is the emit velocity (barrel forward * muzzle force plus
// the muzzle's own velocity), as a running spawner sets it (NodeParticleSpawner). The point's own up is not that.
const muzzleObj3d = new Object3D();
const barrelObj3d = new Object3D();
const predictedPos = new Vector3();
const predictedVel = new Vector3();
const PRESSED = 0.1; // of the trigger, which comes up over a few frames: a short tap may not get to 1
const ONE_BARREL = [[0, 0, 0]];

class WeaponCannon {
    constructor() {

        const info = {
            rate:5,
            velocity:100,
            bullet:{mass:0.01},
            dynamicPoint:null,
            triggerActive:false,
            pressed:false,          // since the last round: a tap fires one, however short
            piece:null,
            stepping:false,
            activationDuration:0,
            cooldownRemaining:0
        }

        function applyHardpointOptions(dynPoint, opts, piece) {
            info.piece = piece || null;
            info.dynamicPoint = dynPoint;
            info.rate = opts.rate;
            info.velocity = opts.velocity;
            info.bullet = opts.bullet;
            info.barrels = opts.barrels || ONE_BARREL;
            info.drag = bulletValue(opts.bullet, 'drag');
            info.flight = {stepTime: AmmoAPI.getStepTime(), lifetime: opts.bullet.duration, armed: bulletValue(opts.bullet, 'arming_time')};
            info.muzzleFx = opts.muzzle_fx || null;
            info.muzzleForce = typeof opts.muzzle_force === 'number' ? opts.muzzle_force : 1250;
            // Loaded now, so the first round shows its muzzle flash and the first hit its effect.
            preloadWorldEffects(info.muzzleFx);
            preloadWorldEffects(info.bullet && info.bullet.hit_fx);
            preloadWorldEffects(info.bullet && info.bullet.blast_fx);
        }

        // Fires rate rounds per second while the trigger is held: at most one per physics step, the remainder carried to
        // the next step. After a release the step keeps running until the gun has reloaded, so a new press cannot fire
        // before the cooldown (1 / rate seconds) of the last round has passed; a reloaded gun fires on the press.
        function update(stepTime) {
            info.cooldownRemaining -= stepTime;
            if (info.cooldownRemaining > 0) return;
            if (info.piece && info.piece.closed) info.pressed = false;
            if (info.triggerActive === false && info.pressed === false) {
                info.cooldownRemaining = 0;
                info.stepping = false;
                AmmoAPI.unregisterPhysicsStepCallback(update);
                return;
            }
            // A turret that cannot bear on its aim (TurretControl) holds its fire until it does.
            if (info.dynamicPoint.blocked) {
                info.cooldownRemaining = 0;
                info.pressed = false;
                return;
            }
            info.pressed = false;
            info.dynamicPoint.updateDynamicPoint()
            info.cooldownRemaining = Math.max(info.cooldownRemaining + 1 / info.rate, 0);
            const vel = info.dynamicPoint.getVel()
            for (let i = 0; i < info.barrels.length; i++) fireBarrel(info.barrels[i], vel);
        }

        function fireBarrel(offset, vel) {
            const muzzle = barrelObj3d;
            const gun = info.dynamicPoint.getObj3d();
            muzzle.quaternion.copy(gun.quaternion);
            muzzle.position.fromArray(offset).applyQuaternion(gun.quaternion).add(gun.position);
            fireBullet(muzzle, vel, info.velocity, info.bullet)
            // A one-shot effect at the muzzle for each round (muzzle flash and smoke).
            if (info.muzzleFx) {
                muzzleObj3d.position.copy(muzzle.position);
                muzzleObj3d.quaternion.copy(muzzle.quaternion);
                muzzleObj3d.up.set(0, 0, info.muzzleForce).applyQuaternion(muzzle.quaternion).add(vel);
                activateWorldEffects(muzzleObj3d, info.muzzleFx);
            }
        }

        function onAttachmentStateChange(value) {
            if (value > PRESSED) {
                if (info.triggerActive === false) {
                    info.triggerActive = true
                    if (info.cooldownRemaining <= 0) info.pressed = true;
                    if (info.stepping === false) {
                        info.stepping = true;
                        AmmoAPI.registerPhysicsStepCallback(update);
                    }
                }
            } else {
                info.triggerActive = false
            }
        }

        /** Where a round fired now would hit (WeaponSight), from the middle of its barrels; null: nowhere. */
        function predict(impact) {
            const point = info.dynamicPoint;
            if (!point || point.blocked) return null;
            point.updateDynamicPoint();
            const gun = point.getObj3d();
            predictedPos.copy(gun.position);
            predictedVel.set(0, 0, info.velocity).applyQuaternion(gun.quaternion).add(point.getVel());
            return predictImpact(predictedPos, predictedVel, info.flight, flyShell, impact) ? 'cannon' : null;
        }

        function flyShell(position, velocity, age, out) {
            stepShell(position, velocity, info.drag, info.flight.stepTime, out);
        }

        this.call = {
            predict:predict,
            applyHardpointOptions:applyHardpointOptions,
            onAttachmentStateChange:onAttachmentStateChange
        }

    }
}

export { WeaponCannon }