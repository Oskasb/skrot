import {range} from "../../../../libs/three/Three.TSL.js";
import {MATH} from "../../application/MATH.js";

class ControlState {
    constructor(controllablePiece, id, config) {
        this.id = id;
        this.controllablePiece = controllablePiece;
    //    console.log("Attach Control State", controllablePiece, config)

        let targets = config.targets;

        let controlDynamic = null;
        let targetValue = 0;
        let currentValue = 0;



        function applyStateToDynamicTarget(value, target) {
            currentValue = value;
            // A status target writes the value to an instance status (e.g. STATUS_BRAKE), which sampled dynamics
            // and the physics read.
            if (target.status) {
                let assetInstance = controllablePiece.assetInstance;
                if (assetInstance) assetInstance.status.setStatusKey(target.status, value * (target['factor'] ?? 1));
                return;
            }
            let dynamicId = target.dynamic;
            let factor = target['factor'] || 1;
            let assetInstance = controllablePiece.assetInstance;
            let controlDynamics = assetInstance.controlDynamics;
            controlDynamic = controlDynamics[dynamicId];
            if (!controlDynamic) {
                console.log("No such dynamic", dynamicId, controlDynamics)
                return;
            }

            controlDynamic.setTargetState(value * factor, target.range, id)



        }

        function setControlState(value) {
            if (targetValue !== value) {
                targetValue = value;
                for (let i = 0; i < targets.length; i++) {
                    applyStateToDynamicTarget(value, targets[i]);
                }
            } else {
            //    console.log("Value same ctr state", id, value)
            }
        }

        function getControlCurrentValue() {
            return currentValue;
        }

        function getControlStateDynamicTargets() {
            return targets;
        }

        this.call = {
            getControlStateDynamicTargets:getControlStateDynamicTargets,
            setControlState: setControlState,
            getControlCurrentValue: getControlCurrentValue
        }

    }
}

export { ControlState }