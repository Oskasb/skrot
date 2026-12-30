import {Object3D} from "../../../../libs/three/core/Object3D.js";
import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {ENUMS} from "../ENUMS.js";
import {pipelineAPI} from "./DataUtils.js";
import {evt} from "../event/evt.js";

let cache = {};
let callbacks = {};
let paramsMap = {};

let tempObj = new Object3D();
let tempObj2 = new Object3D();
let tempVec = new Vector3();
let tempVec2 = new Vector3();

if (typeof (window) !== 'undefined') {
    const queryString = window.location.search;
    const urlParams = new URLSearchParams(queryString);

    const entries = urlParams.entries();


    for (const entry of entries) {
        if (entry[1] === 'true') {
            paramsMap[entry[0]] = true;
        } else {
            paramsMap[entry[0]] = entry[1];
        }
    }
    console.log("urlParams:", paramsMap);
}



function trackDebugConfig(folder, key, value) {
    if (!cache['DEBUG']) {
        cache = pipelineAPI.getCachedConfigs();
        if (!cache['DEBUG']) {
            cache.DEBUG = {};
        }
    }
    if (!cache.DEBUG[folder]) {
        cache.DEBUG[folder] = {}
    }

    cache.DEBUG[folder][key] = value;
}

let e = {};

function isDev() { // set from URL Param ? dev=true
    if (paramsMap['dev'] === true) {
        return true
    } else {
        return false
    }
}

function applyVariation(id) {
    return getUrlParam(id)
}

function getUrlParam(param) {
    if (paramsMap[param] === true) {
        return true
    } else {
        return false
    }
}

let lineEvt = {
    color:"CYAN",
    to:new Vector3(),
    from:new Vector3()
};
let xEvt = {pos:new Vector3(), color:"ORANGE", size:0.1};


function debugDrawDynamicPoint(dynamicPoint) {
    dynamicPoint.updateDynamicPoint();
    let obj3d = dynamicPoint.getObj3d();
    xEvt.pos.copy(obj3d.position);
    evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS,xEvt)

    lineEvt.to.set(0, 0, 1);
    lineEvt.to.applyQuaternion(obj3d.quaternion);
    lineEvt.to.add(obj3d.position);
    lineEvt.from.copy(obj3d.position);
    lineEvt.color = 'CYAN';
    evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt);
    lineEvt.to.set(0, 0.5, 0);
    lineEvt.to.applyQuaternion(obj3d.quaternion);
    lineEvt.to.add(obj3d.position);
    lineEvt.color = 'GREEN';
    evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt)
    lineEvt.to.set(0.5, 0, 0);
    lineEvt.to.applyQuaternion(obj3d.quaternion);
    lineEvt.to.add(obj3d.position);
    lineEvt.color = 'RED';
    evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineEvt)
}

function debugDrawDynamicPoints(dynamicPoints) {

    for (let i = 0; i < dynamicPoints.length; i++) {
        debugDrawDynamicPoint(dynamicPoints[i])
    }

}

function debugDrawControllable(controllable) {
    debugDrawDynamicPoints(controllable.getAssetInstance().dynamicPoints)
}

const lineE = {}

function debugDrawToPos(pos, color) {
    lineE.from = ThreeAPI.getCameraCursor().getPos();
    lineE.to = pos;
    lineE.color = color || 'CYAN',
    evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, lineE)
}

function debugDrawBuilding(building, color) {
    building.call.debugDrawStructures(color);
}

export {
    isDev,
    applyVariation,
    trackDebugConfig,
    getUrlParam,
    debugDrawDynamicPoints,
    debugDrawDynamicPoint,
    debugDrawControllable,
    debugDrawToPos,
    debugDrawBuilding
}