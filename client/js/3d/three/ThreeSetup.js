
import {getSetting} from "../../application/utils/StatusUtils.js";
import {Frustum, Matrix4, Object3D, PerspectiveCamera, Scene, Sphere, Vector3} from "../../../../libs/three/Three.Core.js";
import {MATH} from "../../application/MATH.js";
import {WebGPURenderer} from "../../../../libs/three/Three.WebGPU.js";
import {ENUMS} from "../../application/ENUMS.js";
import {pipelineAPI} from "../../application/utils/DataUtils.js";
import {cameraConfig, renderConfig, toneMappingFor} from "./RenderConfig.js";
import {buildPipelinesInBackground} from "./BackgroundPipelines.js";
import {
    runCameraCallbacks, runClearCallbacks, runPostrenderCallbacks, runPrerenderCallbacks
} from "../../application/utils/FrameCallbacks.js";

const forward = new Vector3();
const toTarget = new Vector3();

class ThreeSetup {

    constructor() {

        this.scene = null;
        this.camera = null;
        this.renderer = null;

        this.addedObjects = 0;

        this.initTime = 0;

        this.postProcesses = [];
        this.tpf = 0;
        this.lastTime = 0;
        this.idle = 0;
        this.renderStart = 0;
        this.renderEnd = 0;
        this.lookAt = new Vector3();
        this.vector = new Vector3();
        this.tempObj = new Object3D();

        this.avgTpf = 0.1;

        this.sphere = new Sphere();
        this.frustum = new Frustum();
        this.frustumMatrix = new Matrix4();

    }

    addPostProcess(postProcess) {
        this.postProcesses.push(postProcess);
    }

    callClear() {
        runClearCallbacks(this.tpf);
    }

    callPrerender(frame) {
        //    requestAnimationFrame( ThreeSetup.callPrerender );

        let time = frame.systemTime;
        this.tpf = time - this.lastTime;

        //    if (tpf < 0.03) return;

        this.idle = (performance.now()) - this.renderEnd;
        this.prenderStart = performance.now();
    //    PipelineAPI.setCategoryKeyValue('STATUS', 'TIME_ANIM_IDLE', this.idle);

        this.lastTime = time;

        this.avgTpf = this.tpf*0.2 + this.avgTpf*0.8;

        runPrerenderCallbacks(this.avgTpf);

        if (this.camera) {
            runCameraCallbacks(this.camera);
            this.callRender(this.scene, this.camera);
        }


    };


    callRender(scn, cam) {

        this.renderStart = performance.now();

        if (!this.rendererReady) return; // WebGPU backend still initializing (renderer.init())

        if (this.postProcesses.length === 0) {
            this.renderer.render(scn, cam);
        } else {
            for (let i = 0;i<this.postProcesses.length; i++) {
                this.postProcesses[i].render();
            }
        }

        this.renderEnd = performance.now();
        this.callClear();
        this.callPostrender();
        this.postRenderTime = performance.now() - this.renderEnd;
    };

    callPostrender() {


    //    PipelineAPI.setCategoryKeyValue('STATUS', 'TIME_ANIM_RENDER', this.renderEnd - this.renderStart);
        runPostrenderCallbacks(this.avgTpf);

    };


    getTotalRenderTime() {
        return this.renderEnd;
    };

    initThreeRenderer(pxRatio, antialias, containerElement, store) {

            let scene = new Scene();
            scene.matrixWorldAutoUpdate = false;
            //     console.log("Three Camera:", camera);
        // Hack the context attributes to prevent canvas alpha
        let pxScale = getSetting(ENUMS.Settings.RENDER_SCALE);

        const lens = cameraConfig.lens; // config_camera (Client applies the doc when it loads)
        const camera = new PerspectiveCamera( lens.fov, window.innerWidth / window.innerHeight, lens.near, lens.far );

           let renderer = new WebGPURenderer( { antialias:antialias, alpha:false, devicePixelRatio: pxRatio, reversedDepthBuffer: true, sortObjects: true }); // trackTimestamp was removed in r188 (GPUTimer replaces it)
            // Model-view matrices are multiplied on the CPU (64-bit), so plain meshes don't jitter far from the origin.
            // Instanced / batched meshes still hold absolute 32-bit positions and are not helped by this.
            renderer.highPrecision = true;
            renderer.setSize( window.innerWidth / pxScale, window.innerHeight / pxScale);
            renderer.toneMapping = toneMappingFor(renderConfig.toneMapping);
            store.scene = scene;
            store.camera = camera;
            store.renderer = renderer;

            this.camera = camera;
            this.scene = scene;
            this.renderer = renderer;
            this.rendererReady = false;
            renderer.init().then(() => {
                buildPipelinesInBackground(renderer, scene);
                this.rendererReady = true;
            });

        pipelineAPI.setCategoryKeyValue('SYSTEM', 'SCENE', scene);
        pipelineAPI.setCategoryKeyValue('SYSTEM', 'RENDERER', renderer);
        containerElement.appendChild(renderer.domElement);
        return store;
    };

    pointIsVisible(vec3) {
        return this.frustum.containsPoint(vec3)
    }

    sphereIsVisible(sphere) {
        return this.frustum.intersectsSphere(sphere)
    }

    boxIsVisible(box) {
        return this.frustum.intersectsBox(box)
    }

    toScreenPosition(vec3, store) {

        forward.set(0, 0, 1);
        forward.applyQuaternion(this.camera.quaternion);
        toTarget.copy(vec3);
        toTarget.sub(this.camera.position);
        toTarget.normalize();


        let angle = forward.dot(toTarget);


        if (!store) {
            store = forward;
        }

        this.tempObj.position.copy(vec3);



        //    tempObj.updateMatrixWorld();
        this.tempObj.getWorldPosition(this.vector)
        this.vector.project(this.camera);


        store.x = this.vector.x * 0.83 *0.5;
        store.y = this.vector.y * 0.5 * 0.83;
        store.z = this.vector.z * 0;

        if (angle > 0.0) {
            store.x *= -angle;
            store.y *= -1;
        }

        if (!this.pointIsVisible(this.tempObj.position)) {
            store.z = -100000;
        }


     //   GameScreen.fitView(store);

        return store;
    };



    cameraTestXYZRadius(vec3, radius) {
        this.sphere.center.copy(vec3);
        this.sphere.radius = radius;
        return this.frustum.intersectsSphere(this.sphere);
    };

    calcDistanceToCamera(vec3) {
        this.vector.copy(vec3);
        return this.vector.distanceTo(this.camera.position);
    };


    sampleCameraFrustum(store) {

    };

    setCamera(camera) {
     //   console.log("Set Camera", camera);
        this.camera = camera;
    };

    setCameraPosition(px, py, pz) {
        this.camera.position.x = px;
        this.camera.position.y = py;
        this.camera.position.z = pz;
    };

    setCameraUp(vec3) {
        this.camera.up.copy(vec3);
    }

    setCameraLookAt(x, y, z) {
        this.lookAt.set(x, y, z);
        this.camera.lookAt(this.lookAt)
    };

    getCameraLookAt() {
        return this.lookAt;
    };

    updateCameraMatrix() {

        //    camera.updateProjectionMatrix();

        this.camera.updateMatrixWorld(true);
        this.frustum.setFromProjectionMatrix(this.frustumMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
        this.camera.needsUpdate = true;

        for (let i = 0; i < this.camera.children.length; i++) {
            this.camera.children[i].updateMatrixWorld(true);
        }

    };


    addChildToParent(child, parent) {
        if (child.parent) {
            child.parent.remove(child);
        }
        parent.add(child);
    };

    addToScene(object3d) {
        this.scene.add(object3d);
        return object3d;
    };

    getCamera() {
        return this.camera;
    };

    removeModelFromScene(model) {
        if (model.parent) {
            model.parent.remove(model);
        }

        this.scene.remove(model);
    };

    setRenderParams(width, height, aspect, pxRatio) {
        if (this.renderer) {
            this.renderer.setSize( width, height);
            this.renderer.setPixelRatio( pxRatio );
            this.camera.aspect = aspect;
            this.camera.updateProjectionMatrix();
        }
    };

    getSceneChildrenCount() {
        return this.scene.children.length;
    };



    getInfoFromRenderer(source, key) {
        if (!key) return this.renderer.info[source];
        return this.renderer.info[source][key];
    };

}

export { ThreeSetup }