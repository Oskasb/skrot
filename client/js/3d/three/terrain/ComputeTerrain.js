// Draws the terrain: every patch of ground in one draw call (TerrainPatches.js) from the pages (TerrainPages.js), and the
// shadow on it. The data behind it: TerrainData.js, loaded by TerrainLoader.js.

import {loadImageAsset, loadAsset, loadAssetMaterial} from "../../../application/utils/AssetUtils.js";
import {CanvasTexture, Mesh, Vector3} from "../../../../../libs/three/Three.Core.js";
import {floor, Fn, instancedArray, instanceIndex, max, positionGeometry, positionLocal, transformNormalToView, vec3, vec4} from "../../../../../libs/three/Three.TSL.js";
import {Box3, BufferAttribute, BufferGeometry, FrontSide, Frustum, Matrix4} from "three";
import {min, texture, uniform, vec2} from "three/tsl";
import {MeshLambertNodeMaterial} from "../../../../../libs/three/materials/nodes/NodeMaterials.js";
import {loadGroundAtlas} from "./GroundAtlas.js";
import {renderConfig} from "../RenderConfig.js";
import {getTerrainInstances, instanceAt, worldToTerrainLocal} from "./TerrainInstances.js";
import {pageHeightLocal, streamPages} from "./TerrainPages.js";
import {streamHeights} from "./TerrainStreaming.js";
import {FLOATS, listPatches, maxPatches, patchGrid} from "./TerrainPatches.js";
import {terrainPhysicsProbe} from "./TerrainPhysics.js";
import {HEIGHT_MIN, describeTerrain, groundRangeIn, terrainData, worldBox} from "./TerrainData.js";
import {loadTerrainData} from "./TerrainLoader.js";
import {customTerrainUv, encodedHeight, terrainSurface} from "./TerrainNodes.js";
import {addToScene, getCamera, worldSystems} from "../ThreeContext.js";
import {addCameraCallback, addPostrenderCallback} from "../../../application/utils/FrameCallbacks.js";

let tilesMaterial;
let terrainMesh;       // every patch of ground, one draw call
let shadowMesh;
// m between the vertices of the centre tiles: the height spacing of the terrain under the camera (each ring 3x more).
let VERTEX_SPACING = 10;
// Ground detail layers repeat every this many metres (900 and 7900 times across the 20 480 m main island).
const DETAIL_PERIOD = 20480 / 900;
const CRACKS_PERIOD = 20480 / 7900;


// Live tile rings: config_render terrainLod (read when the terrain is created).
let centerSize = renderConfig.terrainLod.centerSize;
let lodLayers = renderConfig.terrainLod.layers;
const camPos = new Vector3();

const shadowTile = uniform( new Vector3() ); // the shadow mesh's centre x, z and cell size
const ONE = uniform(1);
const CAMERA_POS = uniform(new Vector3()).setName('CAMERA_POS');
const camLookPoint = new Vector3();
const WORLD_BOX_MAX = uniform(worldBox.max).setName('WORLD_BOX_MAX');


function getWorldBoxMax() {
    return WORLD_BOX_MAX;
}

class ComputeTerrain {

    constructor(store, onReadyCB) {
        centerSize = renderConfig.terrainLod.centerSize;
        lodLayers = renderConfig.terrainLod.layers;

        let patchBuffer;    // per patch drawn: x, z, cell size (TerrainPatches)
        let patchList;      // the same on the CPU, this frame's
        const frustum = new Frustum();
        const viewProjection = new Matrix4();
        const patchBox = new Box3();

        const view = {
            look: camLookPoint,
            range: groundRangeIn,
            isVisible: function(x0, low, z0, x1, high, z1) {
                patchBox.min.set(x0, low, z0);
                patchBox.max.set(x1, high, z1);
                return frustum.intersectsBox(patchBox);
            }
        };

        /** Each frame, with its final camera: lists the patches that it sees. */
        function updatePatches(camera) {
            camera.updateMatrixWorld();
            viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
            frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem, camera.reversedDepth);

            camLookPoint.set(0, 0, -(VERTEX_SPACING*centerSize*0.8));
            camLookPoint.applyQuaternion(camera.quaternion);
            camLookPoint.add(camera.position);

            // The centre tiles take the height spacing of the terrain under the look point.
            const under = terrainData.datasets[instanceAt(camLookPoint).dataset] || terrainData.datasets[0];
            if (under) VERTEX_SPACING = under.spacing;

            view.camera = camera.position;
            view.spacing = VERTEX_SPACING;
            view.centerSize = centerSize;
            view.layers = lodLayers;
            // The sea hides its floor, unless it is not drawn (the terrain tool) or the camera is in it.
            const ocean = worldSystems.ocean;
            const hidden = ocean && ocean.call.isDrawn() && camera.position.y > 0;
            view.floor = hidden ? -(renderConfig.terrainLod.seaDepth ?? 5) : -Infinity;
            const count = listPatches(view, patchList);

            const drawn = patchBuffer.value.array;
            let changed = terrainMesh.count !== count;
            for (let i = 0; i < count * FLOATS; i++) {
                if (drawn[i] !== patchList[i]) {
                    drawn[i] = patchList[i];
                    changed = true;
                }
            }
            if (changed && count > 0) {
                patchBuffer.value.clearUpdateRanges();
                patchBuffer.value.addUpdateRange(0, count * FLOATS);
                patchBuffer.value.needsUpdate = true;
            }
            terrainMesh.count = count;
            terrainMesh.visible = count > 0;

            const x = Math.floor(camLookPoint.x / VERTEX_SPACING) * VERTEX_SPACING;
            const z = Math.floor(camLookPoint.z / VERTEX_SPACING) * VERTEX_SPACING;
            shadowTile.value.set(x, z, VERTEX_SPACING);
            shadowMesh.position.set(x, HEIGHT_MIN, z);
            shadowMesh.scale.set(VERTEX_SPACING, 1, VERTEX_SPACING);
            camPos.x = x*VERTEX_SPACING;
            camPos.z = z*VERTEX_SPACING;
            CAMERA_POS.value.copy(camPos);
        }

        /** Each frame: height and ground pages, height detail and collision chunks follow the camera. */
        function update(){
            const camera = getCamera();
            if (!camera) return;
            streamPages(camera.position, getTerrainInstances(), performance.now() / 1000);
            streamHeights(camera.position);
            // Collision chunks around the camera too (pieces parked in view probe nothing themselves).
            terrainPhysicsProbe(camera.position);
        }

        function setupTerrain() {

            describeTerrain();
            const capacity = maxPatches(lodLayers);
            patchList = new Float32Array(capacity * FLOATS);
            patchBuffer = instancedArray(new Float32Array(capacity * FLOATS), 'vec4').setName('TerrainPatches');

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
                tilesMaterial.positionNode = Fn( () => {
                    const patch = patchBuffer.element(instanceIndex);
                    const worldX = positionGeometry.x.mul(patch.z).add(patch.x);
                    const worldZ = positionGeometry.z.mul(patch.z).add(patch.y);
                    // The terrain instance under the vertex and its height there (pages, bilinear between samples).
                    const local = worldToTerrainLocal(worldX, worldZ);
                    return vec3(worldX, pageHeightLocal(local.x, local.y, local.z), worldZ);
                } )();

                const surface = terrainSurface();
                const surfaceUv = customTerrainUv(surface).toVar();
                tilesMaterial.terrainUv = surfaceUv; // its texture slots read there too

                function detailsLayer() {
                    return detailTx.sample(vec2(positionLocal.x, positionLocal.z).div(DETAIL_PERIOD).mod(1))
                }
                function cracksLayer() {
                    return cracksTx.sample(vec2(positionLocal.x, positionLocal.z).div(CRACKS_PERIOD).mod(1))
                }

                tilesMaterial.aoNode = Fn( () => {
                    const rgbSum = encodedHeight(surface.height);
                    const height = rgbSum.mul(11);
                    const shoreline =  max(0, min(1, height.pow(4)));

                    const cracks = detailsLayer().mul(0.5).add(0.5)
                    const detail = cracksLayer() .mul(0.8).add(0.2)
                    const shoreColor = vec3(shoreline)
                    return shoreColor.mul(detail.add(cracks))
                })();

                //    tilesMaterial.colorNode = detailTx.sample(terrainGlobalUv().mul(450).mod(1)).mul(0.2)

                tilesMaterial.normalNode = Fn( () => {
                    const nmSample = nmTx.sample(surfaceUv)
                    const txNormal = vec3(nmSample.x, nmSample.y , nmSample.z).mul(2).sub(1)//.add(txNormal).normalize()); // vec3(txNormal.x, txNormal.z, txNormal.y) // transformNormalToView(vec3(txNormal.x, txNormal.z, txNormal.y));
                    return txNormal.mul(0.6).add(transformNormalToView(surface.normal)).normalize()  // transformNormalToView(txNormal) // .mul(0.8).normalize()
                //    return transformNormalToView(normalLocal) // .add(transformNormalToView(txNormal).mul(0.8)).normalize() // .add(txNormal).normalize()).mul(cracks).mul(detail);
                } )();

            //    tilesMaterial.colorNode =  vec3(ZERO.add(instanceIndex).mul(0.02).mod(1),0 , ZERO.add(instanceIndex).mul(0.11).mod(1));





                const grid = patchGrid();
                const geometry = new BufferGeometry();
                geometry.setAttribute('position', new BufferAttribute(grid.positions, 3));
                const ups = new Float32Array(grid.positions.length);
                for (let i = 1; i < ups.length; i += 3) ups[i] = 1;
                geometry.setAttribute('normal', new BufferAttribute(ups, 3));
                geometry.setIndex(new BufferAttribute(grid.index, 1));
                terrainMesh = new Mesh(geometry, tilesMaterial);
                terrainMesh.name = 'terrain';
                terrainMesh.count = 0; // instances (updatePatches)
                terrainMesh.frustumCulled = false;
                terrainMesh.castShadow = false;
                terrainMesh.receiveShadow = false;

                terrainData.ready = true;

                function setupShadowTerrain(shadowGeo) {

                    let shadowMaterial = new MeshLambertNodeMaterial();
                    shadowMaterial.positionNode = Fn( () => {
                        const localPos = floor(positionLocal).mul(shadowTile.z);
                        const farness = positionLocal.x.abs().add(positionLocal.z.abs()).mul(0.005);
                        const local = worldToTerrainLocal(localPos.x.add(shadowTile.x), localPos.z.add(shadowTile.y));
                        // The mesh sits at the centre tile's y (HEIGHT_MIN): heights relative to that.
                        const height = pageHeightLocal(local.x, local.y, local.z).sub(HEIGHT_MIN).add(0.05);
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

                    addToScene(shadowMesh);

                    addCameraCallback(updatePatches);
                    addPostrenderCallback(update);

                    onReadyCB();
                }

                loadAsset('unit_grid_128', 'glb', setupShadowTerrain)
                addToScene(terrainMesh);

            }

            loadGroundAtlas((atlas) => loadAssetMaterial(atlas.terrainMaterial, matLoaded))

        }

        let terrainDetailTx;
        let terrainCracksTx;

        function cracksLoaded(img) {
            terrainCracksTx = new CanvasTexture(img);
        //    terrainCracksTx.generateMipmaps = false;
            loadTerrainData(setupTerrain);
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

/** The ground and the shadow on it, for the terrain tool. */
function getTerrainMeshes() {
    return { terrain: terrainMesh, shadow: shadowMesh };
}

export {
    ComputeTerrain,
    getTerrainMeshes,
    getWorldBoxMax
}
