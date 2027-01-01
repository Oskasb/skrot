import {ENUMS} from "../../../application/ENUMS.js";
import {getSetting} from "../../../application/utils/StatusUtils.js";
import {screenSize} from "./PropLod.js";

// Looks at every building and tree near the camera once a frame, so each can choose its version (PropLod).

const props = new Set();
let isRunning = false;

const eye = {
    position: null,
    fov: 50,
    detail: 1,      // the Lod Bias setting: 1 is neutral, higher keeps detail further away
    /** Size on screen of what fills a box, its diagonal given. */
    sizeOf: function(box, diagonal) {
        return screenSize(diagonal, box.distanceToPoint(eye.position), eye.fov) * eye.detail;
    },
    /** Size on screen of something at a point. */
    sizeAt: function(position, size) {
        return screenSize(size, position.distanceTo(eye.position), eye.fov) * eye.detail;
    }
};

function update() {
    const camera = ThreeAPI.getCamera();
    eye.position = camera.position;
    eye.fov = camera.fov / camera.zoom;
    eye.detail = getSetting(ENUMS.Settings.LOD_BIAS) / 50;
    for (const prop of props) prop.call.updateLod(eye);
}

/** prop.call.updateLod(eye) is called each frame. */
function addLodProp(prop) {
    props.add(prop);
    if (!isRunning) ThreeAPI.registerPrerenderCallback(update);
    isRunning = true;
}

function removeLodProp(prop) {
    props.delete(prop);
}

export { addLodProp, removeLodProp };
