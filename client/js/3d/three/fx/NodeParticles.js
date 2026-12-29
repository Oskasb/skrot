
import {NodeParticleGeometry} from "./NodeParticleGeometry.js";
const particleGeometries = {};

function activateEffectConfig(matName, geoName) {

    if (!particleGeometries[geoName]) {
        particleGeometries[geoName] = new NodeParticleGeometry();
        particleGeometries[geoName].call.applyParticleGeoConfig(geoName);
    }

    let hasMat = particleGeometries[geoName].call.getMaterialByName(matName);

    if (!hasMat) {
        particleGeometries[geoName].call.bindParticleMaterial(matName);
    }

}

function activateParticleEffectConfig(config) {
  //  console.log('activateParticleEffect', config['material'], config['geometry'])
    activateEffectConfig(config['material'], config['geometry'])
}

function updateEmitterGain(obj3d, config) {
    if (particleGeometries[config['geometry']]) {
        particleGeometries[config['geometry']].call.spawnGeometryParticle(obj3d, config)
    }
}

// Re-apply an edited spawner config to its running particles (tools/effects).
function refreshParticleEffectConfig(config) {
    if (particleGeometries[config['geometry']]) {
        particleGeometries[config['geometry']].call.refreshEffectConfig(config)
    }
}

function closeParticleEffect(pFx) {
    console.log('closeParticleEffect', pFx)
}

export {
    activateParticleEffectConfig,
    updateEmitterGain,
    refreshParticleEffectConfig,
    closeParticleEffect
}