import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {LatestAsset} from "../../../application/load/LatestAsset.js";
import {activateParticleEffectConfig, updateEmitterGain} from "./NodeParticles.js";
import {Object3D, Vector3} from "three/webgpu";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

const tempVec = new Vector3();
const tempVec2 = new Vector3()


// A spawner on a dynamic point emits from an Object3D of its own that follows the point, so several spawners on one
// point (flame and smoke, an engine's dry exhaust and its afterburner) keep their own gain, emit force and
// modulation (emitBrightness / emitLength / emitRate, see ParticleNodes) instead of overwriting each other's on the
// point's Object3D.
class NodeParticleSpawner {
    constructor() {

        let point = null;
        let gain = 0;
        let particleConfig = null;
        let isActive = false;
        let hasEmitted = false; // of a one-shot emitter: a later update of the document does not repeat it
        const spawnerDocument = new LatestAsset(jsonAsset, setSpawnerConfig);
        const emitter = new Object3D();
        const modulation = { brightness: 1, length: 1, rate: 1 };

        /** Brightness, length and rate of this spawner's particles (1 = as authored). */
        function setSpawnerModulation(mod) {
            modulation.brightness = mod.brightness ?? 1;
            modulation.length = mod.length ?? 1;
            modulation.rate = mod.rate ?? 1;
        }


        function closeParticleSpawner() {
            setSpawnerGain(0)
        }

        function setSpawnerConfig(config) {
            activateParticleEffectConfig(config);
            particleConfig = config;

            if (point.isObject3D === true && !hasEmitted) {
                hasEmitted = true;
                // A plain Object3D is a one-shot emitter (activateWorldEffects): it emits pBurst particles once.
                point.userData.oneShot = true;
                point.userData.gain = 1;
                point.userData.emitForce = 1;
                updateEmitterGain(point, particleConfig)
            }

        }


        function activatePointSpawner(file, dynamicPoint) {
            point = dynamicPoint;
            hasEmitted = false;
            spawnerDocument.open(file);
        }

        function update() {
            let obj3d = emitter;
            obj3d.userData.gain = gain;
            if (gain > 0) {
                let sampleGain = particleConfig['sample_gain']
                let velToGain = sampleGain['velocity_gain_factor']
                let velBase = sampleGain['velocity_base']
                point.updateDynamicPoint();
                const source = point.getObj3d();
                obj3d.position.copy(source.position);
                obj3d.quaternion.copy(source.quaternion);
                let vel = point.getVel()
                // Above gain 1 (an engine in afterburner) only the gain_response goes on; the speed stays.
                obj3d.userData.emitForce = velBase+velToGain*Math.min(1, gain);
                obj3d.userData.emitBrightness = modulation.brightness;
                obj3d.userData.emitLength = modulation.length;
                obj3d.userData.emitRate = modulation.rate;
                obj3d.up.set(0, 0, obj3d.userData.emitForce);
                obj3d.up.applyQuaternion(obj3d.quaternion);
                obj3d.up.add(vel);
                updateEmitterGain(obj3d, particleConfig)
            }


        }

        function setSpawnerGain(value) {

            if (particleConfig === null) {
                return;
            }

            if (value !== 0) {
                if (isActive === false) {
                    registerPrerenderCallback(update);
                    isActive = true
                }
            } else if (isActive === true) {
                unregisterPrerenderCallback(update);
                isActive = false;
                // ParticleNodes drops an emitter once its gain is 0; without this it kept emitting from the
                // point's last position after the spawner was turned off.
                let obj3d = point.isObject3D === true ? point : emitter;
                obj3d.userData.gain = 0;
            }
            gain = value;
        }

        this.call = {
            activatePointSpawner:activatePointSpawner,
            closeParticleSpawner:closeParticleSpawner,
            setSpawnerGain:setSpawnerGain,
            setSpawnerModulation:setSpawnerModulation
        }

    }
}

export { NodeParticleSpawner }