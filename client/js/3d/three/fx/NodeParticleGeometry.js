import {jsonAsset, loadAssetMaterial} from "../../../application/utils/AssetUtils.js";
import {Mesh, PlaneGeometry, Sprite} from "three";
import {uniform, vec2} from "three/tsl";
import {positionGeometry, varyingProperty} from "../../../../../libs/three/Three.TSL.js";
import {ParticleNodes} from "./ParticleNodes.js";
import {ClampToEdgeWrapping, OneFactor, OneMinusSrcAlphaFactor, SRGBColorSpace} from "../../../../../libs/three/constants.js";
import {TiledLambertNodeMaterial8x8, TiledSpriteNodeMaterial8x8} from "../assets/ModelMaterial.js";

const TILES_8 = uniform(8);

function customSpriteUv8x8() {

    const xy = varyingProperty('vec2', 'pSpriteXY')

    const offsetX = xy.x.div(TILES_8);
    const offsetY = xy.y.div(TILES_8);
    return vec2(positionGeometry.x.add(0.5).div(TILES_8).add(offsetX), positionGeometry.y.add(0.5).div(TILES_8).add(offsetY));
}

let quadMesh = new PlaneGeometry(1, 1, 1, 1)

function quad(mat) {
    let mesh = new Mesh(quadMesh, mat)
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
}

const geometries = {};
geometries['Sprite'] = Sprite;
geometries['Quad'] = quad;

class NodeParticleGeometry {
    constructor() {



        let particleMaterials = {};
        let geoMatEffects = {};
        let key = null;
        let ceiling = 0; // max_instance_count; without one the pool's default
        const boundMaterials = new Set();

        let geoSharedUnifs = {};

        let reapply = function() {

        }

        function setJson(json) {
            ceiling = json['max_instance_count'] || 0;
            geoSharedUnifs = json['shared_uniforms'] || geoSharedUnifs;

            key = json['geometry']
            reapply();
        }

        function applyParticleGeoConfig(fileName) {
            jsonAsset(fileName, setJson)
        }

        function getMaterialByName(matName) {
            return particleMaterials[matName];
        }

        function setEffectMaterial(matName, matSettings) {

            if (key === null) {
                reapply = function() {
                    setEffectMaterial(matName, matSettings)
                }
                return;
            }

            console.log("setEffectMaterial", matName, matSettings);
            particleMaterials[matName] = matSettings;

            let sourceMat = matSettings.material;

            sourceMat.map.colorSpace = SRGBColorSpace;

            let tx = sourceMat.map
            let dTx = sourceMat.alphaMap;
            dTx.flipY = true;
            dTx.wrapS = ClampToEdgeWrapping;
            dTx.wrapT = ClampToEdgeWrapping;

            let material;
            if (key === 'Sprite') {
                material = new TiledSpriteNodeMaterial8x8();
            } else {
                material = new TiledLambertNodeMaterial8x8();
            }


            material.map = tx;
            material.dataTexture = dTx;
            material.alphaTest = sourceMat.alphaTest;
            material.sizeAttenuation = true // sourceMat.transparent;
            material.side = sourceMat.side;
            material.transparent = sourceMat.transparent;
            material.depthTest = sourceMat.depthTest;
            material.depthWrite = sourceMat.depthWrite;
            material.blending = sourceMat.blending;
            material.blendEquation = sourceMat.blendEquation;
            material.blendSrc = sourceMat.blendSrc;
            material.blendDst = sourceMat.blendDst;
            material.blendSrcAlpha = sourceMat.blendSrcAlpha;
            material.blendDstAlpha = sourceMat.blendDstAlpha;
            material.blendEquationAlpha = sourceMat.blendEquationAlpha;
            // Without alpha factors of their own the colour factors are used for alpha too, and every particle then
            // lowers the alpha of the opaque scene behind it. The final output is multiplied by that alpha, so
            // overlapping particles turned black. Blended this way the scene stays opaque.
            if (material.blendDst === OneMinusSrcAlphaFactor && material.blendSrcAlpha === null && material.blendDstAlpha === null) {
                material.blendSrcAlpha = OneFactor;
                material.blendDstAlpha = OneMinusSrcAlphaFactor;
            }
            material.lights = false;

            if (typeof(geoMatEffects[matName]) === 'object') {
                geoMatEffects[matName].material = material;
                geoMatEffects[matName].needsUpdate = true;
            } else {
                geoMatEffects[matName] = new geometries[key](material)
                geoMatEffects[matName].matrixWorldAutoUpdate = false;
                ThreeAPI.addToScene(geoMatEffects[matName])
            }

            geoMatEffects[matName].material.particleNodes = new ParticleNodes(material, ceiling, geoMatEffects[matName], geoSharedUnifs)
            geoMatEffects[matName].frustumCulled = false;
            geoMatEffects[matName].castShadow = false;
            geoMatEffects[matName].receiveShadow = false;
        }

        function bindParticleMaterial(matName) {
            // Once: each call would build the pool again when the material has loaded.
            if (boundMaterials.has(matName)) return;
            boundMaterials.add(matName);
            function applyJson(matSettings) {

                setEffectMaterial(matName, matSettings)
            }
            loadAssetMaterial(matName, applyJson)
        }

        function spawnGeometryParticle(obj3d, config) {
            let matName = config['material'];
            if (geoMatEffects[matName]) {
                geoMatEffects[matName].material.particleNodes.call.setParticleEmitterGain(obj3d, config);
            }
        }

        function refreshEffectConfig(config) {
            let effect = geoMatEffects[config['material']];
            if (effect) {
                effect.material.particleNodes.call.applyParticleConfig(config);
            }
        }

        this.call = {
            refreshEffectConfig:refreshEffectConfig,
            getMaterialByName:getMaterialByName,
            applyParticleGeoConfig:applyParticleGeoConfig,
            bindParticleMaterial:bindParticleMaterial,
            spawnGeometryParticle:spawnGeometryParticle
        }
    }
}

export {
    NodeParticleGeometry,
    customSpriteUv8x8
}