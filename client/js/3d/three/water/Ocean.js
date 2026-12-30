import {
    BufferAttribute,
    DoubleSide, FrontSide, InstancedBufferAttribute,
    Mesh, Object3D,
    PlaneGeometry,
    Raycaster, Sprite, SRGBColorSpace, Texture,
    Vector2,
    Vector3
} from "../../../../../libs/three/Three.Core.js";
import {
    clamp,
    length,
    int,
    uint,
    time,
    color,
    cos,
    float,
    Fn,
    instancedArray,
    instanceIndex,
    max,
    min,
    negate,
    positionLocal,
    transformNormalToView,
    uniform,
    varyingProperty,
    positionWorld,
    positionView,
    vec2,
    vec3,
    vertexIndex,
    mul,
    add,
    sin,
    texture,
    uvec2,
    textureStore,
    vec4,
    normalLocal,
    blendColor,
    mix,
    floor,
    uv,
    sign,
    instancedBufferAttribute, ceil, round, dot, varying
} from "../../../../../libs/three/Three.TSL.js";
import {MeshPhongNodeMaterial, SpriteNodeMaterial} from "../../../../../libs/three/materials/nodes/NodeMaterials.js";
import {getFrame, loadImageAsset} from "../../../application/utils/DataUtils.js";
import MeshStandardNodeMaterial from "../../../../../libs/three/materials/nodes/MeshStandardNodeMaterial.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {evt} from "../../../application/event/evt.js";
import {MATH} from "../../../application/MATH.js";
import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {customOceanUv, customTerrainUv, getWorldBoxMax, terrainGlobalUv} from "../terrain/ComputeTerrain.js";
import {loadAssetMaterial} from "../../../application/utils/AssetUtils.js";
import {loadGroundAtlas} from "../terrain/GroundAtlas.js";
import {activateWorldEffects} from "../assets/WorldEffect.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {terrainHeightAtNode} from "../terrain/ComputeTerrain.js";
import {applyOceanParams, createOceanUniforms, oceanColor, oceanDetail, oceanTextureColor, oceanTextureSlope, oceanWaves, oceanParams, registerOcean} from "./OceanWaves.js";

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

let heightTx;

const tempObj = new Object3D()

class Ocean {
    constructor(store) {
        const visuals = { water: null, splashes: null, visible: true };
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
                if (visuals.splashes) visuals.splashes.visible = visible;
            },
            isVisible: function() {
                return visuals.visible;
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
        const BOUNDS_TILES = BOUNDS * TILE_SIZE;
        const camPos = new Vector3();

        const foamArray = new Float32Array( BOUNDS * BOUNDS );
        const foamStorage = instancedArray( foamArray ).setName( 'Foam' );

        const splashCount = 500;

        const splashPosition = uniform( new Vector3() );
        const splashVelocity = uniform( new Vector3() );
        const splashNormal = uniform( new Vector3() );
        const splashIndex = uniform(0)

        const positionBuffer = instancedArray( splashCount, 'vec3' );
        const velocityBuffer = instancedArray( splashCount, 'vec3' );
        const scaleBuffer = instancedArray( splashCount);
        const sizeBuffer = instancedArray( splashCount);
        const ageBuffer = instancedArray( splashCount);
        const sunColor = uniform( envUnifs.sun );
        const fogColor = uniform( envUnifs.fog );
        const ambColor = uniform( envUnifs.ambient );
        const tpf = uniform(0.01);
        const hitDot = uniform(1);
        const ONE = uniform(1);
        const ZERO = uniform(0);
        const duration = uniform(3)


        function generateOcean(matSettings) {
            const waterMaterial = matSettings.material;
            console.log("Gen Ocean", matSettings, store.scene)
            // Dimensions of simulation grid.

        //    return;
        //    waterMaterial.envNode = store.scene.getEnvNode();
            let effectController;

            let p = 0;

            for ( let j = 0; j < BOUNDS; j ++ ) {
                for ( let i = 0; i < BOUNDS; i ++ ) {
                    let foam = 0;
                    foamArray[ p ] = foam;
                    p ++;
                }
            }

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
                const w = oceanWaves(u, x, y);
                const fadeIn = min(1, centerNess.mul(4));
                const vPos = vec3(x.add(w.shiftX.mul(fadeIn)), y.add(w.shiftY.mul(fadeIn)), w.height.mul(fadeIn));
                vPosition.assign(vPos);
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
                const surface = oceanWaves(u, vPosition.x, vPosition.y).height;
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
                waterMesh.updateMatrix();
                scene.add( waterMesh );
                visuals.water = waterMesh;
                waterMesh.visible = visuals.visible;

        }

        loadGroundAtlas((atlas) => loadAssetMaterial(atlas.oceanMaterial, generateOcean))


        function setupSplashes() {

            const texture = new Texture();
            texture.generateMipmaps = false;
            function tx1Loaded(image) {
                texture.colorSpace = SRGBColorSpace;
                texture.source.data = image;
                texture.flipY = false;
                texture.needsUpdate = true;
            }
            loadImageAsset('splash_img', tx1Loaded)

            const splashMaterial = new SpriteNodeMaterial( {
                sizeAttenuation: true, map:texture, alphaMap: texture, alphaTest: 0.01, transparent: true } );

            splashMaterial.colorNode = Fn( () => {
                const posx = positionLocal.x
                const posy = uv().y
                const posz = positionLocal.z
                const mod = time.mul(0.05).add( instanceIndex.mul(4.5)).sin().add(1.0);
                const sunShade = mix( fogColor, sunColor, min(1, max( 0, posy.pow(mod.add(4.8)))));
                const ambShade = mix(ambColor.mul(fogColor.normalize()), sunShade.mul(2),  min(1, max( 0, posy.pow(1.8))));
                const lowShade = mix(ambColor.mul(0.05), ambShade,  min(1, max( 0, posy.pow(0.6))));
                const age = ageBuffer.element(instanceIndex);
                return vec4(lowShade, mod.sin().add(1.2).mul(duration.sub(age)).mul(0.4));
            })()

            const computeUpdate = Fn( () => {

                const position = positionBuffer.element( instanceIndex );
                const velocity = velocityBuffer.element( instanceIndex );

                velocity.addAssign( vec3( 0.00, ZERO.sub(tpf.mul(splashIndex.cos().add(1.5).mul(1.5))), 0.00 ) );
                position.addAssign( velocity.mul(tpf));
                velocity.mulAssign( ONE.sub(tpf.mul(0.6)) );

                const scale = scaleBuffer.element(instanceIndex);
                const size = sizeBuffer.element(instanceIndex);
                const age = ageBuffer.element(instanceIndex);
                age.assign(age.add(tpf));
                scale.assign(max(0, size.mul(age.pow(0.2).mul(duration.sub(age.div(duration))))))
            } );

            const computeClearSplashes = Fn( () => {

                const foam = foamStorage.element(instanceIndex);
                foamStorage.element(instanceIndex).assign(foam.mul(0.99))

            } )().compute( foamArray.length );

            const applySplash = Fn( () => {

                const splashIndexY = floor(splashPosition.x.mod(BOUNDS_TILES).div(TILE_SIZE));
                const splashIndexX = floor(splashPosition.z.mul(-1).mod(BOUNDS_TILES).div(TILE_SIZE));
                const splashPosIndex = splashIndexX.mul(splashIndexY);
                const foam = foamStorage.element(splashPosIndex)
                foamStorage.element(splashPosIndex).assign(foam.add(0.1).pow(0.5));

                /*
                const randomPick = mul(BOUNDS_TILES, BOUNDS_TILES);
                const random = uv().dot(vec2(12.9898,78.233).mul(43758.5453123)).add(1).mul(0.5);
                const rndSelect = floor(randomPick.mul(random));
                foamStorage.element(rndSelect).assign(0.2);
*/
                const up = vec3(0, 0.05, 0);

                const hitSpeed = splashVelocity.length().mul(splashIndex.sin().add(1.5).mul(0.5));

                const position = positionBuffer.element( splashIndex );
                position.assign(splashPosition);
                const velocity = velocityBuffer.element( splashIndex );
                velocity.assign( splashNormal.add(up.mul(hitDot.add(0.05))).mul(hitSpeed).mul(0.25).add(splashVelocity.mul(1.2)));
                const scale = scaleBuffer.element(splashIndex);
                const size = sizeBuffer.element(splashIndex);
                size.assign(hitDot.mul(hitSpeed).add(hitDot).add(splashIndex.sin().add(2)).div(duration).mul(0.5))
                scale.assign(0);

                const age = ageBuffer.element(splashIndex);
                age.assign(0);

            } )().compute( 1 );

            const computeSplashes = computeUpdate().compute( splashCount );

            splashMaterial.color = store.env.fog.fog.color;
            splashMaterial.depthTest = true;
            splashMaterial.depthWrite = false;

            splashMaterial.positionNode = positionBuffer.toAttribute();

            splashMaterial.rotationNode = sizeBuffer.toAttribute().mul(99).add(time.sin().mul(0.1));
            splashMaterial.scaleNode = scaleBuffer.toAttribute();

            const particles = new Sprite( splashMaterial );
            particles.frustumCulled = false;
            particles.castShadow = false;
            particles.receiveShadow = false;
            particles.count = splashCount;
            console.log("Splash Particle count", splashCount)
            scene.add( particles );
            visuals.splashes = particles;
            particles.visible = visuals.visible;

        //    splashPositionAttribute.addUpdateRange(0, splashCount)

            let lastIndex = 0;

            let lingerChance = 0;

            function splashWater(e) {
                /*
                splashPosition.value.copy( e.pos );
                splashVelocity.value.copy( e.velocity );
                splashNormal.value.copy( e.normal )
                splashIndex.value = lastIndex;
                hitDot.value = e.hitDot;
                lastIndex++;
                if (lastIndex > splashCount) {
                    lastIndex = 0;
                }
                renderer.compute( applySplash );
*/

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

                let camera = ThreeAPI.getCamera();
                if (camera) {
                    let x= Math.floor(camera.position.x / TILE_SIZE);
                    let z = Math.floor(camera.position.z / TILE_SIZE);
                    camPos.x = x*TILE_SIZE;
                    camPos.z = -z*TILE_SIZE;
                }

                renderer.compute( computeSplashes );
                if (Math.random() < (tpf.value * 4)) {
                    renderer.compute( computeClearSplashes )
                }
            }

            ThreeAPI.addPostrenderCallback(update);

        }

        setupSplashes()

    }

}


export {
    Ocean,
    setOceanDoc
}