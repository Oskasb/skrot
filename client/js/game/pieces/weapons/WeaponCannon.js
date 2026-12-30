import {debugDrawDynamicPoint} from "../../../application/utils/DebugUtils.js";
import {fireBullet} from "./ActiveBullet.js";




class WeaponCannon {
    constructor() {

        const info = {
            rate:5,
            velocity:100,
            bullet:{mass:0.01},
            dynamicPoint:null,
            triggerActive:false,
            activationDuration:0,
            cooldownRemaining:0
        }

        function applyHardpointOptions(dynPoint, opts) {
            info.dynamicPoint = dynPoint;
            info.rate = opts.rate;
            info.velocity = opts.velocity;
            info.bullet = opts.bullet;
        }

        // Fires rate rounds per second: at most one per physics step, the remainder carried to the next step.
        function update(stepTime) {
            info.dynamicPoint.updateDynamicPoint()
            info.cooldownRemaining -= stepTime;
            if (info.cooldownRemaining > 0) return;
            info.cooldownRemaining = Math.max(info.cooldownRemaining + 1 / info.rate, 0);
            const vel = info.dynamicPoint.getVel()
            fireBullet(info.dynamicPoint.getObj3d(), vel, info.velocity, info.bullet)
        }

        function onAttachmentStateChange(value) {
        //    console.log("onAttachmentStateChange", value)
            if (value === 1) {
                if (info.triggerActive === false) {
                 //   console.log("info.triggerActive === false", value)
                    info.triggerActive = true
                    info.cooldownRemaining = 0;
                    AmmoAPI.registerPhysicsStepCallback(update);
                }
            } else {
                if (info.triggerActive === true) {
                //    console.log("info.triggerActive === true", value)
                    info.triggerActive = false
                    AmmoAPI.unregisterPhysicsStepCallback(update);
                }
            }
        }

        this.call = {
            applyHardpointOptions:applyHardpointOptions,
            onAttachmentStateChange:onAttachmentStateChange
        }

    }
}

export { WeaponCannon }