import {fireBullet} from "./ActiveBullet.js";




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