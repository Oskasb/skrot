import {ThreeAsset} from './assets/ThreeAsset.js';
import {ThreeSetup} from './ThreeSetup.js';
import {ThreeEnvironment} from './ThreeEnvironment.js';
import {ThreeShaderBuilder} from './ThreeShaderBuilder.js';
import {ThreeTextureMaker} from './ThreeTextureMaker.js';
import {CameraSpatialCursor } from "../camera/CameraSpatialCursor.js";
import {getSetting} from "../../application/utils/StatusUtils.js";
import {Object3D, Vector3, Vector4} from "../../../../libs/three/Three.Core.js";
import {pipelineAPI} from "../../application/utils/DataUtils.js";
import {ENUMS} from "../../application/ENUMS.js";
import {DynamicMain} from "../DynamicMain.js";
import {AssetLoader} from "../../application/load/AssetLoader.js";
import {InstanceAPI} from "./instancer/InstanceAPI.js";
import {EnvironmentMaps} from "./environment/EnvironmentMaps.js";
import {Ocean} from "./water/Ocean.js";
import {EnvironmentClouds} from "./environment/EnvironmentClouds.js";
import {ComputeTerrain, groundAt as computeGroundAt, terrainAt as computeTerrainAt} from "./terrain/ComputeTerrain.js";

const groundSample = new Vector4();
import {VegetationGrid} from "../../game/world/plants/VegetationGrid.js";
import {GroundBoundLodGrid} from "../../application/grids/GroundBoundLodGrid.js";


let cameraSpatialCursor;
let tempVec = null;
let groundHeightData = [0, 0, 0, 0];

let envStore = null;

let loadedTerrain = null;

window.InstanceAPI = new InstanceAPI()
class ThreeAPI {

    constructor() {

        this.dynamicMain = new DynamicMain();
        this.threeEnvironment = new ThreeEnvironment();
        this.threeSetup = new ThreeSetup();
        this.threeTextureMaker = new ThreeTextureMaker();
        this.shaderBuilder = new ThreeShaderBuilder();
        this.glContext;
        this.renderer;
        this.camera;
        this.scene;
        this.reflectionScene;
        this.spatialFunctions;
        this.effectCallbacks;
        this.renderFilter;
        this.assetLoader = new AssetLoader();
        this.globalUniforms = {};
        this.animationMixers = [];
        this.frameRegs = 0;

        this.dynamicGlobalUnifs = {};
        this.tempVec3 = new Vector3();
        this.tempVec3b = new Vector3();
        this.tempVec3c = new Vector3();
        this.tempVec4 = new Vector4();
        this.tempObj = new Object3D();
        tempVec = new Vector3();
    }

    // World systems created by initEnvironment / initComputeTerrain, for tools that toggle them.
    worldSystems = {};

    initEnvironment(store, onReady) {
        envStore = store;

        let _this = this;

        let envReady = function() {
            _this.threeEnvironment.enableEnvironment(_this.threeEnvironment);
            _this.addPostrenderCallback(_this.threeEnvironment.tickEnvironment);
        };

        function trnLoaded() {
            _this.worldSystems.ocean = new Ocean(store)
            setTimeout(onReady, 100)
        }

        let onLoaded = function() {
            _this.threeEnvironment.initEnvironment(store, envReady);
            let env = new EnvironmentMaps(store);
            _this.worldSystems.environmentMaps = env;
            _this.worldSystems.clouds = new EnvironmentClouds(store);
            env.call.activateEnvMaps()
            trnLoaded();

        };

        this.threeEnvironment.loadEnvironmentData(onLoaded);

    };

    initComputeTerrain(onReady) {

        if (loadedTerrain !== null) {
            onReady();
            return;
        }

        let systems = this.worldSystems;
        function trnLoaded() {
            systems.vegetation = new VegetationGrid('vegetation_w20');
            systems.vegetationNear = new VegetationGrid('vegetation_w20_near');
            systems.groundLodGrid = new GroundBoundLodGrid('ground_lod_grid')
            setTimeout(onReady, 100)
        }
        loadedTerrain = new ComputeTerrain(envStore, trnLoaded);
        systems.terrain = loadedTerrain;
    }

    initThreeScene(containerElement, pxRatio, antialias) {
        //
        let store = {};
        store = this.threeSetup.initThreeRenderer(pxRatio, antialias, containerElement, store);
        this.scene = store.scene;
        this.renderer = store.renderer;
        this.reflectionScene = store.reflectionScene;
        this.setCamera(store.camera);
        pipelineAPI.setCategoryKeyValue('SYSTEM', 'CAMERA', store.camera);
    //    store.camera.matrixWorldAutoUpdate = false;

        // r188: getContext() configures the WebGPU canvas and needs the device (after renderer.init()); the WebGL
        // context this held was only used by the retired WebGL shader builder.


        this.threeSetup.addToScene(this.threeSetup.getCamera());

    //    this.shaderBuilder.loadShaderData(this.glContext);
        cameraSpatialCursor = new CameraSpatialCursor();
        return store;
    };

    getCameraCursor() {
        return cameraSpatialCursor;
    }

    updateSceneMatrixWorld() {
        this.scene.updateMatrixWorld();
    };

    addPrerenderCallback(callback) {
        this.threeSetup.addPrerenderCallback(callback);
    };

    addPostrenderCallback(callback) {
        this.threeSetup.addPostrenderCallback(callback);
    };

    addPostProcess(postProcess) {
        this.threeSetup.addPostProcess(postProcess);
    }
    unregisterPostrenderCallback(callback) {
        this.threeSetup.removePostrenderCallback(callback);
    };
    buildAsset(assetId, callback) {
    //    console.log('Three API build asset:', assetId);
        new ThreeAsset(assetId, callback);
    };

    loadThreeAsset(assetType, assetId, callback) {
        this.assetLoader.loadAsset(assetType, assetId, callback);
    };

    getSetup() {
        return this.threeSetup;
    };

    getContext() {
        return glContext;
    };

    /*
*/
    readEnvironmentUniform = function(worldProperty, key) {
        return this.threeEnvironment.readDynamicValue(worldProperty, key);
    };

    getEnvironment = function() {
        return this.threeEnvironment;
    };

    getCamera = function() {
        return this.camera;
    };

    getScene = function() {
        return this.scene;
    };

    getReflectionScene = function() {
        return this.reflectionScene;
    };

    getRenderer = function() {
        return this.renderer;
    };


    terrainAt = function(pos, normalStore, groundData) {

        if (groundData) {
            groundData[0] = 0;
            groundData[1] = 0;
            groundData[2] = 0;
            groundData[3] = 0;
        }

        // The live terrain (ComputeTerrain); groundData: [biome, vegetation, paved, alpha] of the ground map there.
        let terrainHeight = computeTerrainAt(pos, normalStore);
        if (groundData) {
            computeGroundAt(pos, groundSample);
            groundData[0] = groundSample.x;
            groundData[1] = groundSample.y;
            groundData[2] = groundSample.z;
            groundData[3] = groundSample.w;
        }

        if (getSetting(ENUMS.Settings.DEBUG_VIEW_TERRAIN_QUERIES)) {
            if (GameAPI.getFrame().frame > 200) {
                tempVec.copy(pos);
                tempVec.y = terrainHeight;
                evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:cameraSpatialCursor.getPos(), to:tempVec, color:'WHITE', drawFrames:3});
                evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:pos, to:tempVec, color:'WHITE', drawFrames:3});
            }

        }

        return terrainHeight;



    };

    groundAt = function(pos, dataStore) {
        return computeGroundAt(pos, dataStore);
    }

    updateWindowParameters = function(width, height, aspect, pxRatio) {
    //    console.log(width, height, aspect, pxRatio)
        this.threeSetup.setRenderParams(width, height, aspect, pxRatio);

    };

    registerPrerenderCallback = function(callback) {
        this.threeSetup.attachPrerenderCallback(callback);
    };

    unregisterPrerenderCallback = function(callback) {
        this.threeSetup.removePrerenderCallback(callback);
    };

    setCamera = function(camera) {
        this.camera = camera;
        this.threeSetup.setCamera(camera);
    };

    setCameraPos = function(x, y, z) {
        this.threeSetup.setCameraPosition(x, y, z);
    };

    cameraLookAt = function(x, y, z) {
        this.threeSetup.setCameraLookAt(x, y, z);
    };

    copyCameraLookAt = function(store) {
        store.copy(this.threeSetup.lookAt);
    };

    updateCamera = function() {
        this.threeSetup.updateCameraMatrix();
    };

    toScreenPosition = function(vec3, store) {
        return this.threeSetup.toScreenPosition(vec3, store);
    };

    testPosIsVisible = function(vec3) {
        return this.threeSetup.pointIsVisible(vec3);
    }

    testBoxIsVisible = function(boundingBox) {
        return this.threeSetup.boxIsVisible(boundingBox);
    }

    newCanvasTexture = function(canvas) {
        return this.threeTextureMaker.createCanvasTexture(canvas);
    };


    attachObjectToCamera = function(object) {
        //   ThreeSetup.addToScene(ThreeSetup.getCamera());
        this.threeSetup.addChildToParent(object, this.threeSetup.getCamera());
    };

    transformModel = function(model, px, py, pz, rx, ry, rz) {
        model.position.set(px, py, pz);
        model.rotation.set(rx, ry, rz, 'ZYX');
    };

    addToScene = function(threeObject) {
        if (threeObject.type === 'Object3D') {
            console.log("Add To Scene", threeObject);
        }

        this.threeSetup.addToScene(threeObject);
    };

    removeFromScene = function(threeObject) {
        this.scene.remove(threeObject);
    };

    showModel = function(obj3d) {
        this.threeSetup.addToScene(obj3d);
    };

    hideModel = function(obj3d) {
        this.threeSetup.removeModelFromScene(obj3d);
    };

    updateAnimationMixers = function(tpf) {
        for (let mx = 0; mx < this.animationMixers.length; mx ++) {
            this.animationMixers[mx].update(tpf);
        }
    };

    getGlobalUniforms = function() {
        return this.globalUniforms;
    };

    setGlobalUniform = function(uniformKey, values) {

        if (!this.globalUniforms[uniformKey]) {
            this.globalUniforms[uniformKey] = {value:{}};
        }

        if (typeof (values) === 'number') {
            this.globalUniforms[uniformKey].value = values;
        } else {
            for (let val in values) {
                this.globalUniforms[uniformKey].value[val] = values[val];
            }
        }
    };

    registerDynamicGlobalUniform = function(uniformKey, values) {

        if (this.frameRegs < 5) {
            let key = uniformKey+this.frameRegs;

            if (!this.dynamicGlobalUnifs[key]) {
                this.dynamicGlobalUnifs[key] = {value:{}}
            }

            for (let val in values) {
                this.dynamicGlobalUnifs[key].value[val] = values[val];
            }

            this.frameRegs++
        }

    };

    applyDynamicGlobalUniforms = function() {

        for (let val in ThreeAPI.dynamicGlobalUnifs) {
            ThreeAPI.setGlobalUniform(val, ThreeAPI.dynamicGlobalUnifs[val].value)
        }

        this.frameRegs = 0;
    };


    toRgb = function(r, g, b) {
        return 'rgb('+Math.floor(r*255)+','+Math.floor(g*255)+','+Math.floor(b*255)+')';
    };

    requestFrameRender = function(frame) {
    //
        cameraSpatialCursor.updateSpatialCursor();
    //    this.threeSetup.callClear();
        this.threeSetup.callPrerender(frame);

    };

    applyPostrenderUpdates() {
        this.dynamicMain.tickDynamicMain();
    }

}

export { ThreeAPI }
