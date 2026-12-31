
import {getConfigs, loadImageAsset} from "../../../application/utils/DataUtils.js";
import {assetFileUrl} from "../../../application/utils/LoaderUtils.js";
import {CanvasTexture, Mesh, Object3D, Vector3} from "../../../../../libs/three/Three.Core.js";

import {floor, Fn, If, instancedArray, instanceIndex, max, positionGeometry, positionLocal, time, transformNormalToView, varyingProperty, vec3, vec4} from "../../../../../libs/three/Three.TSL.js";
import {jsonAsset, loadAsset, loadAssetMaterial} from "../../../application/utils/AssetUtils.js";
import {GROUND_TILES, loadGroundAtlas} from "./GroundAtlas.js";
import {renderConfig} from "../RenderConfig.js";
import {
    datasetList, getTerrainInstances, instanceAt, isTerrainGridSource, setDatasetExtents,
    setTerrainDataset, setTerrainDatasets, setTerrainGridSource, setTerrainInstances, toTerrainLocal, worldToTerrainLocal
} from "./TerrainInstances.js";
import {
    datasetInfoAt, layoutPages, loadPinnedPages, pageGroundAt, pageGroundLocal, pageHeightLocal,
    setPageSource, streamPages, updateGroundPages, updateHeightPages
} from "./TerrainPages.js";
import {GROUND_RATIO, chunkFolder, groundChunkFolder} from "./TerrainChunks.js";
import {createHeightGrid, layoutHeights, streamHeights, whenDetailed} from "./TerrainStreaming.js";
import {currentScope, waitInScope} from "../../../application/load/LoadTracker.js";
import {setTerrainPhysics, terrainPhysicsProbe} from "./TerrainPhysics.js";
import {Box3, DynamicDrawUsage, FrontSide, InstancedMesh, OneMinusSrcColorFactor} from "three";
import {min, normalLocal, texture, uniform, vec2} from "three/tsl";
import "../../../application/event/evt.js";
import {aaBoxTestVisibility, borrowBox} from "../../../application/utils/ModelUtils.js";
import * as TerrainFunctions from "./TerrainFunctions.js";
import {MeshLambertNodeMaterial} from "../../../../../libs/three/materials/nodes/NodeMaterials.js";
import Color4 from "../../../../../libs/three/renderers/common/Color4.js";
import {getGroundDataAt} from "./TerrainFunctions.js";


let groundDataCanvas = document.createElement('canvas');
const terrainParams = {}
let terrainScale = new Vector3(1, 1, 1);
terrainParams.tx_width = null;
terrainParams.groundTxWidth  = null
terrainParams.unitScale = 1;
terrainParams.minHeight = 0;
terrainParams.maxHeight = 1;

let heightArray = null;    // dataset 0's grid of stored heights (world - HEIGHT_MIN): what the terrain tool edits
let loadedWorldHeights = null; // the grid as loaded, so saving writes untouched texels back bit for bit
let groundDataArray = null;
let terrainGeometry;
let terrainMaterial;
let tilesMaterial;
let tile32mesh;
let shadowMesh;
let terrainMesh;
// m between the vertices of the centre tiles: the height spacing of the terrain under the camera (each ring 3x more).
let VERTEX_SPACING = 10;
// m: the ground tile textures repeat on this scale, whatever the height spacing of the terrain.
const GROUND_TEXTURE_UNIT = 10;
// Per dataset: { id, width, height, spacing, extent } from its world:TerrainHeights descriptor.
let datasetParams = [];

const GEO_SEGS_XY = 64;
let SECTIONS_XY;

const factorR = 0.1;
const factorG = 1;
const factorB = 10;

// Heights: the terrain stores world - HEIGHT_MIN on the CPU (physics, the terrain tool). HEIGHT_DIFF is the range the
// old RGB height texture held; the ambient occlusion and shoreline below were tuned on its channel steps.
const HEIGHT_MIN = -200;
const clrRng = 255;
const HEIGHT_DIFF = clrRng*factorR+clrRng*factorG+clrRng*factorB
const HEIGHT_MAX = HEIGHT_DIFF+HEIGHT_MIN;

/** TSL: a height (m) in units of the old height texture's B channel step (255 * factorB m) above HEIGHT_MIN. */
function encodedHeight(h) {
    return h.sub(HEIGHT_MIN).div(clrRng * factorB);
}

// Ground detail layers repeat every this many metres (900 and 7900 times across the 20 480 m main island).
const DETAIL_PERIOD = 20480 / 900;
const CRACKS_PERIOD = 20480 / 7900;
// Fragment normals: three height lookups this many height samples around the fragment; heights count this share of
// their metres (the slope the old height texture gave on the 10 m main island, softer than the true one).
const NORMAL_SHIFT_SAMPLES = 0.35;
const NORMAL_HEIGHT_SCALE = 0.2625;


// Live tile rings: config_render terrainLod (read when the terrain is created).
let centerSize = renderConfig.terrainLod.centerSize;
let lodLayers = renderConfig.terrainLod.layers;
const gridOffsets = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]
const layerScale = [1, 3, 9, 27, 81, 243]
let tempPoint = new Vector3();

const dummy = new Object3D();
const camPos = new Vector3();

const tilePosition = uniform( new Vector3() );
const tileScale = uniform( new Vector3() );
const tileIndex = uniform(0)
const ONE = uniform(1);
const ZERO = uniform(0);
const HALF_TILE_SIZE = uniform(GEO_SEGS_XY / 2);
const worldBox = new Box3();
const CAMERA_POS = uniform(new Vector3()).setName('CAMERA_POS');
const camLookPoint = new Vector3();
const WORLD_BOX_MAX = uniform(worldBox.max).setName('WORLD_BOX_MAX');


// Ground map (biome R, vegetation G, paved B; 2 texels per height texel): image data, context and texture.

let heightGrids = [];       // per dataset: its HeightGrid when streamed from chunk files
const FOCUS_RADIUS = 300;  // m around them: past the reach of a physics probe (TerrainPhysics)
let focusPositions = [];    // where height detail is needed first (setTerrainFocus)
let heightViews = [];       // per dataset: its grid of stored heights
let groundViews = [];       // per dataset: its ground map RGBA bytes
const instanceLocalPos = new Vector3();

let groundImageData = null;
let groundContext = null;

/** World positions ({x, z}) whose height detail loads first, e.g. where the scenario's pieces stand. Before loading. */
function setTerrainFocus(positions) {
    focusPositions = positions;
}

function getWorldBoxMax() {
    return WORLD_BOX_MAX;
}

/** TSL: the ground map RGBA (R biome, G vegetation, B paved) at a world x / z, from the ground pages. */
function terrainGroundAtNode(worldX, worldZ) {
    const local = worldToTerrainLocal(worldX, worldZ);
    return pageGroundLocal(local.x, local.y, local.z, 0);
}

/**
 * World terrain height (m) at a world x / z, from the height pages (TSL; for shaders that need the ground under them,
 * such as the ocean's water depth). Bilinear between the height samples of the instance there.
 */
function terrainHeightAtNode(worldX, worldZ) {
    const local = worldToTerrainLocal(worldX, worldZ);
    return pageHeightLocal(local.x, local.y, local.z, 0);
}

function customOceanUv() {

    const tileSize = ZERO.add(GROUND_TEXTURE_UNIT);
    const tileFraction = tileSize.div(GROUND_TILES).mul(4);

    const pxScale = ONE.div(4096).mul(4)

    const scalePxInverse = tileFraction.mul(4);
    const modBy = tileFraction;
    const scaleDiv = GROUND_TILES.add(2.2)
    const scaleTile = GROUND_TILES.mul(0.55)
    const vPosition = varyingProperty( 'vec3', 'v_positionFinal' );
    const vFoam = varyingProperty( 'float', 'foam' );

    const posx = vPosition.x //.sub(positionWorld.x)
    const posy = vPosition.y //.sub(positionWorld.z)
    const offsetX = time.mul(0.3).add(posx.add(posy.mul(0.01)).mul(0.02)).sin().sub(0.5)
    const offsetY = time.mul(0.5).add(posy.add(posx.mul(0.01)).mul(0.02)).cos().sub(0.5)
    const timeSin = offsetX.add(offsetY).mul(0.5);

    const foam = vFoam.add(timeSin);

    const posXLoc = vPosition.x;
    const posZLoc = vPosition.y.mul(-1);

    const txXy = vec2(posXLoc.div(scalePxInverse).mod(modBy).div(scaleDiv).add(pxScale), posZLoc.div(scalePxInverse).mod(modBy).div(scaleDiv)).div(scaleTile).add(pxScale);

    const rgbSum = encodedHeight(terrainHeightAtNode(posXLoc, posZLoc));
  //  const shoreline =  max(0, min(1, height.pow(4)));
    const shoreline = max(0, floor(rgbSum.mul(99).add(foam)));
//
//    const terrainRGBA = terrainTx.sample(globalUV);

   //  If( height > 1.5).discard()

    const offsetXSum = min(shoreline, 7);

    const uvOffsetted = vec2(txXy.x.add(offsetXSum.div(GROUND_TILES)), txXy.y.add(ONE.sub(ONE.div(GROUND_TILES))));

    return uvOffsetted // .add(addUv) // globalUV // .mul(elevXYZA.x.div(244));
}
function customTerrainUv() {

    const tileSize = ZERO.add(GROUND_TEXTURE_UNIT);

    const scaleFactor = 4;

    const resFactor = 4;

    const tileFraction = tileSize.div(GROUND_TILES).mul(scaleFactor) // .div(resFactor);
    const pxScale = ONE.div(4096).mul(scaleFactor).div(resFactor)
    const scalePxInverse = tileFraction.mul(scaleFactor).div(resFactor);

    const modBy = tileFraction;
    const scaleDiv = GROUND_TILES.add(2.2)
    const scaleTile = GROUND_TILES.mul(0.55)
    const posXLoc = positionLocal.x;
    const posZLoc = positionLocal.z;

    const txXy = vec2(posXLoc.div(scalePxInverse).mod(modBy).div(scaleDiv).add(pxScale), posZLoc.div(scalePxInverse).mod(modBy).div(scaleDiv)).div(scaleTile).add(pxScale);


    const terrainRGBA = terrainGroundAtNode(positionLocal.x, positionLocal.z);

    const biomeRowIndex = floor(terrainRGBA.r.div(0.5)).mul(3);

    const civIndex = floor(terrainRGBA.b.mul(GROUND_TILES).mul(0.99));
    const civRowAdd = min(1, civIndex);

    const blockByCiv = ONE.sub(civRowAdd)

    const vegetationIndex = floor(terrainRGBA.g.mul(GROUND_TILES).mul(0.99)).mul(blockByCiv);
    const vegRowAdd = min(1, vegetationIndex);
    const blockByVeg = ONE.sub(vegRowAdd);

    const vNormal = customTerrainVnormal()
    normalLocal.assign(vNormal);
 //   const modulate = positionLocal.x.add(positionLocal.z.mul(0.8)).mul(0.05).sin().add(1).mul(0.02)
    const slope = min(0.99, max(0, ONE.sub(vNormal.y.pow(4)))) // .add(modulate)));

    const slopeIndex = floor(slope.mul(GROUND_TILES)).mul(blockByCiv).mul(blockByVeg);
    const offsetRow = biomeRowIndex.add(vegRowAdd).add(civRowAdd.mul(2));
    const offsetXSum = slopeIndex.add(civIndex).add(vegetationIndex);

    const uvOffsetted = vec2(txXy.x.add(offsetXSum.div(GROUND_TILES)), txXy.y.add(offsetRow.div(GROUND_TILES)));

    return uvOffsetted // .add(addUv) // globalUV // .mul(elevXYZA.x.div(244));
}

function customTerrainVnormal() {
    const local = worldToTerrainLocal(positionLocal.x, positionLocal.z);
    const ds = local.z;
    const e = datasetInfoAt(ds).x.mul(NORMAL_SHIFT_SAMPLES); // m
    const h0 = pageHeightLocal(local.x.add(e), local.y.add(e), ds).mul(NORMAL_HEIGHT_SCALE);
    const h1 = pageHeightLocal(local.x.sub(e), local.y.add(e), ds).mul(NORMAL_HEIGHT_SCALE);
    const h2 = pageHeightLocal(local.x.add(e), local.y.sub(e), ds).mul(NORMAL_HEIGHT_SCALE);

    const point0 = vec3(e, h0, e);
    const point1 = vec3(e.negate(), h1, e);
    const point2 = vec3(e, h2, e.negate());

    const tangent = point2.sub(point0);
    const biTangent = point1.sub(point0);
    return tangent.cross(biTangent).normalize();
}

class ComputeTerrain {

    constructor(store, onReadyCB) {
        centerSize = renderConfig.terrainLod.centerSize;
        lodLayers = renderConfig.terrainLod.layers;

   //     return;

        let positionBuffer;
        let scaleBuffer;
        let renderer = store.renderer;
        const gridCenter = uniform(camPos, 'vec3');
        let tileGeo;

        const applyTileUpdate = Fn( () => {

            const position = positionBuffer.element( tileIndex );
            position.assign(tilePosition);
            const scale = scaleBuffer.element( tileIndex );
            scale.assign(tileScale)

        } )().compute( 1 );

        function updateTile(dummy, index) {
            tilePosition.value.copy( dummy.position );
            tileScale.value.copy( dummy.scale );
            tileIndex.value = index;
            renderer.compute( applyTileUpdate );
        }

        const tileDimensions = [];

        function setTileDimensions(tileIndex, obj3d) {

            if (!tileDimensions[tileIndex]) {
                tileDimensions[tileIndex] = new Object3D();
            }

            let tileLastPos = tileDimensions[tileIndex].position;
            let hasUpdate = false;

            if (obj3d.position.x !== tileLastPos.x || obj3d.position.z !== tileLastPos.z) {
                hasUpdate = true;
            } else {
                let tileLastScale = tileDimensions[tileIndex].scale;
                if (obj3d.scale.x !== tileLastScale.x || obj3d.scale.z !== tileLastScale.z) {
                    hasUpdate = true;
                }
            }

            if (hasUpdate) {
                tileDimensions[tileIndex].position.copy(obj3d.position);
                tileDimensions[tileIndex].scale.copy(obj3d.scale);
                obj3d.updateMatrix();
                tile32mesh.setMatrixAt(tileIndex, obj3d.matrix);
                updateTile(obj3d, tileIndex);
            }

            return hasUpdate;

        }

        function update(){

            let camera = ThreeAPI.getCamera();
            if (camera) {

                camLookPoint.set(0, 0, -(VERTEX_SPACING*centerSize*0.8));
                camLookPoint.applyQuaternion(camera.quaternion);
                camLookPoint.add(camera.position);

                // The centre tiles take the height spacing of the terrain under the look point.
                const under = datasetParams[instanceAt(camLookPoint).dataset] || datasetParams[0];
                if (under) VERTEX_SPACING = under.spacing;
                const scaleFactor = centerSize*VERTEX_SPACING;

                let x= Math.floor(camLookPoint.x / VERTEX_SPACING) * VERTEX_SPACING;
                let z = Math.floor(camLookPoint.z / VERTEX_SPACING) * VERTEX_SPACING;

                dummy.position.set(x, HEIGHT_MIN, z);
                dummy.scale.set(VERTEX_SPACING, 1, VERTEX_SPACING);


                let tileCount = 0;

                let hasUpdate = setTileDimensions(tileCount, dummy);

                if (hasUpdate) {
                    shadowMesh.position.copy(dummy.position)
                    shadowMesh.scale.copy(dummy.scale)
                //    shadowMesh.updateMatrixWorld();
                }

                tileCount++

                for (let l = 0; l < lodLayers; l++) {
                    let lodLayer = l;
                    for (let i = 0; i < gridOffsets.length; i++) {
                        let lodScale = layerScale[lodLayer];

                        let tileX = x;
                        let tileZ = z;

                        if (lodScale !== 1) {
                            tileX = Math.floor(camLookPoint.x / (VERTEX_SPACING*lodScale)) * (VERTEX_SPACING*lodScale);
                            tileZ = Math.floor(camLookPoint.z / (VERTEX_SPACING*lodScale)) * (VERTEX_SPACING*lodScale);
                        }

                        let tx = tileX + scaleFactor*gridOffsets[i][0]*lodScale;
                        let tz = tileZ + scaleFactor*gridOffsets[i][1]*lodScale

                        dummy.position.set(tx, HEIGHT_MIN, tz);
                        dummy.scale.set(VERTEX_SPACING*lodScale, 1, VERTEX_SPACING*lodScale);

                        let visible = aaBoxTestVisibility(dummy.position, dummy.scale.x*centerSize, HEIGHT_MAX, dummy.scale.z*centerSize)

                        if (visible) {
                        /*
                            let tileBox = borrowBox();
                            let intersects = worldBox.intersectsBox(tileBox);
                            if (intersects) {

                         */
                                let update = setTileDimensions(tileCount, dummy);
                                tileCount++
                                if (update) {
                                    hasUpdate = true;
                                }
                         //   }

                        }
                    }
                }

                if (camPos.x !== x*VERTEX_SPACING || camPos.z !== z*VERTEX_SPACING) {
                    camPos.x = x*VERTEX_SPACING;
                    camPos.z = z*VERTEX_SPACING;
                    CAMERA_POS.value.copy(camPos);
                }

                // Height and ground pages follow the camera.
                streamPages(camera.position, getTerrainInstances(), performance.now() / 1000);
                streamHeights(camera.position);
                // Collision chunks around the camera too (pieces parked in view probe nothing themselves).
                terrainPhysicsProbe(camera.position);

                // Draw only the slots filled this frame. The visible tiles are packed into slots 0..tileCount-1;
                // the slots after them keep the last tile written there, so drawing all of them leaves stale
                // (usually coarse-LOD) sections behind when fewer tiles are visible. InstancedMesh draws mesh.count
                // instances (a geometry has no count of its own); set it every frame, not only when a slot moved.
                if (tile32mesh.count !== tileCount) {
                    tile32mesh.count = tileCount;
                }

            }
        }




        let tileCount = 0;

        function setupTerrain(tiles32geo) {

            // Dataset 0 is the terrain the CPU-side parameters describe (the terrain tool's dataset, the fog scale).
            const first = datasetParams[0];
            SECTIONS_XY = (first.width - 1) / GEO_SEGS_XY;
            worldBox.min.set(0, HEIGHT_MIN, 0);
            worldBox.max.set((first.width - 1) * first.spacing, HEIGHT_MAX, (first.height - 1) * first.spacing);
            terrainParams.unitScale = first.spacing;
            terrainParams.tx_width = first.width;
            terrainParams.groundTxWidth = first.width * GROUND_RATIO; // dataset 0's ground map
            terrainParams.minHeight = HEIGHT_MIN;
            terrainParams.maxHeight = HEIGHT_MAX;
            tileCount = 1;

            for (let l = 0; l < lodLayers; l++) {
                for (let i = 0; i < gridOffsets.length; i++) {
                    tileCount++
                }
            }

            tileGeo = tiles32geo.scene.children[0].geometry;
        //    tileGeo.computeVertexNormals();
            console.log("Setup Terrain geo:", SECTIONS_XY, tileGeo)

            function matLoaded(mat) {
                console.log("Loaded Mat ", mat);

                tilesMaterial = mat.material //new MeshStandardNodeMaterial();


                const detailTx = texture(terrainDetailTx);
                const cracksTx = texture(terrainCracksTx);


                const nmTx = texture(tilesMaterial.normalMap);
                console.log("nmTx", nmTx, tilesMaterial.normalMap)
                tilesMaterial.normalMap = null;
/*
                tilesMaterial.metalnessMap = null;
                tilesMaterial.roughnessMap = null;
                tilesMaterial.metalness = 0;
                tilesMaterial.roughness = 0.4
                tilesMaterial.envMapIntensity = 0.0
*/
                tilesMaterial.side = FrontSide;
                positionBuffer = instancedArray( tileCount, 'vec3' );
                scaleBuffer = instancedArray( tileCount, 'vec3' );
                //    tilesMaterial.positionNode = positionBuffer.toAttribute();
                //    tilesMaterial.scaleNode = scaleBuffer.toAttribute();



                // r188: on an InstancedMesh, positionLocal inside positionNode is already transformed by the
                // instance matrix. Read the raw tile-grid vertex (positionGeometry) and apply the tile transform
                // from the position/scale buffers here instead; the result is the final position.
                tilesMaterial.positionNode = Fn( () => {
                    const scale = scaleBuffer.element(instanceIndex);
                    const gridPos = floor(positionGeometry);
                    const localPos = gridPos.mul(scale);
                    const tileCenterPos = positionBuffer.element(instanceIndex);
                    const worldX = localPos.x.add(tileCenterPos.x);
                    const worldZ = localPos.z.add(tileCenterPos.z);
                    // The terrain instance under the vertex and its height there (pages, bilinear between samples).
                    const local = worldToTerrainLocal(worldX, worldZ);
                    return vec3(worldX, pageHeightLocal(local.x, local.y, local.z, 0), worldZ);
                } )();

                function detailsLayer() {
                    return detailTx.sample(vec2(positionLocal.x, positionLocal.z).div(DETAIL_PERIOD).mod(1))
                }
                function cracksLayer() {
                    return cracksTx.sample(vec2(positionLocal.x, positionLocal.z).div(CRACKS_PERIOD).mod(1))
                }

                tilesMaterial.aoNode = Fn( () => {
                    const rgbSum = encodedHeight(terrainHeightAtNode(positionLocal.x, positionLocal.z));
                    const height = rgbSum.mul(11);
                    const shoreline =  max(0, min(1, height.pow(4)));

                    const cracks = detailsLayer().mul(0.5).add(0.5)
                    const detail = cracksLayer() .mul(0.8).add(0.2)
                    const shoreColor = vec3(shoreline)
                    return shoreColor.mul(detail.add(cracks))
                })();

                //    tilesMaterial.colorNode = detailTx.sample(terrainGlobalUv().mul(450).mod(1)).mul(0.2)

                tilesMaterial.normalNode = Fn( () => {
                    const nmSample = nmTx.sample(customTerrainUv())
                    const txNormal = vec3(nmSample.x, nmSample.y , nmSample.z).mul(2).sub(1)//.add(txNormal).normalize()); // vec3(txNormal.x, txNormal.z, txNormal.y) // transformNormalToView(vec3(txNormal.x, txNormal.z, txNormal.y));
                    return txNormal.mul(0.6).add(transformNormalToView(normalLocal)).normalize()  // transformNormalToView(txNormal) // .mul(0.8).normalize()
                //    return transformNormalToView(normalLocal) // .add(transformNormalToView(txNormal).mul(0.8)).normalize() // .add(txNormal).normalize()).mul(cracks).mul(detail);
                } )();

            //    tilesMaterial.colorNode =  vec3(ZERO.add(instanceIndex).mul(0.02).mod(1),0 , ZERO.add(instanceIndex).mul(0.11).mod(1));





                tile32mesh = new InstancedMesh( tileGeo, tilesMaterial, Math.floor(tileCount) );
                tile32mesh.instanceMatrix.setUsage( DynamicDrawUsage );
                tile32mesh.frustumCulled = false;

                tile32mesh.castShadow = false;
                tile32mesh.receiveShadow = false;

                heightArray = heightViews[0];

                // Terrain collision: heightfield chunks around the physics probes (TerrainPhysics, set in groundsLoaded).


                function setupShadowTerrain(shadowGeo) {

                    let shadowMaterial = new MeshLambertNodeMaterial();
                    shadowMaterial.positionNode = Fn( () => {
                        const scale = scaleBuffer.element(instanceIndex);
                        const localPos = floor(positionLocal).mul(scale);
                        const farness = positionLocal.x.abs().add(positionLocal.z.abs()).mul(0.005);
                        const tileCenterPos = positionBuffer.element(instanceIndex);
                        const local = worldToTerrainLocal(localPos.x.add(tileCenterPos.x), localPos.z.add(tileCenterPos.z));
                        // The mesh sits at the centre tile's y (HEIGHT_MIN): heights relative to that.
                        const height = pageHeightLocal(local.x, local.y, local.z, 0).sub(HEIGHT_MIN).add(0.05);
                        return vec3(floor(positionLocal.x), height.add(farness), floor(positionLocal.z));
                    } )();

                    shadowMaterial.normalNode = transformNormalToView(vec3(0, 1, 0))

                    let geo = shadowGeo.scene.children[0].geometry;
                    shadowMesh = new Mesh( geo, shadowMaterial);
                    shadowMesh.frustumCulled = false;
                    shadowMesh.castShadow = false;
                    shadowMesh.receiveShadow = true;
                //    shadowMesh.matrixWorldAutoUpdate = false;
                    shadowMaterial.fog = false;
                    shadowMaterial.flatShading = true;
                    shadowMaterial.depthWrite = false;
                    shadowMaterial.lights = true;
                    shadowMaterial.transparent = true;
/*
                    shadowMaterial.blending = CustomBlending;
                    shadowMaterial.blendEquation = MultiplyOperation;
                    shadowMaterial.blendDst = DstAlphaFactor;
                //    shadowMaterial.blendDstAlpha= OneMinusDstColorFactor;
                 //   shadowMaterial.blendEquationAlpha= MultiplyOperation;
                    shadowMaterial.blendSrc = OneMinusSrcColorFactor;
*/
                //    shadowMaterial.color = new Color4(0.9, 0.9, 0.9, 1)
                    shadowMaterial.colorNode = vec4(0.9, 0.9, 0.9, ONE.sub(positionLocal.x.abs().div(68).pow(1.8).add(positionLocal.z.abs().div(68).pow(1.8))).mul(0.3));
                //    shadowMaterial.alphaNode = ;
                    shadowMaterial.opacity = 0.75;

                    console.log("Shadow Material ", shadowMaterial);

                    ThreeAPI.addToScene(shadowMesh);

                    ThreeAPI.addPostrenderCallback(update);

                    onReadyCB();
                }

                //    ThreeAPI.addToScene(terrainMesh);
                //   setupShadowTerrain(new PlaneGeometry(100, 100, 100, 100);)
              loadAsset('unit_grid_128', 'glb', setupShadowTerrain)
                ThreeAPI.addToScene(tile32mesh);

            }

            loadGroundAtlas((atlas) => loadAssetMaterial(atlas.terrainMaterial, matLoaded))

        }

        let terrainDetailTx;
        let terrainCracksTx;

        // Heights: each dataset's world:TerrainHeights descriptor, then its heights into the page pool (TerrainPages):
        // from its chunk files where the descriptor has them, else (and in the terrain tool, which edits the grid) from
        // the whole .r32 grid, cut into pages here. The CPU keeps each dataset's full grid of stored heights
        // (world - HEIGHT_MIN) for terrainAt and the physics heightfields. Then the ground maps.
        function loadHeights() {
            const list = datasetList();
            const descs = [];
            let pending = list.length;
            list.forEach(function(entry, d) {
                let descDone = false;
                jsonAsset(entry.heights, function(desc) {
                    if (descDone) return; // jsonAsset calls again when the doc changes on disk
                    descDone = true;
                    descs[d] = desc;
                    if (--pending === 0) descriptorsLoaded(list, descs);
                });
            });
        }

        function descriptorsLoaded(list, descs) {
            datasetParams = descs.map(function(desc) {
                const spacing = desc.spacing || 10;
                return { id: desc.id, width: desc.width, height: desc.height, spacing, extent: desc.width * spacing };
            });
            layoutPages(datasetParams);
            setDatasetExtents(datasetParams.map((p) => p.extent));
            layoutHeights(datasetParams, getTerrainInstances());
            heightGrids = [];
            heightViews = [];
            loadedWorldHeights = null;
            let pending = descs.length;
            function datasetDone() {
                if (--pending === 0) loadGrounds(list);
            }
            descs.forEach(function(desc, d) {
                const p = datasetParams[d];
                // The game starts from a coarse level of the chunk files and streams the detail in (TerrainStreaming); the
                // terrain tool reads the .r32 it edits.
                const url = desc.chunks && !isTerrainGridSource() ? heightFileUrl(desc.heights) : null;
                if (url) {
                    const scope = currentScope();
                    heightGrids[d] = createHeightGrid(d, chunkFolder(url), HEIGHT_MIN);
                    heightViews[d] = heightGrids[d].data; // the same array throughout: the detail is written into it
                    heightGrids[d].loadCoarse(scope).then(waitInScope('coarse heights', datasetDone));
                    return;
                }
                loadAsset(desc.heights, 'r32', function(buffer) {
                    const world = new Float32Array(buffer);
                    const texels = p.width * p.height;
                    const fits = world.length === texels;
                    if (!fits) {
                        console.error("Terrain heights:", desc.id, "has", world.length, "values, not", p.width, "x", p.height, "- loaded as sea");
                    }
                    const stored = new Float32Array(texels);
                    for (let i = 0; i < texels; i++) {
                        stored[i] = (fits ? (world[i] || 0) : 0) - HEIGHT_MIN;
                    }
                    if (d === 0 && fits) loadedWorldHeights = world;
                    heightViews[d] = stored;
                    datasetDone();
                });
            });
            whenDetailed(focusPositions, FOCUS_RADIUS, function() {}); // starts them now, next to the coarse level
        }

        function heightSource(d) {
            const grid = heightGrids[d];
            return grid ? { heightGrid: grid, heightsFolder: grid.folder } : { heights: heightViews[d], heightOffset: HEIGHT_MIN };
        }

        // Ground maps, one per dataset.
        // The game streams a ground map from its chunk files (world:Terrain groundChunks); the terrain tool, and a map
        // without chunk files, loads the whole image.
        function loadGrounds(list) {
            const images = [];
            let pending = list.length;
            list.forEach(function(entry, d) {
                const folder = entry.groundChunks && !isTerrainGridSource() ? groundFolderUrl(entry.ground) : null;
                if (folder) {
                    images[d] = { folder };
                    if (--pending === 0) groundsLoaded(images);
                    return;
                }
                loadImageAsset(entry.ground, function(img) {
                    if (images[d]) return;
                    images[d] = img;
                    if (--pending === 0) groundsLoaded(images);
                });
            });
        }

        // Each dataset's ground: streamed from its chunk folder, or its whole map at GROUND_RATIO texels per height cell
        // (a map of another size is scaled to that), kept as RGBA bytes for groundAt and cut into the ground pages.
        // Dataset 0's canvas stays in the terrain tool, which edits and saves it. The heights pages are cut from the
        // CPU grids. Then the pinned pages load, the physics chunks get their source and the terrain is built.
        function groundsLoaded(images) {
            groundViews = [];
            images.forEach(function(img, d) {
                if (img.folder) {
                    groundViews[d] = null;
                    setPageSource(d, { ...heightSource(d), groundFolder: img.folder });
                    return;
                }
                const p = datasetParams[d];
                const w = p.width * GROUND_RATIO, h = p.height * GROUND_RATIO;
                if (img.width !== w || img.height !== h) {
                    console.warn("Terrain ground map of", p.id, "is", img.width, "x", img.height, "- scaled to", w, "x", h);
                }
                const canvas = d === 0 ? groundDataCanvas : document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.imageSmoothingEnabled = false; // the channels are indices: no blending when scaled
                ctx.drawImage(img, 0, 0, w, h);
                const data = ctx.getImageData(0, 0, w, h);
                groundViews[d] = data.data;
                if (d === 0) {
                    groundContext = ctx;
                    groundImageData = data;
                    groundDataArray = data.data;
                } else {
                    canvas.width = canvas.height = 1;
                }
                setPageSource(d, { ...heightSource(d), ground: data.data, groundWidth: w, groundHeight: h });
            });
            if (!isTerrainGridSource()) {
                // The game does not edit the ground: only the bytes are kept.
                groundDataCanvas.width = groundDataCanvas.height = 1;
                groundContext = null;
            }
            setTerrainPhysics(datasetParams, heightViews, getTerrainInstances(), HEIGHT_MIN, HEIGHT_MAX);
            loadPinnedPages(function() {
                loadAsset('unit_grid_64', 'glb', setupTerrain)
            });
        }


        function cracksLoaded(img) {
            terrainCracksTx = new CanvasTexture(img);
        //    terrainCracksTx.generateMipmaps = false;
            loadHeights();
        }

        function detailLoaded(img) {
            terrainDetailTx = new CanvasTexture(img);
        //    terrainDetailTx.generateMipmaps = false;
            loadImageAsset('crackstile', cracksLoaded)
        }

        loadImageAsset('fract', detailLoaded)

        //    loadImageAsset('heightmap_test', tx1Loaded)
    }

}


/** Full URL of a height grid file (.r32) from the content index; its chunk folder sits next to it. */
function heightFileUrl(heightsId) {
    const files = getConfigs().files['r32'];
    const cfg = files && files[heightsId];
    return cfg ? assetFileUrl(cfg.url) : null;
}

/** URL of a ground map's chunk folder (next to its PNG, from the content index), or null. */
function groundFolderUrl(groundId) {
    const files = getConfigs().files['png'];
    const cfg = files && files[groundId];
    return cfg ? groundChunkFolder(assetFileUrl(cfg.url)) : null;
}

/** The CPU height array: of one dataset when given its index, else of all of them (one dataset: the same). */
function getHeightmapData(dataset) {
    if (dataset !== undefined && heightViews[dataset]) {
        return heightViews[dataset];
    }
    return heightArray;
}

function getGroundDataArray() {
    return groundDataArray;
}

// ---------------------------------------------------------------------------------------------- editing
//
// heightArray holds dataset 0's stored heights (world - HEIGHT_MIN), texel (x, z) at local (x, z) * spacing, index
// z * side + x. terrainAt and physics read it; the terrain draws from the height pages. An edit changes heightArray and
// commits a region: the pages that read it are cut again from the grid.

/**
 * Commit heightArray changes in the texel rectangle [x0..x1] x [z0..z1] to the height pages (only the pages that read
 * those texels are cut again and uploaded). Returns false if the terrain has not loaded.
 */
function commitTerrainHeights(x0, z0, x1, z1) {
    if (heightArray === null || !tile32mesh) {
        return false;
    }
    const side = terrainParams.tx_width;
    x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(side - 1, Math.ceil(x1)); z1 = Math.min(side - 1, Math.ceil(z1));
    if (x1 >= x0 && z1 >= z0) {
        updateHeightPages(0, x0, z0, x1, z1);
    }
    return true;
}

/**
 * World heights (m) as a new Float32Array, for saving the height grid (world:TerrainHeights). A texel whose stored
 * height still matches the loaded value is written as loaded: converting world -> stored -> world in Float32 can
 * move a value by one ulp, which would otherwise touch every texel on each save.
 */
function exportTerrainHeights() {
    if (heightArray === null) {
        return null;
    }
    const out = new Float32Array(heightArray.length);
    for (let i = 0; i < heightArray.length; i++) {
        const loaded = loadedWorldHeights ? loadedWorldHeights[i] : undefined;
        if (loaded !== undefined && heightArray[i] === Math.fround(loaded - HEIGHT_MIN)) {
            out[i] = loaded;
        } else {
            out[i] = heightArray[i] + HEIGHT_MIN;
        }
    }
    return out;
}

/**
 * Commit ground map changes (groundDataArray, RGBA bytes) in the texel rectangle [x0..x1] x [z0..z1] to the ground map
 * canvas (what the terrain tool saves) and to the ground pages that read those texels.
 */
function commitGroundData(x0, z0, x1, z1) {
    if (groundImageData === null) {
        return false;
    }
    const side = groundImageData.width;
    x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(side - 1, Math.ceil(x1)); z1 = Math.min(groundImageData.height - 1, Math.ceil(z1));
    if (x1 >= x0 && z1 >= z0) {
        if (groundContext) groundContext.putImageData(groundImageData, 0, 0, x0, z0, x1 - x0 + 1, z1 - z0 + 1);
        updateGroundPages(0, x0, z0, x1, z1);
    }
    return true;
}

/** What a terrain editor needs, or null before the terrain has loaded. */
function getTerrainEditAccess() {
    if (heightArray === null || !tile32mesh) {
        return null;
    }
    return {
        heights: heightArray,
        side: terrainParams.tx_width,
        unitScale: terrainParams.unitScale,
        heightOffset: HEIGHT_MIN,       // world height = stored height + heightOffset
        maxStoredHeight: HEIGHT_DIFF,
        commit: commitTerrainHeights,
        heightsDoc: datasetList()[0].heights,        // world:TerrainHeights descriptor of the height grid
        ground: groundImageData === null ? null : {
            data: groundDataArray,          // RGBA bytes: R biome, G vegetation, B paved, A unused (255)
            side: groundImageData.width,
            texelSize: terrainParams.unitScale / 2, // m per ground texel (groundAt reads the map at twice the height resolution)
            // World x (and z) where ground texel 0 starts, as the terrain shader samples the map: the ground pages add
            // 1/4096 to u (half a height texel, so heights sample their texel centres), which on the 4096 ground map is
            // a whole texel - texel i covers [(i - 1), i] * texelSize. groundAt reads the same texel.
            origin: -terrainParams.unitScale / 2,
            commit: commitGroundData,
            canvas: groundDataCanvas,       // the ground map as edited (export with canvas.toBlob)
            file: datasetList()[0].ground
        },
        exportHeights: exportTerrainHeights,
        meshes: { terrain: tile32mesh, shadow: shadowMesh }
    };
}

function getTerrainParams() {
    return terrainParams;
}

function terrainAt(pos, normalStore) {
    if (heightArray === null)  {
        return pos.y;
    }
    const dataset = toTerrainLocal(pos, instanceLocalPos);
    const d = heightViews[dataset] ? dataset : 0;
    const p = datasetParams[d];
    return TerrainFunctions.getHeightAt(instanceLocalPos, heightViews[d], p.spacing, p.width, p.width - 1, normalStore, terrainScale, worldBox.min);
}

function groundAt(pos, dataStore) {
    if (!datasetParams.length || !groundViews.length)  {
        dataStore.x = 0;
        dataStore.y = 0;
        dataStore.z = 0;
        dataStore.w = 0;
        return dataStore;
    }
    const dataset = toTerrainLocal(pos, instanceLocalPos);
    const d = datasetParams[dataset] ? dataset : 0;
    if (!groundViews[d]) {
        // A streamed ground map: the loaded ground page there (the finest loaded level; callers are near the camera).
        pageGroundAt(d, instanceLocalPos.x, instanceLocalPos.z, dataStore);
        return dataStore;
    }
    // Read the texel the terrain shader shows at pos: it samples ground texel i over [(i - 1), i] * texelSize (see
    // pageGroundLocal), one texel on from floor(x / texelSize), which getGroundDataAt reads.
    const p = datasetParams[d];
    const groundWidth = p.width * GROUND_RATIO; // this dataset's map (groundsLoaded scales every map to this)
    const texelSize = p.spacing * p.width / groundWidth;
    groundLookupPos.set(instanceLocalPos.x + texelSize, pos.y, instanceLocalPos.z + texelSize);
    TerrainFunctions.getGroundDataAt(groundLookupPos, groundViews[d], p.spacing, groundWidth, groundWidth - 1, dataStore, groundWidth / p.width);
    return dataStore;
}

const groundLookupPos = new Vector3();

export {
    ComputeTerrain,
    getTerrainEditAccess,
    setTerrainDataset,
    setTerrainInstances,
    setTerrainDatasets,
    toTerrainLocal,
    getTerrainInstances,
    commitTerrainHeights,
    exportTerrainHeights,
    setTerrainGridSource,
    setTerrainFocus,
    FOCUS_RADIUS,
    getWorldBoxMax,
    customTerrainUv,
    customOceanUv,
    terrainHeightAtNode,
    getHeightmapData,
    getGroundDataArray,
    getTerrainParams,
    terrainAt,
    groundAt,
    terrainGroundAtNode
}