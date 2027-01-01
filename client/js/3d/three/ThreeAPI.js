// Starts and runs the drawing: initThreeAPI once, initThreeScene makes the renderer in the page, initEnvironment and
// initComputeTerrain the world; then each frame updateCamera (ThreeContext.js), requestFrameRender, and
// applyPostrenderUpdates. Everything that only uses the scene, camera or renderer imports ThreeContext.js instead.

import {ThreeEnvironment} from './ThreeEnvironment.js';
import {CameraSpatialCursor} from "../camera/CameraSpatialCursor.js";
import {pipelineAPI} from "../../application/utils/DataUtils.js";
import {addPostrenderCallback} from "../../application/utils/FrameCallbacks.js";
import {DynamicMain} from "../DynamicMain.js";
import {AssetLoader} from "./assets/AssetLoader.js";
import {InstanceAPI} from "./instancer/InstanceAPI.js";
import {EnvironmentMaps} from "./environment/EnvironmentMaps.js";
import {Ocean} from "./water/Ocean.js";
import {EnvironmentClouds} from "./environment/EnvironmentClouds.js";
import {ComputeTerrain} from "./terrain/ComputeTerrain.js";
import {getCamera, getCameraCursor, getEnvironment, getSetup, setContextParts, worldSystems} from "./ThreeContext.js";

let dynamicMain = null;
let envStore = null;

/** Before anything loads. */
function initThreeAPI() {
    window.InstanceAPI = new InstanceAPI();
    dynamicMain = new DynamicMain();
    setContextParts({environment: new ThreeEnvironment(), assetLoader: new AssetLoader()});
}

/** Makes the scene, camera and renderer, in containerElement. Returns them: {scene, camera, renderer}. */
function initThreeScene(containerElement, pxRatio, antialias) {
    const store = getSetup().initThreeRenderer(pxRatio, antialias, containerElement, {});
    pipelineAPI.setCategoryKeyValue('SYSTEM', 'CAMERA', store.camera);
    getSetup().addToScene(getCamera());
    setContextParts({cameraCursor: new CameraSpatialCursor()});
    return store;
}

/** The sky, light, clouds and ocean; then onReady(). */
function initEnvironment(store, onReady) {
    envStore = store;
    const environment = getEnvironment();

    const envReady = function() {
        environment.enableEnvironment(environment);
        addPostrenderCallback(environment.tickEnvironment);
    };

    environment.loadEnvironmentData(function() {
        environment.initEnvironment(store, envReady);
        const maps = new EnvironmentMaps(store);
        worldSystems.environmentMaps = maps;
        worldSystems.clouds = new EnvironmentClouds(store);
        maps.call.activateEnvMaps();
        worldSystems.ocean = new Ocean(store);
        setTimeout(onReady, 100);
    });
}

/** The ground alone; game/world/WorldTerrain.js puts the plants and forests on it. */
function initComputeTerrain(onReady) {
    worldSystems.terrain = new ComputeTerrain(envStore, onReady);
}

function requestFrameRender(frame) {
    getCameraCursor().updateSpatialCursor();
    getSetup().callPrerender(frame);
}

function applyPostrenderUpdates() {
    dynamicMain.tickDynamicMain();
}

export {
    initThreeAPI,
    initThreeScene,
    initEnvironment,
    initComputeTerrain,
    requestFrameRender,
    applyPostrenderUpdates
}
