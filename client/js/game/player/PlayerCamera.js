import {OrbitControls} from "../../../../libs/jsm/controls/OrbitControls.js";
import {ENUMS} from "../../application/ENUMS.js";
import {evt} from "../../application/event/evt.js";
import {cameraFunctions, isOnFoot} from "../../3d/camera/CameraFunctions.js";
import {Vector3} from "three/webgpu";
import {MATH} from "../../application/MATH.js";
import {getCameraCursor} from "../../3d/three/ThreeContext.js";
import {registerPrerenderCallback} from "../../application/utils/FrameCallbacks.js";


const lowFreqSpatialCallbacks = [];
const lowResPoint = [0, 0, 0];
const tempVec = new Vector3()
const START_OFFSET = new Vector3(-33, 11, -40); // of the camera from what it looks at

class PlayerCamera {
    constructor(camera, renderer, player) {

        const orbitControls = new OrbitControls( camera, renderer.domElement );

        orbitControls.camera = camera;
        let camFunction = null;
        let selectedPoint = null;
        let params = null;
        let currentControllable = null;
        let scriptedView = null; // has the camera instead of the player while it is set

        const distanceTraveledTestVec3 = new Vector3();

        function updateCamera() {


            if (scriptedView !== null) {
                scriptedView(camera, orbitControls.target);
                camera.up.set(0, 1, 0);
                camera.lookAt(orbitControls.target);
            } else if (camFunction !== null) {
                const target = player.call.getPlayerControllable()
                if (currentControllable !== target) {
                    camFunction = 'CAM_ORBIT';
                    currentControllable = target;
                    return;
                }
                cameraFunctions[camFunction](target, orbitControls, selectedPoint, params)
            } else if (isOnFoot(player.call.getPlayerControllable())) {
                cameraFunctions['CAM_ORBIT'](player.call.getPlayerControllable(), orbitControls)
            } else {
                cameraFunctions['CAM_WORLD'](player.call.getObj3d().position, orbitControls)
            }
            getCameraCursor().getPos().copy(orbitControls.target)

            if (MATH.distanceBetween(camera.position, distanceTraveledTestVec3) > 100) {
                distanceTraveledTestVec3.copy(camera.position)
                MATH.posToLowResPoint(camera.position, lowResPoint)
                MATH.callAll(lowFreqSpatialCallbacks, lowResPoint)
            }

        }

        /** The view the application starts with, at a position: no mode selected, following the player. */
        orbitControls.resetView = function(position) {
            camFunction = null;
            selectedPoint = null;
            params = null;
            currentControllable = null;
            camera.up.set(0, 1, 0);
            orbitControls.minDistance = 0;
            orbitControls.maxDistance = Infinity;
            orbitControls.target.copy(position);
            camera.position.copy(position).add(START_OFFSET);
            getCameraCursor().getPos().copy(orbitControls.target)
            player.call.getObj3d().position.copy(orbitControls.target)
            orbitControls.update();
        }

        /** view(camera, lookAt), each frame: sets the camera's position and the point it looks at. null: the player's again. */
        orbitControls.setScriptedView = function(view) {
            scriptedView = view;
            orbitControls.enabled = view === null;
        }

        orbitControls.isScripted = function() {
            return scriptedView !== null;
        }

        function initCamera() {
            orbitControls.resetView(tempVec.set(1402, 41, 3565));
            registerPrerenderCallback(updateCamera);
        }

        function setCameraSelection(mode) {
            console.log("setCameraSelection", mode)
            if (typeof (mode.select) === 'string') {
                camFunction = mode.select;
            } else {
                if (mode.select['point']) {
                    selectedPoint = mode.select['point'];
                    params = mode.select
                    camFunction = 'CAM_POINT'
                    orbitControls.minDistance = params.init || 25;
                    orbitControls.maxDistance = params.init || 25;
                    orbitControls.update();
                }
            }

        }

        evt.on(ENUMS.Event.CAMERA_SELECTION, setCameraSelection);

        initCamera();
        return orbitControls;
    }



}

function registerLowFrequencySpatialCallback(cb) {
    if (lowFreqSpatialCallbacks.indexOf(cb) === -1) {
        lowFreqSpatialCallbacks.push(cb);
    }
}

/** Run the low-frequency spatial callbacks for a world position (what PlayerCamera does as the camera moves). */
function notifyLowFrequencySpatial(pos) {
    const lowRes = [0, 0, 0];
    MATH.posToLowResPoint(pos, lowRes);
    MATH.callAll(lowFreqSpatialCallbacks, lowRes);
}

export {
    PlayerCamera,
    registerLowFrequencySpatialCallback,
    notifyLowFrequencySpatial
};