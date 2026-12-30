
import {loadImageAsset} from "../../../application/utils/DataUtils.js";
import {
    CanvasTexture,
    Mesh,
    Object3D, Texture,
    Vector3, Vector4
} from "../../../../../libs/three/Three.Core.js";

import {
    add, cross, Discard,
    floor,
    Fn, If, instancedArray,
    instanceIndex,
    max,
    positionGeometry,
    positionLocal,
    time, transformNormalToView,
    uv,
    varyingProperty,
    vec3, vec4
} from "../../../../../libs/three/Three.TSL.js";
import {vertexIndex} from "../../../../../libs/three/nodes/core/IndexNode.js";
import {jsonAsset, loadAsset, loadAssetMaterial} from "../../../application/utils/AssetUtils.js";
import {BackSide, Box3, DoubleSide, DynamicDrawUsage, FrontSide, InstancedMesh, OneMinusSrcColorFactor} from "three";
import {abs, min, mix, normalLocal, round, select, texture, uniform, uniformArray, vec2} from "three/tsl";
import {evt} from "../../../application/event/evt.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {aaBoxTestVisibility, borrowBox} from "../../../application/utils/ModelUtils.js";
import * as TerrainFunctions from "./TerrainFunctions.js";
import {
    MeshBasicNodeMaterial,
    MeshLambertNodeMaterial, MeshPhongNodeMaterial
} from "../../../../../libs/three/materials/nodes/NodeMaterials.js";
import Color4 from "../../../../../libs/three/renderers/common/Color4.js";
import {getGroundDataAt} from "./TerrainFunctions.js";


let heightCanvas = document.createElement('canvas');
let groundDataCanvas = document.createElement('canvas');
let heightmapContext;
let heightData;
const terrainParams = {}
let terrainScale = new Vector3(1, 1, 1);
terrainParams.tx_width = null;
terrainParams.groundTxWidth  = null
terrainParams.unitScale = 1;
terrainParams.minHeight = 0;
terrainParams.maxHeight = 1;

let heightArray = null;
let sourceHeights = null; // stored heights (world - HEIGHT_MIN) from the terrain height grid
let loadedWorldHeights = null; // the grid as loaded, so saving writes untouched texels back bit for bit
// The terrain data loaded: a world:TerrainHeights descriptor and a ground map. The game loads these defaults; the
// terrain tool sets the dataset it edits (setTerrainDataset, before initComputeTerrain).
let HEIGHTS_DOC = 'terrain_heights_w01_20'; // world:TerrainHeights
let groundDataArray = null;
let width;
let height;
let terrainGeometry;
let terrainMaterial;
let tilesMaterial;
let tile32mesh;
let shadowMesh;
let terrainMesh;
const TILE_SIZE = 10;
const TILE_SIZE_HALF = TILE_SIZE / 2;
let TILES_X;
let TILES_Y;
let BOUND_VERTS;

const GEO_SEGS_XY = 64;
let SECTIONS_XY;

const factorR = 0.1;
const factorG = 1;
const factorB = 10;

const HEIGHT_MIN = -200;
const clrRng = 255;
const HEIGHT_DIFF = clrRng*factorR+clrRng*factorG+clrRng*factorB
const HEIGHT_MAX = HEIGHT_DIFF+HEIGHT_MIN;


const centerSize = 60;
const lodLayers = 4;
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
const TEXEL_SIZE = uniform(TILE_SIZE);
const HALF_TILE_SIZE = uniform(GEO_SEGS_XY / 2);
const MAP_TEXELS_SIDE = uniform(2048);
const worldBox = new Box3();
const CAMERA_POS = uniform(new Vector3()).setName('CAMERA_POS');
const camLookPoint = new Vector3();
const WORLD_BOX_MAX = uniform(worldBox.max).setName('WORLD_BOX_MAX');

const GROUND_TILES = uniform(8);

let heightTx = texture(new Texture());
// Edit access (tools/terrain): the GPU height buffer and the height texture, kept at module level.
let terrainHeightBuffer = null;
let terrainHeightTexture = null;
// Ground map (biome R, vegetation G, paved B; 2 texels per height texel): image data, context and texture.
let GROUND_MAP = 'terrainmap_w01_20';

// Terrain instances (world:World): the loaded terrain dataset placed at one or more global origins. Every lookup of the
// terrain (tile heights, texture UVs, ocean depth, CPU height and ground queries) maps a world x / z to the local
// coordinates of the first instance containing it; outside every instance it maps relative to the first, as the
// single terrain always did. Each instance gets its own physics body (sharing the heightfield shape). Naive first step:
// all instances share one dataset; per-dataset textures and heightfields come later.
const MAX_TERRAIN_INSTANCES = 8;
const terrainInstanceUniforms = uniformArray(Array.from({ length: MAX_TERRAIN_INSTANCES }, () => new Vector4()), 'vec4'); // x, z origin; w 1 = in use
const terrainInstanceExtent = uniform(20480); // MAP_BOUNDS + TILE_SIZE, set at load
let terrainInstances = [{ x: 0, z: 0 }];
const instanceLocalPos = new Vector3();

/** Origins [x, z] of the instances of the loaded dataset (world:World terrains). Before initComputeTerrain for physics. */
function setTerrainInstances(origins) {
    const list = (origins && origins.length ? origins : [[0, 0]]).slice(0, MAX_TERRAIN_INSTANCES);
    if (origins && origins.length > MAX_TERRAIN_INSTANCES) console.warn(`Terrain: only ${MAX_TERRAIN_INSTANCES} instances are drawn`);
    terrainInstances = list.map((o) => ({ x: o[0], z: o[1] }));
    for (let i = 0; i < MAX_TERRAIN_INSTANCES; i++) {
        const o = terrainInstances[i];
        terrainInstanceUniforms.array[i].set(o ? o.x : 0, o ? o.z : 0, 0, o ? 1 : 0);
    }
}

function getTerrainInstances() {
    return terrainInstances;
}

/** TSL: terrain-local vec2 of a world x / z (the first instance containing it, else relative to the first). */
function worldToTerrainLocal(worldX, worldZ) {
    const first = terrainInstanceUniforms.element(0);
    let local = vec2(worldX.sub(first.x), worldZ.sub(first.y));
    for (let i = 1; i < MAX_TERRAIN_INSTANCES; i++) {
        const o = terrainInstanceUniforms.element(i);
        const lx = worldX.sub(o.x), lz = worldZ.sub(o.y);
        const inside = o.w.greaterThan(0.5).and(lx.greaterThanEqual(0)).and(lx.lessThan(terrainInstanceExtent))
            .and(lz.greaterThanEqual(0)).and(lz.lessThan(terrainInstanceExtent));
        local = select(inside, vec2(lx, lz), local);
    }
    return local;
}

/** CPU: the terrain-local position of a world position (same rule as worldToTerrainLocal), written to out. */
function toTerrainLocal(pos, out) {
    const extent = terrainInstanceExtent.value;
    let o = terrainInstances[0];
    for (let i = 1; i < terrainInstances.length; i++) {
        const c = terrainInstances[i];
        const lx = pos.x - c.x, lz = pos.z - c.z;
        if (lx >= 0 && lx < extent && lz >= 0 && lz < extent) { o = c; break; }
    }
    return out.set(pos.x - o.x, pos.y, pos.z - o.z);
}

/** Which terrain data to load: a world:TerrainHeights descriptor id and a ground map basename. Call before loading. */
function setTerrainDataset(heightsDoc, groundMap) {
    HEIGHTS_DOC = heightsDoc;
    GROUND_MAP = groundMap;
}
let groundImageData = null;
let groundContext = null;
let terrainGroundTexture = null;
let terrainTx;

function getWorldBoxMax() {
    return WORLD_BOX_MAX;
}

function terrainGlobalUv() {
    const boxMaxX = WORLD_BOX_MAX.x.add(TILE_SIZE);
    const boxMaxY = WORLD_BOX_MAX.z.add(TILE_SIZE);
    const pxScale = ONE.div(4096).mul(4)
    const local = worldToTerrainLocal(positionLocal.x, positionLocal.z);
    return vec2(local.x.div(boxMaxX).add(pxScale.mul(0.25)), local.y.div(boxMaxY).add(pxScale.mul(0.25)));
}

/**
 * World terrain height (m) at a world x / z, from the height texture (TSL; for shaders that need the ground under
 * them, such as the ocean's water depth). Same mapping as terrainGlobalUv.
 */
function terrainHeightAtNode(worldX, worldZ) {
    const pxScale = ONE.div(4096).mul(4);
    const local = worldToTerrainLocal(worldX, worldZ);
    const uvNode = vec2(local.x.div(WORLD_BOX_MAX.x.add(TILE_SIZE)).add(pxScale.mul(0.25)), local.y.div(WORLD_BOX_MAX.z.add(TILE_SIZE)).add(pxScale.mul(0.25)));
    const s = heightTx.sample(uvNode);
    // encodeTerrainHeight: stored = 255 * (0.1 r + g + 10 b), world = stored + HEIGHT_MIN
    return s.r.mul(25.5).add(s.g.mul(255)).add(s.b.mul(2550)).add(HEIGHT_MIN);
}

function customOceanUv() {

    const tileSize = ZERO.add(TILE_SIZE);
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

    const boxMaxX = WORLD_BOX_MAX.x.add(TILE_SIZE);
    const boxMaxY = WORLD_BOX_MAX.z.add(TILE_SIZE);

    const shoreLocal = worldToTerrainLocal(posXLoc, posZLoc);
    const globalUv = vec2(shoreLocal.x.div(boxMaxX).add(pxScale.mul(0.25)), shoreLocal.y.div(boxMaxY).add(pxScale.mul(0.25)));
    const heightSample = heightTx.sample(globalUv);
    const rgbSum = heightSample.r.mul(0.01).add(heightSample.g.mul(0.1)).add(heightSample.b)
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

    const tileSize = ZERO.add(TILE_SIZE);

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


    const globalUV = terrainGlobalUv();
    const terrainRGBA = terrainTx.sample(globalUV);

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
    const globalUv = terrainGlobalUv();

    const shift = ONE.div(MAP_TEXELS_SIDE).mul(0.35);
    const shiftScaled = shift.mul(255).mul(0.75);
    const nmUv0 = vec2(globalUv.x.add(shift), globalUv.y.add(shift));
    const nmUv1 = vec2(globalUv.x.sub(shift), globalUv.y.add(shift));
    const nmUv2 = vec2(globalUv.x.add(shift), globalUv.y.sub(shift));
    const triPoint0 = heightTx.sample(nmUv0);
    const triPoint1 = heightTx.sample(nmUv1);
    const triPoint2 = heightTx.sample(nmUv2);

    const rgbSum0 = triPoint0.r.mul(0.1).add(triPoint0.g.mul(0.2)).add(triPoint0.b)
    const rgbSum1 = triPoint1.r.mul(0.1).add(triPoint1.g.mul(0.2)).add(triPoint1.b)
    const rgbSum2 = triPoint2.r.mul(0.1).add(triPoint2.g.mul(0.2)).add(triPoint2.b)

    const point0 = vec3( nmUv0.x, rgbSum0.mul(shiftScaled), nmUv0.y);
    const point1 = vec3( nmUv1.x, rgbSum1.mul(shiftScaled), nmUv1.y);
    const point2 = vec3( nmUv2.x, rgbSum2.mul(shiftScaled), nmUv2.y);

    const tangent = point2.sub(point0);
    const biTangent = point1.sub(point0);
    return tangent.cross(biTangent).normalize();
}

class ComputeTerrain {

    constructor(store, onReadyCB) {

   //     return;

        let positionBuffer;
        let scaleBuffer;
        let renderer = store.renderer;
        const scaleFactor = centerSize*TILE_SIZE;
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

                camLookPoint.set(0, 0, -(TILE_SIZE*centerSize*0.8));
                camLookPoint.applyQuaternion(camera.quaternion);
                camLookPoint.add(camera.position);

                let x= Math.floor(camLookPoint.x / TILE_SIZE) * TILE_SIZE;
                let z = Math.floor(camLookPoint.z / TILE_SIZE) * TILE_SIZE;

                dummy.position.set(x, HEIGHT_MIN, z);
                dummy.scale.set(TILE_SIZE, 1, TILE_SIZE);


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
                            tileX = Math.floor(camLookPoint.x / (TILE_SIZE*lodScale)) * (TILE_SIZE*lodScale);
                            tileZ = Math.floor(camLookPoint.z / (TILE_SIZE*lodScale)) * (TILE_SIZE*lodScale);
                        }

                        let tx = tileX + scaleFactor*gridOffsets[i][0]*lodScale;
                        let tz = tileZ + scaleFactor*gridOffsets[i][1]*lodScale

                        dummy.position.set(tx, HEIGHT_MIN, tz);
                        dummy.scale.set(TILE_SIZE*lodScale, 1, TILE_SIZE*lodScale);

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

                if (camPos.x !== x*TILE_SIZE || camPos.z !== z*TILE_SIZE) {
                    camPos.x = x*TILE_SIZE;
                    camPos.z = z*TILE_SIZE;
                    CAMERA_POS.value.copy(camPos);
                }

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

            heightTx.value = heightCanvasTx;
            heightTx.needsUpdate = true;
            terrainTx = texture(terrainCanvasTx);

            BOUND_VERTS = heightData.length / 4;
            TILES_X = Math.sqrt(BOUND_VERTS) -1;
            TILES_Y = Math.sqrt(BOUND_VERTS) -1;
            SECTIONS_XY = TILES_X / GEO_SEGS_XY;

            const CENTER_SIZE = uniform(centerSize);
            const MAP_BOUNDS = uniform(TILES_X * TILE_SIZE);

            MAP_TEXELS_SIDE.value = TILES_X+1
            const TOTAL_TEXELS = uniform(BOUND_VERTS);

            worldBox.min.set(0, HEIGHT_MIN, 0);
            worldBox.max.set(MAP_BOUNDS.value, HEIGHT_MAX, MAP_BOUNDS.value);
            terrainParams.unitScale = TILE_SIZE;
            terrainParams.tx_width = MAP_TEXELS_SIDE.value;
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
                    const localFlip = vec3(localPos.x.mul(1), 0, localPos.z);
                    const pxWorldX = floor(localFlip.x.div(TILE_SIZE)).add(tileCenterPos.x.div(TILE_SIZE)) // .add(camPos.x))
                    const pxWorldY = floor(localFlip.z.div(TILE_SIZE)).add(tileCenterPos.z.div(TILE_SIZE)) // .div(1))
                    // The texel of the terrain instance under the vertex (half a texel in, so a shared edge picks one).
                    const texelLocal = worldToTerrainLocal(pxWorldX.mul(TILE_SIZE).add(TILE_SIZE * 0.5), pxWorldY.mul(TILE_SIZE).add(TILE_SIZE * 0.5));
                    const pxX = floor(texelLocal.x.div(TILE_SIZE));
                    const pxY = floor(texelLocal.y.div(TILE_SIZE));
                    const texelX = min(MAP_TEXELS_SIDE, max(0, pxX));
                    const texelY = min(MAP_TEXELS_SIDE, max(0, pxY)).mul(MAP_TEXELS_SIDE); // floor(MAP_TEXELS_SIDE.sub(tileCenterPos.z.div(TEXEL_SIZE)));
                    const idx = texelY.add(texelX);
                    const height = heightBuffer.element(idx);
                    return vec3(localPos.x.add(tileCenterPos.x), height.add(tileCenterPos.y), localPos.z.add(tileCenterPos.z));
                } )();

                function detailsLayer() {
                    return detailTx.sample(terrainGlobalUv().mul(900).mod(1))
                }
                function cracksLayer() {
                    return cracksTx.sample(terrainGlobalUv().mul(7900).mod(1))
                }

                tilesMaterial.aoNode = Fn( () => {
                    const globalUv = terrainGlobalUv();
                    const heightSample = heightTx.sample(globalUv);
                    const rgbSum = heightSample.r.mul(0.01).add(heightSample.g.mul(0.1)).add(heightSample.b)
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

                heightArray = new Float32Array(heightData.length / 4);

                const ammoData = [];

                let minh = HEIGHT_MAX;
                let maxh = HEIGHT_MIN;

                for (let i = 0; i < heightArray.length; i++) {
                    let sourceHeight = sourceHeights[i];
                    ammoData[i] = sourceHeight // + factorB+factorR+factorB;
                    if (sourceHeight < minh) {
                        minh = sourceHeight;
                    }
                    if (sourceHeight > maxh) {
                        maxh = sourceHeight;
                    }
                    heightArray[i] = sourceHeight // * (256/255) +1
                }

                let maxProp = (HEIGHT_MAX+HEIGHT_MIN) / maxh
                console.log("ActualMinMAx", minh, maxh, maxProp);
           //     AmmoAPI.buildPhysicalTerrain(ammoData, MAP_BOUNDS.value, MAP_BOUNDS.value/2, MAP_BOUNDS.value/2, HEIGHT_MIN, HEIGHT_MAX)

                terrainInstanceExtent.value = MAP_BOUNDS.value + TILE_SIZE;
                // One static body per terrain instance; they share the heightfield shape (one dataset).
                for (const inst of terrainInstances) {
                    AmmoAPI.buildPhysicalTerrain(ammoData, MAP_BOUNDS.value, inst.x + MAP_BOUNDS.value/2, inst.z + MAP_BOUNDS.value/2, HEIGHT_MIN, HEIGHT_MAX, maxProp) // HEIGHT_MAX)
                }


                const heightBuffer = instancedArray( heightArray ).setName( 'Height' );
                terrainHeightBuffer = heightBuffer;


                function setupShadowTerrain(shadowGeo) {

                    let shadowMaterial = new MeshLambertNodeMaterial();
                    const SHADOW_TILE_SIZE = TILE_SIZE *  (102 / 32)
                    shadowMaterial.positionNode = Fn( () => {
                        const scale = scaleBuffer.element(instanceIndex);
                        const localPos = positionLocal.mul(scale);
                        const farness = positionLocal.x.abs().add(positionLocal.z.abs()).mul(0.005);
                        const tileCenterPos = positionBuffer.element(instanceIndex);
                        const pxWorldX = floor(localPos.x.div(TILE_SIZE)).add(tileCenterPos.x.div(TILE_SIZE)) // .add(camPos.x))
                        const pxWorldY = floor(localPos.z.div(TILE_SIZE)).add(tileCenterPos.z.div(TILE_SIZE)) // .div(1))
                        const texelLocal = worldToTerrainLocal(pxWorldX.mul(TILE_SIZE).add(TILE_SIZE * 0.5), pxWorldY.mul(TILE_SIZE).add(TILE_SIZE * 0.5));
                        const pxX = floor(texelLocal.x.div(TILE_SIZE));
                        const pxY = floor(texelLocal.y.div(TILE_SIZE));
                        const texelX = min(MAP_TEXELS_SIDE, max(0, pxX));
                        const texelY = min(MAP_TEXELS_SIDE, max(0, pxY)).mul(MAP_TEXELS_SIDE); // floor(MAP_TEXELS_SIDE.sub(tileCenterPos.z.div(TEXEL_SIZE)));
                        const idx = texelY.add(texelX);
                        const height = heightBuffer.element(idx).add(0.05);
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

            loadAssetMaterial('material_terrain', matLoaded)

        }

        let heightCanvasTx;
        let terrainCanvasTx;

        let terrainDetailTx;
        let terrainCracksTx;


        // Heights: world:TerrainHeights -> raw little-endian Float32 world heights (m). The GPU height texture
        // (normals, ambient occlusion, ocean shoreline) keeps the RGB encoding its shaders decode; it is built here.
        function heightsLoaded(desc, buffer) {
            const world = new Float32Array(buffer);
            loadedWorldHeights = world;
            width = desc.width;
            height = desc.height;
            if (world.length !== width * height) {
                console.error("Terrain heights: expected", width * height, "values, got", world.length, desc);
            }
            sourceHeights = new Float32Array(width * height);
            heightCanvas.width = width;
            heightCanvas.height = height;
            heightmapContext = heightCanvas.getContext('2d', { willReadFrequently: true } )
            const image = heightmapContext.createImageData(width, height);
            const rgb = [0, 0, 0];
            for (let i = 0; i < sourceHeights.length; i++) {
                const stored = (world[i] || 0) - HEIGHT_MIN;
                sourceHeights[i] = stored;
                encodeTerrainHeight(stored, rgb);
                image.data[i * 4] = rgb[0];
                image.data[i * 4 + 1] = rgb[1];
                image.data[i * 4 + 2] = rgb[2];
                image.data[i * 4 + 3] = 255;
            }
            heightmapContext.putImageData(image, 0, 0);
            heightData = image.data;

            let tx = new CanvasTexture(heightCanvas);
            heightCanvasTx = tx;
            terrainHeightTexture = tx;
            tx.generateMipmaps = false;
            tx.flipY = false;

            function tx2Loaded(img) {
                let tx = new CanvasTexture(img);
                terrainCanvasTx = tx;
                terrainGroundTexture = tx;
                tx.generateMipmaps = false;
                tx.flipY = false;
                let imgData = tx.source.data
                let gdwidth = imgData.width;
                let gdheight = imgData.height;
                groundDataCanvas.width = gdwidth;
                groundDataCanvas.height = gdheight;
                let gdContext = groundDataCanvas.getContext('2d', { willReadFrequently: true } )
                gdContext.drawImage(imgData, 0, 0, gdwidth, gdheight);
                groundContext = gdContext;
                groundImageData = gdContext.getImageData(0, 0, gdwidth, gdheight);
                groundDataArray = groundImageData.data;

                loadAsset('unit_grid_64', 'glb', setupTerrain)
            }

            loadImageAsset(GROUND_MAP, tx2Loaded)
            console.log("Heightmap image", tx, heightData);

        }


        function cracksLoaded(img) {
            terrainCracksTx = new CanvasTexture(img);
        //    terrainCracksTx.generateMipmaps = false;
            jsonAsset(HEIGHTS_DOC, function(desc) {
                loadAsset(desc.heights, 'r32', function(buffer) {
                    heightsLoaded(desc, buffer);
                });
            });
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


function getHeightmapData() {
    return heightArray;
}

function getGroundDataArray() {
    return groundDataArray;
}

// ---------------------------------------------------------------------------------------------- editing
//
// The heightmap image stores a height per texel as R * factorR + G * factorG + B * factorB (0 .. 2805.5); the world
// height is that plus HEIGHT_MIN. A texel at column x, row z sits at world (x, z) * TILE_SIZE, index z * side + x.
// heightArray (CPU, terrainAt), the GPU height buffer (vertex positions) and the height texture (normals, ambient
// occlusion, ocean shoreline) all hold it; an edit changes heightArray and commits a region to the other two.

/** RGB bytes for a stored height (0.1 precision), as the heightmap image encodes it. */
function encodeTerrainHeight(height, out) {
    let h = Math.min(HEIGHT_DIFF, Math.max(0, height));
    let b = Math.min(255, Math.floor(h / factorB));
    h -= b * factorB;
    let g = Math.min(255, Math.floor(h / factorG));
    h -= g * factorG;
    let r = Math.min(255, Math.round(h / factorR));
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return out;
}

const encoded = [0, 0, 0];

/**
 * Commit heightArray changes in the texel rectangle [x0..x1] x [z0..z1] to the GPU height buffer and the height
 * texture. The texture upload is the whole image (about 16 MB for 2048 x 2048), so a caller painting every frame
 * can pass uploadTexture = false and upload with a later call. Returns false if the terrain has not loaded.
 */
function commitTerrainHeights(x0, z0, x1, z1, uploadTexture = true) {
    if (heightArray === null || terrainHeightBuffer === null) {
        return false;
    }
    const side = terrainParams.tx_width;
    x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(side - 1, Math.ceil(x1)); z1 = Math.min(side - 1, Math.ceil(z1));
    if (x1 < x0 || z1 < z0) {
        return true;
    }

    // GPU buffer: the rows touched (one contiguous range).
    const attribute = terrainHeightBuffer.value;
    if (typeof attribute.addUpdateRange === 'function') {
        attribute.addUpdateRange(z0 * side, (z1 - z0 + 1) * side);
    }
    attribute.needsUpdate = true;

    // Height texture: re-encode the rectangle into the image pixels.
    const w = x1 - x0 + 1;
    const h = z1 - z0 + 1;
    const region = heightmapContext.createImageData(w, h);
    for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
            const i = z * side + x;
            encodeTerrainHeight(heightArray[i], encoded);
            const o = ((z - z0) * w + (x - x0)) * 4;
            region.data[o] = encoded[0];
            region.data[o + 1] = encoded[1];
            region.data[o + 2] = encoded[2];
            region.data[o + 3] = 255;
            heightData[i * 4] = encoded[0];
            heightData[i * 4 + 1] = encoded[1];
            heightData[i * 4 + 2] = encoded[2];
        }
    }
    heightmapContext.putImageData(region, x0, z0);
    if (terrainHeightTexture.image !== heightCanvas) {
        terrainHeightTexture.image = heightCanvas;
    }
    if (uploadTexture) {
        terrainHeightTexture.needsUpdate = true;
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
 * Commit ground map changes (groundDataArray, RGBA bytes) in the texel rectangle [x0..x1] x [z0..z1] to the ground
 * map canvas and texture. Like the height texture, the upload is the whole image (64 MB for 4096 x 4096 RGBA), so a
 * caller painting every frame can pass uploadTexture = false and upload later.
 */
function commitGroundData(x0, z0, x1, z1, uploadTexture = true) {
    if (groundImageData === null) {
        return false;
    }
    const side = groundImageData.width;
    x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(side - 1, Math.ceil(x1)); z1 = Math.min(groundImageData.height - 1, Math.ceil(z1));
    if (x1 >= x0 && z1 >= z0) {
        groundContext.putImageData(groundImageData, 0, 0, x0, z0, x1 - x0 + 1, z1 - z0 + 1);
    }
    if (terrainGroundTexture.image !== groundDataCanvas) {
        terrainGroundTexture.image = groundDataCanvas;
    }
    if (uploadTexture) {
        terrainGroundTexture.needsUpdate = true;
    }
    return true;
}

/** What a terrain editor needs, or null before the terrain has loaded. */
function getTerrainEditAccess() {
    if (heightArray === null || terrainHeightBuffer === null) {
        return null;
    }
    return {
        heights: heightArray,
        side: terrainParams.tx_width,
        unitScale: terrainParams.unitScale,
        heightOffset: HEIGHT_MIN,       // world height = stored height + heightOffset
        maxStoredHeight: HEIGHT_DIFF,
        commit: commitTerrainHeights,
        heightsDoc: HEIGHTS_DOC,        // world:TerrainHeights descriptor of the height grid
        ground: groundImageData === null ? null : {
            data: groundDataArray,          // RGBA bytes: R biome, G vegetation, B paved, A unused (255)
            side: groundImageData.width,
            texelSize: terrainParams.unitScale / 2, // m per ground texel (groundAt reads the map at twice the height resolution)
            // World x (and z) where ground texel 0 starts, as the terrain shader samples the map: terrainGlobalUv adds
            // 1/4096 to u (half a height texel, so heights sample their texel centres), which on the 4096 ground map is
            // a whole texel - texel i covers [(i - 1), i] * texelSize. groundAt reads the same texel.
            origin: -terrainParams.unitScale / 2,
            commit: commitGroundData,
            canvas: groundDataCanvas,       // the ground map as edited (export with canvas.toBlob)
            file: GROUND_MAP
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
    return TerrainFunctions.getHeightAt(toTerrainLocal(pos, instanceLocalPos), heightArray, terrainParams.unitScale, terrainParams.tx_width, terrainParams.tx_width - 1, normalStore, terrainScale, worldBox.min);
}

function groundAt(pos, dataStore) {
    if (groundDataArray === null)  {
        dataStore.x = 0;
        dataStore.y = 0;
        dataStore.z = 0;
        dataStore.w = 0;
        return dataStore;
    }
    // Read the texel the terrain shader shows at pos: it samples ground texel i over [(i - 1), i] * texelSize (see
    // terrainGlobalUv), one texel on from floor(x / texelSize), which getGroundDataAt reads.
    const texelSize = terrainParams.unitScale / 2;
    toTerrainLocal(pos, instanceLocalPos);
    groundLookupPos.set(instanceLocalPos.x + texelSize, pos.y, instanceLocalPos.z + texelSize);
    TerrainFunctions.getGroundDataAt(groundLookupPos, groundDataArray, terrainParams.unitScale, terrainParams.tx_width *2, (terrainParams.tx_width * 2) - 1, dataStore);
    return dataStore;
}

const groundLookupPos = new Vector3();

export {
    ComputeTerrain,
    getTerrainEditAccess,
    setTerrainDataset,
    setTerrainInstances,
    toTerrainLocal,
    getTerrainInstances,
    commitTerrainHeights,
    exportTerrainHeights,
    encodeTerrainHeight,
    getWorldBoxMax,
    customTerrainUv,
    customOceanUv,
    terrainHeightAtNode,
    getHeightmapData,
    getGroundDataArray,
    getTerrainParams,
    terrainAt,
    groundAt,
    terrainGlobalUv
}