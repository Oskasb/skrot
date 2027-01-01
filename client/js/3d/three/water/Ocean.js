import {FrontSide, Mesh, Object3D, PlaneGeometry, Vector3} from "../../../../../libs/three/Three.Core.js";
import {float, Fn, If, max, min, positionLocal, transformNormalToView, uniform, varyingProperty, positionView, vec2, vec3, texture, vec4, floor} from "../../../../../libs/three/Three.TSL.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import MeshStandardNodeMaterial from "../../../../../libs/three/materials/nodes/MeshStandardNodeMaterial.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {evt} from "../../../application/event/evt.js";
import {getWorldBoxMax} from "../terrain/ComputeTerrain.js";
import {loadAssetMaterial} from "../../../application/utils/AssetUtils.js";
import {loadGroundAtlas} from "../terrain/GroundAtlas.js";
import {activateWorldEffects} from "../assets/WorldEffect.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {terrainHeightAtNode} from "../terrain/TerrainNodes.js";
import {applyOceanParams, createOceanUniforms, oceanColor, oceanDetail, oceanTextureColor, oceanTextureSlope, oceanWaveNoise, oceanWaves, oceanParams, registerOcean} from "./OceanWaves.js";
import {getCamera} from "../ThreeContext.js";
import {addPostrenderCallback} from "../../../application/utils/FrameCallbacks.js";

// The ocean surface's look comes from a world:Ocean document (OceanWaves.js has the wave model); the editor can change
// it live through call.applyParams. The loaded world:World names its ocean (setOceanDoc); before that, and for worlds
// without one, DEFAULT_OCEAN_DOC.
const DEFAULT_OCEAN_DOC = 'ocean_default';
let oceanDocId = DEFAULT_OCEAN_DOC;
let activeOcean = null;

/** Use the world:Ocean doc id for the ocean (now, if the ocean exists). */
function setOceanDoc(id) {
    oceanDocId = id || DEFAULT_OCEAN_DOC;
    if (activeOcean) activeOcean.call.setDoc(oceanDocId);
}


const tempObj = new Object3D()

class Ocean {
    constructor(store) {
        const visuals = { water: null, visible: true };
        const oceanUniforms = createOceanUniforms();
        let oceanData = applyOceanParams(oceanUniforms, null);
        registerOcean(oceanUniforms); // buoyancy reads the same waves (oceanSurfaceHeight)
        let docId = null;
        function setDoc(id) {
            if (id === docId) return;
            docId = id;
            // jsonAsset keeps calling back on hot reload: only the current doc applies.
            jsonAsset(id, (data) => { if (docId === id) oceanData = applyOceanParams(oceanUniforms, data); });
        }
        this.call = {
            setDoc: setDoc,
            setVisible: function(visible) {
                visuals.visible = visible;
                if (visuals.water) visuals.water.visible = visible;
            },
            isVisible: function() {
                return visuals.visible;
            },
            /** Whether there is water to hide what lies below it: not while it loads. */
            isDrawn: function() {
                return visuals.water !== null && visuals.visible;
            },
            /** Apply world:Ocean data (all of it or some groups) to the shader now. */
            applyParams: function(data) {
                oceanData = applyOceanParams(oceanUniforms, data);
                return oceanData;
            },
            /** The parameters in use (world:Ocean data, defaults filled in). */
            getParams: function() {
                return oceanParams(oceanData);
            },
            get docId() { return docId; }
        };
        setDoc(oceanDocId);
        activeOcean = this;


        const WORLD_BOX_MAX = getWorldBoxMax();

        const scene = store.scene;
        const renderer = store.renderer;
        const camera = scene.camera;
        const envUnifs = store.env.uniforms;

        const TILE_SIZE = 10;
        const WIDTH = 100;
        const BOUNDS = WIDTH*TILE_SIZE;
        const camPos = new Vector3();

        const tpf = uniform(0.01);

        function generateOcean(matSettings) {
            const waterMaterial = matSettings.material;
            console.log("Gen Ocean", matSettings, store.scene)
            // Dimensions of simulation grid.

        //    return;
        //    waterMaterial.envNode = store.scene.getEnvNode();
            let effectController;

            let waterMesh, meshRay;

            let waveInfluence = new Vector3();

                effectController = {
                    mousePos: uniform( waveInfluence ).setName( 'mousePos' ),
                    mouseSize: uniform( 30.0 ).setName( 'mouseSize' ),
                    viscosity: uniform( 0.98 ).setName( 'viscosity' ),
                    camPos: uniform(camPos).setName( 'camPos' ),
                    spheresEnabled: true,
                    wireframe: false
                };


                // Water Geometry corresponds with buffered compute grid.
                const waterGeometry = new PlaneGeometry( 1, 1, WIDTH - 1, WIDTH - 1 );
                // material: make a THREE. = ShaderMaterial clone of THREE.MeshPhongMaterial, with customized position shader.

            waterMaterial.side = FrontSide;
            // The material's ground atlas textures are sampled by the ocean's texture layers (world:Ocean textures),
            // not through the material's own map slots.
            const atlasColor = waterMaterial.map ? texture(waterMaterial.map) : null;
            const atlasNormal = waterMaterial.normalMap ? texture(waterMaterial.normalMap) : null;
            waterMaterial.map = null;
            waterMaterial.normalMap = null;
            waterMaterial.metalnessMap = null;
            waterMaterial.roughnessMap = null;
            waterMaterial.lights = true;
            const u = oceanUniforms;

            // Plane-local position of the surface point (x, y: the plane, z: height); world x = x, world z = -y.
            const vPosition = varyingProperty( 'vec3', 'v_positionFinal' );

            // The waves' slow noise at the vertices, and how far out in the grid (1: where it starts to stretch).
            const vWaveNoise = varyingProperty( 'vec4', 'v_waveNoise' );
            const EVEN_GRID = 0.9;

            waterMaterial.positionNode = Fn( () => {
                const { camPos } = effectController;
                const uvX = positionLocal.x;
                const uvY = positionLocal.y;
                const pX = uvX.mul(BOUNDS);
                const pZ = uvY.mul(BOUNDS);
                const camOffsetPos = vec3(floor(camPos.x.div(TILE_SIZE)).mul(TILE_SIZE), 0, floor(camPos.z.div(TILE_SIZE)).mul(TILE_SIZE));
                const globalPos = vec3(pX, 0, pZ).add(camOffsetPos);

                // The outer ring of the grid stretches out to the horizon; the waves fade out before it.
                const cX = float(1).sub(uvX.mul(2.2).abs());
                const cZ = float(1).sub(uvY.mul(2.2).abs());
                const edgeX = uvX.mul(uvX.abs().mul(2.2).pow(100).mul(100));
                const edgeZ = uvY.mul(uvY.abs().mul(2.2).pow(100).mul(100));
                const centerNess = max(0, cX.mul(cZ));

                const x = globalPos.x.add(edgeX);
                const y = globalPos.z.add(edgeZ);
                const w = oceanWaves(u, x, y, oceanWaveNoise(u, x, y));
                const fadeIn = min(1, centerNess.mul(4));
                const vPos = vec3(x.add(w.shiftX.mul(fadeIn)), y.add(w.shiftY.mul(fadeIn)), w.height.mul(fadeIn));
                vPosition.assign(vPos);
                vWaveNoise.assign(vec4(oceanWaveNoise(u, vPos.x, vPos.y), max(uvX.abs(), uvY.abs()).mul(2.2)));
                varyingProperty( 'vec2', 'v_waveSlope' ).assign(vec2(w.slopeX, w.slopeY).mul(fadeIn));
                return vPos;
            } )();

            waterMaterial.normalNode = Fn( () => {
                const slope = varyingProperty( 'vec2', 'v_waveSlope' );
                const distance = positionView.length();
                const detail = oceanDetail(u, vPosition.x, vPosition.y, distance);
                let sx = slope.x.add(detail.slopeX), sy = slope.y.add(detail.slopeY);
                if (atlasNormal) {
                    const tex = oceanTextureSlope(u, atlasNormal, vPosition.x, vPosition.y, distance);
                    sx = sx.add(tex.slopeX);
                    sy = sy.add(tex.slopeY);
                }
                const n = vec3(sx.negate(), sy.negate(), 1).normalize();
                return transformNormalToView(n);
            } )();

            function shading() {
                // The waves evaluated per pixel, at full height: the geometry's waves fade out towards the outer ring
                // (and the grid is coarse), but the tint follows the wave surface everywhere.
                // The slow noise comes from the vertices where they are close together.
                const noise = vWaveNoise.xyz.toVar();
                If(vWaveNoise.w.greaterThan(EVEN_GRID), () => {
                    noise.assign(oceanWaveNoise(u, vPosition.x, vPosition.y));
                });
                const surface = oceanWaves(u, vPosition.x, vPosition.y, noise).height;
                const depth = max(0, surface.sub(terrainHeightAtNode(vPosition.x, vPosition.y.negate())));
                const tint = atlasColor ? oceanTextureColor(u, atlasColor, vPosition.x, vPosition.y, positionView.length()) : null;
                return oceanColor(u, depth, surface, vPosition.x, vPosition.y, tint);
            }

            waterMaterial.colorNode = Fn( () => vec4(shading().color, 1) )();
            // Plain parameters (foam shows in the colour): building the shading again here would repeat the noise
            // and height lookups for every pixel.
            waterMaterial.roughnessNode = u.roughness;
            waterMaterial.metalnessNode = u.metalness;

                waterMesh = new Mesh( waterGeometry, waterMaterial );
                waterMesh.rotation.x = - Math.PI / 2;
                waterMesh.matrixAutoUpdate = false;
                waterMesh.frustumCulled = false;
                waterMesh.castShadow = false;
                waterMesh.receiveShadow = true;
                // After the other opaque meshes: the water is costly to shade, and much of it lies hidden under the land.
                waterMesh.renderOrder = 1;
                waterMesh.updateMatrix();
                scene.add( waterMesh );
                visuals.water = waterMesh;
                waterMesh.visible = visuals.visible;

        }

        loadGroundAtlas((atlas) => loadAssetMaterial(atlas.oceanMaterial, generateOcean))


        // Splashes are world effects (particles_splash_water), spawned where things hit the water.
        function setupSplashes() {

            let lingerChance = 0;

            function splashWater(e) {
                tempObj.up.copy(e.normal).multiplyScalar(8.6);
                tempObj.position.set(0, 0, 0);
                tempObj.lookAt(e.velocity);
                tempObj.position.copy(e.pos);
                tempObj.position.add(e.normal)

                activateWorldEffects(tempObj, splashList)

                if (Math.random() < lingerChance * e.hitDot) {
                    tempObj.up.y = 0;
                    e.velocity.y = 0;
                    tempObj.position.y+=0.25+Math.random();
                    tempObj.lookAt(e.velocity);
                    activateWorldEffects(tempObj, splashLingerList)
                    lingerChance = 0.002
                } else {
                    lingerChance += 0.0002
                }

            }
            const splashList = ['particles_splash_water']
            const splashLingerList = ['particles_splash_water_linger']
            evt.on(ENUMS.Event.SPLASH_OCEAN, splashWater)

            function update(){

                tpf.value = getFrame().tpf;
                oceanUniforms.time.value = getFrame().gameTime; // the waves' clock, shared with buoyancy

                let camera = getCamera();
                if (camera) {
                    let x= Math.floor(camera.position.x / TILE_SIZE);
                    let z = Math.floor(camera.position.z / TILE_SIZE);
                    camPos.x = x*TILE_SIZE;
                    camPos.z = -z*TILE_SIZE;
                }

            }

            addPostrenderCallback(update);

        }

        setupSplashes()

    }

}


export {
    Ocean,
    setOceanDoc
}