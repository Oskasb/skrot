import {MATH} from "../../application/MATH.js";
import {getAssetBoneByName, jsonAsset} from "../../application/utils/AssetUtils.js";
import {Object3D} from "../../../../libs/three/Three.Core.js";
import {ControlTransition} from "./ControlTransition.js";
import {DynamicBone} from "../../3d/three/assets/DynamicBone.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {DynamicEffect} from "../../3d/three/assets/DynamicEffect.js";


class ControlDynamics {
    constructor(assetInstance, controlId, fileName, onReady) {

        this.controlId = controlId;
        this.targets = [];
        this.state = {
            min: 0,
            max: 1,
            value: 0.5,
            targetValue: 0.5,
            speed: 0.04,
        }
        let state = this.state;
        this.dynamic = null;

        this.assetInstance = assetInstance;
        let controlTransition = new ControlTransition();
        let applyCalls = [];
        const dynEffects = [];


        function attachDynamicTargets(targets) {
            if (targets.joints) {
                for (let i = 0; i < targets.joints.length; i++) {
                    let jointFb = targets.joints[i];

                    if (!assetInstance.dynamicBones[jointFb.bone]) {
                        let bone = getAssetBoneByName(assetInstance, jointFb.bone);
                        bone.userData.bindPoseObj3D = new Object3D();
                        bone.userData.bindPoseObj3D.position.copy(bone.position);
                        bone.userData.bindPoseObj3D.quaternion.copy(bone.quaternion);
                        bone.userData.bindPoseObj3D.scale.copy(bone.scale);
                        assetInstance.dynamicBones[jointFb.bone] = new DynamicBone(assetInstance, bone);
                    }
                    let dynamicBone = assetInstance.dynamicBones[jointFb.bone];

                    let args = jointFb.args;
                    let factor = jointFb['factor'] || 1;

                    let influence = dynamicBone.call.registerInfluence(jointFb.call, args, state, factor, jointFb.offset || 0)

                    let applyJointCall = function () {
                        dynamicBone.call.applyDynamicBoneInfluence(influence)
                    }

                    applyCalls.push(applyJointCall);
                }
            }

            if (targets['emitters']) {
                let emitters = targets['emitters']
                for (let i = 0; i < emitters.length; i++) {
                    let pointKey = emitters[i]['point'];
                    let particleList = emitters[i]['particles'];
                    let dynEffect = new DynamicEffect(assetInstance, pointKey, particleList);
                    dynEffects.push(dynEffect);

                    function applyFxCall() {
                        dynEffect.call.applyStateValue(state.value);
                    }
                    applyCalls.push(applyFxCall);
                }
            }

            if (targets['status']) {

                let statuses = targets['status']
                for (let i = 0; i < statuses.length; i++) {
                    let key = statuses[i]['key'];
                    let factor = statuses[i]['factor'];
                    function applyFxCall() {
                        assetInstance.status.setStatusKey(key, state.value*factor)
                    }
                    applyCalls.push(applyFxCall);
                }
            }

            if (targets['points']) {
                let points = targets['points']
                for (let i = 0; i < points.length; i++) {
                    let pointKey = points[i];

                    function applyPointCall() {
                        let dynPoint = assetInstance.call.getPointById(pointKey);
                        if (!dynPoint) return; // its point list has not loaded yet
                        dynPoint.call.setPointStateValue(state.value);
                    }
                    applyCalls.push(applyPointCall);
                }
            }

            // Scrolls a mesh's texture by the state (a scroll material reads the mesh's userData.uvScrollU / V): a tank
            // track by its wheel rotation. The state may grow without bound (an unwrapped wheel angle), so the offset
            // is wrapped to 0..1 here, where it is still double precision.
            if (targets['uv_scroll']) {
                let scrolls = targets['uv_scroll'];
                for (let i = 0; i < scrolls.length; i++) {
                    const meshName = scrolls[i]['mesh'];
                    const key = scrolls[i]['axis'] === 'u' ? 'uvScrollU' : 'uvScrollV';
                    const factor = scrolls[i]['factor'];
                    let mesh = null;
                    function applyUvScroll() {
                        if (mesh === null) mesh = assetInstance.getObj3d().getObjectByName(meshName) || null;
                        if (mesh === null) return; // its model has not loaded yet
                        const offset = (state.value * factor) % 1;
                        mesh.userData[key] = offset < 0 ? offset + 1 : offset;
                    }
                    applyCalls.push(applyUvScroll);
                }
            }
        }


        let condition = null;
        let sample = null;

        let onData = function(json) {

            this.dynamic = json.dynamic;

            for (let key in json.state) {
                state[key] = json.state[key];
            }

            if (json.condition) {
                condition = json.condition;
            }

            if (json.sample) {
                sample = json.sample;
                console.log("Register sampled status dynamic", sample)

                if (typeof (sample['status']) === 'string') {
                    assetInstance.registerStatusChangeCallback(sample['status'], applyTargetStateChange)
                } else if (typeof (sample['point_status']) === 'object') {
                    let pointId = sample['point_status'].point;
                    let status = sample['point_status'].status;
                    assetInstance.registerPointStatusChangeCallback(pointId, status, applyTargetStateChange)
                } else if (typeof (sample['physical_piece']) === 'object') {
                    let pointId = sample['physical_piece'].point;
                    let status = sample['physical_piece'].status;
                    assetInstance.registerPointStatusChangeCallback(pointId, status, applyTargetStateChange)
                }


            }

            this.targets = MATH.jsonCopy(json.targets);
            MATH.emptyArray(applyCalls);
            for (let i = 0; i < this.targets.length; i++) {
                attachDynamicTargets(this.targets[i])
            }

            onReady(this)

        }.bind(this)

        jsonAsset(fileName, onData);

        function onTransitionChange(value) {
            state.value = value;
            MATH.callAll(applyCalls);
        }

        let updateFrame = 0;

        function applyRange(value, rangeMin, rangeMax) {
            let frac = MATH.calcFraction(rangeMin, rangeMax, value);
            let clamped = MATH.clamp(frac, 0, 1)
       //     console.log(value, clamped, frac)

            return value * clamped;
        }

        function testControlCondition(condition) {
            let dyn = condition.dynamic;
            let range = condition.range;
            let cDyn = assetInstance.getControlDynamic(dyn);
            if (cDyn) {
                let currentValue = assetInstance.getControlDynamic(dyn).getControlValue();
                return MATH.valueIsBetween(currentValue, range.min, range.max);
            } else {
                return false;
            }
        }


        // A change its condition holds back (a gear leg waits for its doors) is tried again every frame until the
        // condition is met: the control that asked for it may have stopped moving by then.
        let latest = null;
        let retrying = false;
        let closed = false;

        function retryLater() {
            if (retrying || closed) return;
            retrying = true;
            requestAnimationFrame(function() {
                retrying = false;
                if (!closed) applyTargetStateChange(latest.value, latest.range);
            });
        }

        function applyTargetStateChange(targetValue, range) {
            latest = {value:targetValue, range:range};

            if (condition !== null) {
                let isMet = testControlCondition(condition)
                if (isMet === false) {
                    const wanted = typeof (range) === 'object' ? applyRange(targetValue, range.min, range.max) : targetValue;
                    if (wanted !== condition.value && assetInstance.getControlDynamic(condition.dynamic)) retryLater();
                    targetValue = condition.value;
                } else if (getFrame().frame === updateFrame) {
                    retryLater(); // one change per frame (below)
                }
            }


            if (typeof (range) === 'object') {
                targetValue = applyRange(targetValue, range.min, range.max);
            //    console.log("Ranged value", targetValue);
            }

            if (state.targetValue !== targetValue) {

                let frame = getFrame().frame;
                if (frame !== updateFrame) {

               //     console.log("Dynamic applyTargetStateChange ", controlId, targetValue);
                    state.targetValue = targetValue

                    if (sample && frame - updateFrame === 1) {
                        onTransitionChange(targetValue)
                    } else {
                        controlTransition.call.updateControlTransition(targetValue, state, onTransitionChange);
                    }

                    updateFrame = frame;
                }


            } else {
            //    console.log("Dynamic value same ", controlId, targetValue);
            }

        }

        // Several controls can drive one dynamic (the stick and its trim): each control's last value is kept and the
        // dynamic follows their sum. With one control the call is the same as before (range and condition included).
        const contributions = {};
        const ranges = {};
        let pendingFrame = false;

        function setContribution(sourceId, value, range) {
            contributions[sourceId] = value;
            ranges[sourceId] = range;
            applyContributions();
        }

        function applyContributions() {
            const ids = Object.keys(contributions);
            // applyTargetStateChange takes one change per frame: a second control changing in the same frame is
            // applied on the next one.
            if (getFrame().frame === updateFrame) {
                if (!pendingFrame) {
                    pendingFrame = true;
                    requestAnimationFrame(function() { pendingFrame = false; applyContributions(); });
                }
                return;
            }
            if (ids.length === 1) {
                applyTargetStateChange(contributions[ids[0]], ranges[ids[0]]);
                return;
            }
            let total = 0;
            for (const id of ids) {
                const r = ranges[id];
                total += (typeof r === 'object') ? applyRange(contributions[id], r.min, r.max) : contributions[id];
            }
            applyTargetStateChange(total);
        }

        /** What the controls ask for together, without one of them. */
        function getContributionWithout(sourceId) {
            let total = 0;
            for (const id in contributions) if (id !== sourceId) total += contributions[id];
            return total;
        }

        function closeEffects() {
            closed = true;
            for (let i = 0; i < dynEffects.length; i++) {
                dynEffects[i].call.close();
            }
        }

        this.call = {
            applyTargetStateChange:applyTargetStateChange,
            setContribution:setContribution,
            getContributionWithout:getContributionWithout,
            closeEffects:closeEffects
        }

    }


    /** Target state from a control (sourceId: the control, summed with the dynamic's other controls) or direct. */
    setTargetState(value, range, sourceId) {
        if (sourceId !== undefined) this.call.setContribution(sourceId, value, range);
        else this.call.applyTargetStateChange(value, range);
    }

    getControlValue() {
        return this.state.value;
    }


}

export {ControlDynamics}