import {ENUMS} from "../../../application/ENUMS.js";
import {getSetting} from "../../../application/utils/StatusUtils.js";
import {screenSize} from "../lod/PropLod.js";

// Looks at every building of the sites near the camera once a frame, so each can choose its version (PropLod).

const buildings = new Set();
let isRunning = false;

const eye = {
    position: null,
    fov: 50,
    detail: 1,      // the Lod Bias setting: 1 is neutral, higher keeps detail further away
    /** Size on screen of what fills a box, its diagonal given. */
    sizeOf: function(box, diagonal) {
        return screenSize(diagonal, box.distanceToPoint(eye.position), eye.fov) * eye.detail;
    }
};

function update() {
    const camera = ThreeAPI.getCamera();
    eye.position = camera.position;
    eye.fov = camera.fov / camera.zoom;
    eye.detail = getSetting(ENUMS.Settings.LOD_BIAS) / 50;
    for (const building of buildings) building.call.updateLod(eye);
}

function addBuildingLod(building) {
    buildings.add(building);
    if (!isRunning) ThreeAPI.registerPrerenderCallback(update);
    isRunning = true;
}

function removeBuildingLod(building) {
    buildings.delete(building);
}

export { addBuildingLod, removeBuildingLod };
