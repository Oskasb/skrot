import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {Vector2, Vector3} from "three/webgpu";
import {GroundBoundLodBox} from "./GroundBoundLodBox.js";
import {MATH} from "../../../application/MATH.js";
import {gridIndexForPos} from "../../../application/utils/GridUtils.js";
import {lodGridCalls} from "./LodGridCalls.js";
import {setForestGrid} from "../woods/ForestLayout.js";
import {replantForest, startForestPhysics} from "../woods/ForestPhysics.js";
import {addDetailListener, isDetailed} from "../../../3d/three/terrain/TerrainStreaming.js";
import {getCamera} from "../../../3d/three/ThreeContext.js";
import {registerPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

let tempIndexVec2 = new Vector2();

let baseGridSize = 350;
let lodLevels = 8;
let gridRange = 0;

// Updates after a move: the view the boxes are tested with is a frame behind, so after a jump the first test is wrong.
const SETTLE_UPDATES = 3;

const OPEN_MS = 1; // of a frame, for what stands on squares that came into view: a turn brings in hundreds

class GroundBoundLodGrid {
    constructor(fileName) {

        let settings = {};

        let lastPos = new Vector3();
        let indexPos = new Vector2();

        let pointAheadOfCamera = new Vector3();

        let activeLodBoxes = [];
        const activeKeys = new Set(); // 'x_y' of their squares
        let waitingBoxes = [];        // active ones yet to be opened, the nearest last
        let inactiveLodBoxes = [];

        let deactivateBoxes = [];
        let cam = getCamera();

        let lastLookAt = new Vector3();
        let lastCamPos = new Vector3();
        let settle = 0;      // updates left to make without camera movement
        let skipped = false; // a box was left out: its ground has no detail yet

        function activateBoxAtIndex(indexPosVec2) {
            const key = indexPosVec2.x + '_' + indexPosVec2.y;
            if (activeKeys.has(key)) return;

            const side = settings['side_size'];
            if (!isDetailed((indexPosVec2.x + 0.5) * side, (indexPosVec2.y + 0.5) * side, side * 0.6)) {
                skipped = true;
                return;
            }

            if (inactiveLodBoxes.length === 0) {
                console.log("No more boxes...")
                return;
            }

            let box = inactiveLodBoxes.pop();
            box.call.setGridIndex(indexPosVec2);
            let isVisible = box.testLodBoxVisibility(cam.position);
            if (isVisible) {
                activeLodBoxes.push(box);
                activeKeys.add(key);
                waitingBoxes.push(box);
            } else {
                inactiveLodBoxes.push(box);
            }

        }

        function visibilityTestActiveBoxex() {
            for (let i = 0; i < activeLodBoxes.length; i++) {
                let lodBox = activeLodBoxes[i];
                let isVisible = lodBox.testLodBoxVisibility(cam.position)
                if (isVisible === false) {
                    deactivateBoxes.push(lodBox)
                }
            }

            while (deactivateBoxes.length) {
                let lodBox = deactivateBoxes.pop();
                MATH.splice(activeLodBoxes, lodBox);
                MATH.splice(waitingBoxes, lodBox);
                activeKeys.delete(lodBox.indexPos.x + '_' + lodBox.indexPos.y);
                lodBox.call.deactivateLodBox();
                inactiveLodBoxes.push(lodBox);
            }

        }

        function debugDrawActiveBoxes() {
            for (let i = 0; i < activeLodBoxes.length; i++) {
                activeLodBoxes[i].debugDrawLodBox();
            }
        }

        function openWaitingBoxes() {
            const start = performance.now();
            while (waitingBoxes.length && performance.now() - start < OPEN_MS) waitingBoxes.pop().call.openLodBox();
        }

        function updateIndexGrid() {

            skipped = false;
            let sideTiles = settings['grid_side_tiles']
            for (let i = 0; i < sideTiles; i++) {
                for (let j = 0; j < sideTiles; j++) {
                    tempIndexVec2.copy(indexPos);
                    tempIndexVec2.x += Math.floor(sideTiles*0.5 -i)
                    tempIndexVec2.y += Math.floor(sideTiles*0.5 -j)
                    activateBoxAtIndex(tempIndexVec2)
                }
            }

        }


        function update() {
            updateBoxes();
            openWaitingBoxes();
        }

        function updateBoxes() {

            let sideSize = settings['side_size']
            baseGridSize = sideSize;
            lodLevels = settings['lod_levels'];
            let gridTileSize = settings['grid_side_tiles']
            let gridTotalSize = sideSize * gridTileSize
            let centerDistanceMargined = (gridTotalSize - gridTileSize) * 0.5;

            pointAheadOfCamera.set(0, 0, -1);
            pointAheadOfCamera.applyQuaternion(cam.quaternion);
            pointAheadOfCamera.y = 0;
            // Straight down there is no ahead: the grid is centred on the camera.
            if (pointAheadOfCamera.lengthSq() < 0.0001) pointAheadOfCamera.set(0, 0, 0);
            pointAheadOfCamera.normalize();
            pointAheadOfCamera.multiplyScalar(centerDistanceMargined);
            pointAheadOfCamera.add(cam.position)

            let lookDist = MATH.distanceBetween(pointAheadOfCamera, lastLookAt)
            let camPosDist = MATH.distanceBetween(cam.position, lastCamPos)

            if (lookDist < sideSize * 0.5 && camPosDist < sideSize * 0.5) {
            //    debugDrawActiveBoxes()
                if (settle === 0) return;
                settle--;
            } else {
                settle = SETTLE_UPDATES;
                lastLookAt.copy(pointAheadOfCamera);
                lastCamPos.copy(cam.position)
            }

            gridIndexForPos(pointAheadOfCamera, indexPos, settings['side_size']);
            updateIndexGrid()
        //    let box = getActiveBoxAtPos(pointAheadOfCamera);

            visibilityTestActiveBoxex()

            const distance = (box) => box.center.distanceToSquared(cam.position);
            waitingBoxes.sort((a, b) => distance(b) - distance(a));

        }

        // Rebuild what the grid's LOD call spawns (forests) in the active boxes, from the current ground data:
        // close and reopen it per box, then re-test the box so the new content gets its LOD level.
        function refresh() {
            const lodCall = lodGridCalls[settings['register_lod_call']];
            if (!lodCall) return;
            replantForest();
            waitingBoxes = [];
            for (let i = 0; i < activeLodBoxes.length; i++) {
                const lodBox = activeLodBoxes[i];
                lodCall(lodBox, false);
                lodCall(lodBox, true);
                lodBox.lodLevel = 0;
                lodBox.testLodBoxVisibility(cam.position);
            }
        }

        // Update again without camera movement: the left out box may have its ground now.
        function onDetail() {
            if (skipped) lastLookAt.set(Infinity, Infinity, Infinity);
        }

        this.call = {
            refresh: refresh
        };

        function gridData(json) {
            for (let key in json) {
                settings[key] = json[key];
            }

            MATH.emptyArray(inactiveLodBoxes);
            MATH.emptyArray(activeLodBoxes);
            activeKeys.clear();
            waitingBoxes = [];

            const sideTiles = settings['grid_side_tiles']
            gridRange = sideTiles * settings['side_size'];

            for (let i = 0; i < sideTiles*sideTiles+1; i++) {
                let box = new GroundBoundLodBox(settings)
                inactiveLodBoxes.push(box);

            }

            setForestGrid(settings['side_size'], settings['config_file']);
            startForestPhysics();
            console.log("Ground bound grid settings", settings);
            registerPrerenderCallback(update);
            addDetailListener(onDetail);
        }

        jsonAsset(fileName, gridData)

    }
}

/** How far from the camera (m) the grid shows anything. */
function getGridRange() {
    return gridRange;
}

function getBaseGridSize() {
    return baseGridSize;
}

function minLodLevelByBoxSize(sizeVec) {
    const lsQ = Math.sqrt(sizeVec.lengthSq());
    const min = MATH.clamp(50 / lsQ, 0, lodLevels);
    return min;

}


export {
    GroundBoundLodGrid,
    getBaseGridSize,
    getGridRange,
    minLodLevelByBoxSize
}