import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {ENUMS} from "../ENUMS.js";
import {evt} from "../event/evt.js";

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
    debugDrawDynamicPoints,
    debugDrawDynamicPoint,
    debugDrawControllable,
    debugDrawToPos,
    debugDrawBuilding
}