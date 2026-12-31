import {fireBullet} from "./ActiveBullet.js";
import {activateWorldEffects, preloadWorldEffects} from "../../../3d/three/assets/WorldEffect.js";
import {Object3D} from "three/webgpu";

// The muzzle effect's emitter: placed at the muzzle, its up is the emit velocity (barrel forward * muzzle force plus
// the muzzle's own velocity), as a running spawner sets it (NodeParticleSpawner). The point's own up is not that.
const muzzleObj3d = new Object3D();




class WeaponCannon {
    constructor() {

        const info = {
            rate:5,
            velocity:100,
            bullet:{mass:0.01},
            dynamicPoint:null,
            triggerActive:false,
            stepping:false,
            activationDuration:0,
            cooldownRemaining:0
        }

        function applyHardpointOptions(dynPoint, opts) {
            info.dynamicPoint = dynPoint;
            info.rate = opts.rate;
            info.velocity = opts.velocity;
            info.bullet = opts.bullet;
            info.muzzleFx = opts.muzzle_fx || null;
            info.muzzleForce = typeof opts.muzzle_force === 'number' ? opts.muzzle_force : 1250;
            // Loaded now, so the first round shows its muzzle flash and the first hit its effect.
            preloadWorldEffects(info.muzzleFx);
            preloadWorldEffects(info.bullet && info.bullet.hit_fx);
        }

        // Fires rate rounds per second while the trigger is held: at most one per physics step, the remainder carried to
        // the next step. After a release the step keeps running until the gun has reloaded, so a new press cannot fire
        // before the cooldown (1 / rate seconds) of the last round has passed; a reloaded gun fires on the press.
        function update(stepTime) {
            info.cooldownRemaining -= stepTime;
            if (info.cooldownRemaining > 0) return;
            if (info.triggerActive === false) {
                info.cooldownRemaining = 0;
                info.stepping = false;
                AmmoAPI.unregisterPhysicsStepCallback(update);
                return;
            }
            info.dynamicPoint.updateDynamicPoint()
            info.cooldownRemaining = Math.max(info.cooldownRemaining + 1 / info.rate, 0);
            const vel = info.dynamicPoint.getVel()
            fireBullet(info.dynamicPoint.getObj3d(), vel, info.velocity, info.bullet)
            // A one-shot effect at the muzzle for each round (muzzle flash and smoke).
            if (info.muzzleFx) {
                const muzzle = info.dynamicPoint.getObj3d();
                muzzleObj3d.position.copy(muzzle.position);
                muzzleObj3d.quaternion.copy(muzzle.quaternion);
                muzzleObj3d.up.set(0, 0, info.muzzleForce).applyQuaternion(muzzle.quaternion).add(vel);
                activateWorldEffects(muzzleObj3d, info.muzzleFx);
            }
        }

        function onAttachmentStateChange(value) {
            if (value === 1) {
                if (info.triggerActive === false) {
                    info.triggerActive = true
                    if (info.stepping === false) {
                        info.stepping = true;
                        AmmoAPI.registerPhysicsStepCallback(update);
                    }
                }
            } else {
                info.triggerActive = false
            }
        }

        this.call = {
            applyHardpointOptions:applyHardpointOptions,
            onAttachmentStateChange:onAttachmentStateChange
        }

    }
}

export { WeaponCannon }