// What the page draws with: the scene, the camera and the renderer (initThreeScene in ThreeAPI.js makes them), and the
// world systems. Any file of the engine, the widgets or the game imports what it needs from here. Callbacks that run
// each frame: application/utils/FrameCallbacks.js. Heights of the ground: terrain/TerrainData.js.

import {ThreeSetup} from "./ThreeSetup.js";

const setup = new ThreeSetup();

// Made by initEnvironment (ThreeAPI.js) and game/world/WorldTerrain.js: terrain, ocean, clouds, environmentMaps,
// vegetation, ...
const worldSystems = {};

const globalUniforms = {};

let environment = null;  // ThreeEnvironment
let cameraCursor = null; // CameraSpatialCursor
let assetLoader = null;  // AssetLoader

/** The parts that themselves use this file: ThreeAPI.js hands them over. */
function setContextParts(parts) {
    if (parts.environment) environment = parts.environment;
    if (parts.cameraCursor) cameraCursor = parts.cameraCursor;
    if (parts.assetLoader) assetLoader = parts.assetLoader;
}

function getSetup() {
    return setup;
}

function getEnvironment() {
    return environment;
}

function getCameraCursor() {
    return cameraCursor;
}

function loadThreeAsset(assetType, assetId, callback) {
    assetLoader.loadAsset(assetType, assetId, callback);
}

// The renderer

function getRenderer() {
    return setup.renderer;
}

/** The size of the drawing; without a renderer this does nothing. */
function updateWindowParameters(width, height, aspect, pxRatio) {
    setup.setRenderParams(width, height, aspect, pxRatio);
}

function addPostProcess(postProcess) {
    setup.addPostProcess(postProcess);
}

// The camera

function getCamera() {
    return setup.camera;
}

function setCamera(camera) {
    setup.setCamera(camera);
}

function setCameraPos(x, y, z) {
    setup.setCameraPosition(x, y, z);
}

function cameraLookAt(x, y, z) {
    setup.setCameraLookAt(x, y, z);
}

function copyCameraLookAt(store) {
    store.copy(setup.lookAt);
}

function updateCamera() {
    setup.updateCameraMatrix();
}

function toScreenPosition(vec3, store) {
    return setup.toScreenPosition(vec3, store);
}

function testPosIsVisible(vec3) {
    return setup.pointIsVisible(vec3);
}

function testBoxIsVisible(boundingBox) {
    return setup.boxIsVisible(boundingBox);
}

function attachObjectToCamera(object) {
    setup.addChildToParent(object, setup.getCamera());
}

// The scene

function getScene() {
    return setup.scene;
}

function addToScene(threeObject) {
    if (threeObject.type === 'Object3D') {
        console.log("Add To Scene", threeObject);
    }
    setup.addToScene(threeObject);
}

function removeFromScene(threeObject) {
    setup.scene.remove(threeObject);
}

function showModel(obj3d) {
    setup.addToScene(obj3d);
}

function hideModel(obj3d) {
    setup.removeModelFromScene(obj3d);
}

function updateSceneMatrixWorld() {
    setup.scene.updateMatrixWorld();
}

// Uniforms shared by the materials of ThreeMaterial.js

function getGlobalUniforms() {
    return globalUniforms;
}

function setGlobalUniform(uniformKey, values) {
    if (!globalUniforms[uniformKey]) {
        globalUniforms[uniformKey] = {value:{}};
    }

    if (typeof (values) === 'number') {
        globalUniforms[uniformKey].value = values;
    } else {
        for (let val in values) {
            globalUniforms[uniformKey].value[val] = values[val];
        }
    }
}

export {
    worldSystems,
    setContextParts,
    getSetup,
    getEnvironment,
    getCameraCursor,
    loadThreeAsset,
    getRenderer,
    updateWindowParameters,
    addPostProcess,
    getCamera,
    setCamera,
    setCameraPos,
    cameraLookAt,
    copyCameraLookAt,
    updateCamera,
    toScreenPosition,
    testPosIsVisible,
    testBoxIsVisible,
    attachObjectToCamera,
    getScene,
    addToScene,
    removeFromScene,
    showModel,
    hideModel,
    updateSceneMatrixWorld,
    getGlobalUniforms,
    setGlobalUniform
}
