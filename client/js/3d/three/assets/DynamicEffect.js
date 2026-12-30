import {poolFetch} from "../../../application/utils/PoolUtils.js";

const POINT_RETRY_MS = 100;
const POINT_RETRY_LIMIT = 100; // 10 s

class DynamicEffect {
    constructor(assetInstance, pointKey, particleList) {

        let activeEmitter = null;

        // Points attach asynchronously, after the control dynamics that drive their effects. A state applied before
        // the point exists (an engine already running when the vehicle spawns) is kept and applied once it does.
        let pendingState = 0;
        let waitingForPoint = false;
        let modulation = null;

        /** Brightness, length and rate of the effect's particles (an engine's state), kept for a later emitter. */
        function setModulation(mod) {
            modulation = mod;
            if (activeEmitter !== null) activeEmitter.call.setEmitterModulation(mod);
        }

        function waitForPoint(tries) {
            setTimeout(function() {
                if (assetInstance.call.getPointById(pointKey)) {
                    waitingForPoint = false;
                    applyStateValue(pendingState);
                } else if (tries < POINT_RETRY_LIMIT) {
                    waitForPoint(tries + 1);
                } else {
                    waitingForPoint = false;
                    console.warn("DynamicEffect: no point", pointKey, "for effects", particleList);
                }
            }, POINT_RETRY_MS);
        }

        function applyStateValue(stateValue) {

            let point = assetInstance.call.getPointById(pointKey);

            if (!point) {
                pendingState = stateValue;
                if (stateValue !== 0 && waitingForPoint === false) {
                    waitingForPoint = true;
                    waitForPoint(0);
                }
                return;
            }

            if (stateValue !== 0) {
                if (activeEmitter === null) {
                    activeEmitter = poolFetch('NodeParticleEmitter');
                    activeEmitter.initNodeParticleEmitter(point, particleList)
                    if (modulation) activeEmitter.call.setEmitterModulation(modulation);
                }
                activeEmitter.call.setEmitterStateValue(stateValue);
            } else {
                if (activeEmitter !== null) {
                    activeEmitter.detachNodeParticleEmitter();
                    activeEmitter = null;
                }
            }
        }

        // The asset is closing: stop the effect and drop a state still waiting for its point.
        function close() {
            pendingState = 0;
            if (activeEmitter !== null) {
                activeEmitter.detachNodeParticleEmitter();
                activeEmitter = null;
            }
        }

        this.call = {
            applyStateValue:applyStateValue,
            setModulation:setModulation,
            close:close
        }

    }

}

export { DynamicEffect }
