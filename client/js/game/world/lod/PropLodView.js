import {ENUMS} from "../../../application/ENUMS.js";
import {getSetting} from "../../../application/utils/StatusUtils.js";
import {screenSize} from "./PropLod.js";
import {getCamera} from "../../../3d/three/ThreeContext.js";
import {registerPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

// Looks at the buildings and trees near the camera, so each can choose its version (PropLod): every building once a
// frame, and the trees, of which there are thousands, in turns.

const TURNS = 4; // frames in which every tree is looked at once

const WORK_MS = 1;

const props = new Set();
const inTurns = Array.from({length: TURNS}, () => new Set());
let turn = 0;
let nextGroup = 0;
let isRunning = false;

const eye = {
    position: null,
    fov: 50,
    time: 0,        // s
    workStart: 0,   // ms: when a building first made or removed structures in this frame
    detail: 1,      // the Lod Bias setting: 1 is neutral, higher keeps detail further away
    /** Whether a building may make or remove another structure in this frame: flying into a city brings in many. */
    hasTime: function() {
        if (eye.workStart === 0) {
            eye.workStart = performance.now();
            return true;
        }
        return performance.now() - eye.workStart < WORK_MS;
    },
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
    const camera = getCamera();
    eye.position = camera.position;
    eye.fov = camera.fov / camera.zoom;
    eye.time = performance.now() / 1000;
    eye.workStart = 0;
    eye.detail = getSetting(ENUMS.Settings.LOD_BIAS) / 50;
    for (const prop of props) prop.call.updateLod(eye);
    turn = (turn + 1) % TURNS;
    for (const prop of inTurns[turn]) prop.call.updateLod(eye);
}

/** prop.call.updateLod(eye) is called each frame. */
function addLodProp(prop) {
    props.add(prop);
    start();
}

/** The same every TURNS frames. */
function addLodPropInTurns(prop) {
    if (inTurns.some((group) => group.has(prop))) return;
    inTurns[nextGroup].add(prop);
    nextGroup = (nextGroup + 1) % TURNS;
    start();
}

function start() {
    if (!isRunning) registerPrerenderCallback(update);
    isRunning = true;
}

function removeLodProp(prop) {
    props.delete(prop);
    for (const group of inTurns) group.delete(prop);
}

export { addLodProp, addLodPropInTurns, removeLodProp };
