import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {MATH} from "../../application/MATH.js";
import {Quaternion} from "../../../../libs/three/math/Quaternion.js";
import {Object3D} from "../../../../libs/three/core/Object3D.js";
import {getGamePlayer} from "../../application/utils/GameUtils.js";
import {cameraConfig} from "../three/RenderConfig.js";

// Orbit limits and followed points per mode: config_camera modes.
const modes = cameraConfig.modes;

let lastTargetPos = new Vector3();
let lastCamPos = new Vector3();
let posFrameDelta = new Vector3();
let tempVec = new Vector3();
let tempVec2 = new Vector3()
let tempQuat = new Quaternion();
let tempObj = new Object3D();


// A camera kept from going through walls: the distance the player chose, and the one it has for now.
const blocked = {wanted:0, shown:0, last:0, frame:0}; // shown 0: nothing is in the way; last: the distance in that frame
const OPENING_SPEED = 4; // how fast it goes back out once there is room, part of the way per s

/** Gives the camera back the distance the player chose, and what they zoomed since. */
function releaseCamera(orbitControls) {
    // Another mode had the camera meanwhile, and left it where it wants.
    if (getFrame().frame - blocked.frame > 2) blocked.shown = blocked.last = 0;
    blocked.frame = getFrame().frame;
    if (blocked.shown === 0) return;
    const {camera, target} = orbitControls;
    tempVec2.subVectors(camera.position, target);
    tempVec2.multiplyScalar(blocked.wanted / blocked.shown);
    camera.position.copy(target).add(tempVec2);
    blocked.shown = 0;
}

/** Moves the camera up to what is between it and a point that can tell (DynamicPoint clearDistance). */
function blockCamera(orbitControls, point) {
    const {camera, target} = orbitControls;
    const wanted = camera.position.distanceTo(target);
    const clear = Math.max(0.05, Math.min(wanted, point.clearDistance(camera.position)));
    const last = blocked.last || wanted;
    const shown = clear < last ? clear : Math.min(clear, last + (clear - last) * Math.min(1, getFrame().tpf * OPENING_SPEED) + 0.01);
    blocked.last = shown;
    if (shown >= wanted) return;
    blocked.wanted = wanted;
    blocked.shown = shown;
    tempVec2.subVectors(camera.position, target).multiplyScalar(shown / wanted);
    camera.position.copy(target).add(tempVec2);
}

/** A character that walks: its view point can tell what is between it and the camera. */
function isOnFoot(controllable) {
    return !!controllable?.getDynamicPoint?.(modes.CAM_ORBIT.point)?.clearDistance;
}

function CAM_ORBIT(controllable, orbitControls) {
    const cfg = modes.CAM_ORBIT;
    const pointName = cfg.point;
    let viewPoint = null;
    releaseCamera(orbitControls);
    lastCamPos.copy(orbitControls.target);
    if (controllable !== null) {
        const point = controllable.getDynamicPoint(pointName);
        if (!point) {
            return;
        }
        point.updateDynamicPoint()
        tempVec.set(0, 1, 0);
        orbitControls.target.copy(point.getPos());
        viewPoint = point;
    } else {
        orbitControls.target.copy(getGamePlayer().getPos())
    }

        posFrameDelta.subVectors(orbitControls.target, lastCamPos)
        orbitControls.camera.position.add(posFrameDelta);

        orbitControls.camera.up.copy(tempVec)
        orbitControls.minDistance = cfg.min;
        orbitControls.maxDistance = cfg.max;
        orbitControls.update();
        if (viewPoint?.clearDistance) blockCamera(orbitControls, viewPoint);
        else blocked.last = 0;
        lastCamPos.copy(orbitControls.camera.position);


}

function CAM_FOLLOW(controllable, orbitControls) {
    const tpf = getFrame().tpf;
    const cfg = modes.CAM_FOLLOW;
    const pointName = cfg.point;
    const point = controllable.getDynamicPoint(pointName);
    point.updateDynamicPoint()
    tempVec.set(0, 1, 0);
    tempVec.applyQuaternion(point.getQuat())
    tempObj.lookAt(tempVec);

    lastCamPos.copy(orbitControls.target);
    tempVec.multiplyScalar(cfg.lead)

    orbitControls.target.copy(point.getPos());
    orbitControls.target.add(tempVec)
    posFrameDelta.subVectors(orbitControls.target, lastCamPos)

    orbitControls.camera.up.lerp(tempVec, tpf)
    orbitControls.minDistance = cfg.min;
    orbitControls.maxDistance = cfg.max;
    orbitControls.update();
    lastCamPos.copy(orbitControls.camera.position);
}

function CAM_PILOT(controllable, orbitControls) {

    const tpf = getFrame().tpf;
    const cfg = modes.CAM_PILOT;
    const pointName = cfg.point;
    const point = controllable.getDynamicPoint(pointName);
    point.updateDynamicPoint()
    tempVec.set(0, 1, 0);

    if (orbitControls._pointers.length !== 0) {
        lastCamPos.copy(orbitControls.target);
        orbitControls.target.copy(point.getPos());
        posFrameDelta.subVectors(orbitControls.target, lastCamPos)
        orbitControls.camera.position.add(posFrameDelta);
        tempVec.applyQuaternion(point.getQuat())
        orbitControls.camera.up.copy(tempVec)
        orbitControls.update();
    } else {
        tempVec.applyQuaternion(point.getQuat())
        orbitControls.target.copy(point.getPos());
        orbitControls.camera.up.copy(tempVec)
        //  orbitControls.camera.quaternion.slerp(tempObj.quaternion, MATH.clamp(tpf * 2, 0, 0.5) )
        orbitControls.minDistance = cfg.min;
        orbitControls.maxDistance = cfg.max;
        orbitControls.update();
        lastCamPos.copy(orbitControls.camera.position);
    }


}

function CAM_WORLD(targetPos, orbitControls) {
    orbitControls.minDistance = modes.CAM_WORLD.min;
    orbitControls.maxDistance = modes.CAM_WORLD.max;
    lastCamPos.copy(orbitControls.target);
    orbitControls.target.copy(targetPos);
    posFrameDelta.subVectors(orbitControls.target, lastCamPos)
    orbitControls.camera.position.add(posFrameDelta);
    orbitControls.update();
    lastCamPos.copy(orbitControls.camera.position);
}

function CAM_POINT(controllable, orbitControls, pointName, params) {
    if (!controllable) return; // the scenario changed while its camera was being set
    const tpf = getFrame().tpf;
    const point = controllable.getDynamicPoint(pointName);
    point.updateDynamicPoint()
    tempVec.set(0, 1, 0);
    lastTargetPos.copy(orbitControls.target);
    orbitControls.target.copy(point.getPos());
    posFrameDelta.subVectors(orbitControls.target, lastTargetPos)
    orbitControls.camera.position.add(posFrameDelta);


    if (params['local_up']) {
        tempVec.applyQuaternion(point.getQuat())
    }

    orbitControls.camera.up.copy(tempVec)
    orbitControls.minDistance = params.min || modes.CAM_POINT.min;
    orbitControls.maxDistance = params.max || modes.CAM_POINT.max;

    orbitControls.update();

    if (params['is_local']) {
        if (Math.abs(posFrameDelta.y) > 2) {
            posFrameDelta.y = 0;
        }
        orbitControls.camera.position.y += posFrameDelta.y;
    }

    lastCamPos.copy(orbitControls.camera.position);
}

const cameraFunctions = {}
cameraFunctions['CAM_ORBIT'] = CAM_ORBIT
cameraFunctions['CAM_FOLLOW'] = CAM_FOLLOW
cameraFunctions['CAM_PILOT'] = CAM_PILOT
cameraFunctions['CAM_WORLD'] = CAM_WORLD
cameraFunctions['CAM_POINT'] = CAM_POINT

export {cameraFunctions, isOnFoot}