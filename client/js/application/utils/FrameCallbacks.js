// What runs every frame, in the order it was added: before the frame is drawn (prerender), once its camera is final
// (camera) and after it is drawn (postrender; clear: the debug lines). ThreeSetup.js runs them; the widget layout tool
// does without a renderer.

import {MATH} from "../MATH.js";

const prerenderCallbacks = [];
const cameraCallbacks = [];
const postrenderCallbacks = [];
const clearCallbacks = [];
let prerenderIndex = -1; // of the callback that runs now

const addOnce = (list, callback) => {
    if (list.indexOf(callback) === -1) list.push(callback);
};

/** callback(tpf) each frame, tpf: the smoothed frame time in seconds. */
function addPrerenderCallback(callback) {
    addOnce(prerenderCallbacks, callback);
}

/** The same, for callers that should not add theirs twice: says so in the console. */
function registerPrerenderCallback(callback) {
    if (prerenderCallbacks.indexOf(callback) !== -1) {
        console.log("Callback already installed");
        return;
    }
    prerenderCallbacks.push(callback);
}

function unregisterPrerenderCallback(callback) {
    const index = prerenderCallbacks.indexOf(callback);
    if (index === -1) return;
    prerenderCallbacks.splice(index, 1);
    if (index <= prerenderIndex) prerenderIndex--;
}

/** callback(camera) each frame after every prerender callback: what it draws fits the camera of that very frame. */
function addCameraCallback(callback) {
    addOnce(cameraCallbacks, callback);
}

function removeCameraCallback(callback) {
    MATH.splice(cameraCallbacks, callback);
}

function addPostrenderCallback(callback) {
    addOnce(postrenderCallbacks, callback);
}

function unregisterPostrenderCallback(callback) {
    MATH.splice(postrenderCallbacks, callback);
}

function addOnClearCallback(callback) {
    addOnce(clearCallbacks, callback);
}

function removeOnClearCallback(callback) {
    MATH.splice(clearCallbacks, callback);
}

function runPrerenderCallbacks(tpf) {
    // Callbacks remove themselves and others while this runs (unregisterPrerenderCallback): none may be skipped by it.
    for (prerenderIndex = 0; prerenderIndex < prerenderCallbacks.length; prerenderIndex++) {
        prerenderCallbacks[prerenderIndex](tpf);
    }
    prerenderIndex = -1;
}

function runCameraCallbacks(camera) {
    for (let i = 0; i < cameraCallbacks.length; i++) cameraCallbacks[i](camera);
}

function runPostrenderCallbacks(tpf) {
    for (let i = 0; i < postrenderCallbacks.length; i++) postrenderCallbacks[i](tpf);
}

function runClearCallbacks(tpf) {
    for (let i = 0; i < clearCallbacks.length; i++) clearCallbacks[i](tpf);
}

export {
    addPrerenderCallback,
    registerPrerenderCallback,
    unregisterPrerenderCallback,
    addCameraCallback,
    removeCameraCallback,
    addPostrenderCallback,
    unregisterPostrenderCallback,
    addOnClearCallback,
    removeOnClearCallback,
    runPrerenderCallbacks,
    runCameraCallbacks,
    runPostrenderCallbacks,
    runClearCallbacks
}
