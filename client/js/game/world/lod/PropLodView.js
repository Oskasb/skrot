import {ENUMS} from "../../../application/ENUMS.js";
import {getSetting} from "../../../application/utils/StatusUtils.js";
import {screenSize} from "./PropLod.js";

// Looks at the buildings and trees near the camera, so each can choose its version (PropLod): every building once a
// frame, and the trees, of which there are thousands, in turns.

const TURNS = 4; // frames in which every tree is looked at once

const props = new Set();
const inTurns = Array.from({length: TURNS}, () => new Set());
let turn = 0;
let nextGroup = 0;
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
    if (!isRunning) ThreeAPI.registerPrerenderCallback(update);
    isRunning = true;
}

function removeLodProp(prop) {
    props.delete(prop);
    for (const group of inTurns) group.delete(prop);
}

export { addLodProp, addLodPropInTurns, removeLodProp };
