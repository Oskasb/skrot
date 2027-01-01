import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {Object3D} from "../../../../../libs/three/Three.Core.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {activateParticleEffectConfig} from "../fx/NodeParticles.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

class WorldEffect {
    constructor() {

        let activeEmitter = null;
        const obj3d = new Object3D();
        const worldEffect = this;

        function update() {
            obj3d.userData.gain = -1;
            if (obj3d.userData.gain < 0) {
                obj3d.userData.gain = 0;
                activeEmitter.detachNodeParticleEmitter();
                unregisterPrerenderCallback(update);
                poolReturn(worldEffect);
            }
        }


        function initWorldEffect(trxObj3d, list) {
            obj3d.position.copy(trxObj3d.position);
            obj3d.quaternion.copy(trxObj3d.quaternion);
            obj3d.scale.copy(trxObj3d.scale);
            obj3d.up.copy(trxObj3d.up);
            obj3d.userData.gain = 1;
            obj3d.userData.emitForce = 1;
            activeEmitter = poolFetch('NodeParticleEmitter');
            activeEmitter.call.activatePointList(obj3d, list);
            registerPrerenderCallback(update);
        }

        this.call = {
            initWorldEffect:initWorldEffect
        }

    }

}

// A world effect emits once and lets go of its emitter on the next frame, so an effect whose documents are still
// loading when it is first used shows nothing. Preloading its particle effects and spawners (and their particle
// geometry and material) makes the first one show: loaded documents call back at once (JsonAsset.subscribe).
function preloadWorldEffects(list) {
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
        jsonAsset(list[i], function(effect) {
            const spawners = effect['spawners'] || [];
            for (let j = 0; j < spawners.length; j++) {
                jsonAsset(spawners[j], activateParticleEffectConfig);
            }
        });
    }
}

function activateWorldEffects(trxObj3d, list) {

    let fx = poolFetch('WorldEffect');
    fx.call.initWorldEffect(trxObj3d, list)

}

export { WorldEffect,
    activateWorldEffects,
    preloadWorldEffects}