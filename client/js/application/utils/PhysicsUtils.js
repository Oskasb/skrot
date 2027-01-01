import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {Object3D} from "../../../../libs/three/core/Object3D.js";

import {ENUMS} from "../ENUMS.js";
import {getSetting} from "./StatusUtils.js";
import {evt} from "../event/evt.js";
import {MATH} from "../MATH.js";

const zero = [0, 0, 0];
const tempRot = [];
const tempObj = new Object3D();
const tempVec = new Vector3();
const tempPos = new Vector3()
const tempVec2 = new Vector3();
const tempVec3 = new Vector3();
const tempVec4 = new Vector3();
const tempVec5 = new Vector3();
const tempContactPoint = new Vector3()
const normalStore = new Vector3();
const tempNormal = new Vector3()
const tempFrom = new Vector3();
const tempTo = new Vector3();
const tempVel = new Vector3();
const tempAngVel = new Vector3();

const probeResult = {
    halted:false,
    blocked:false,
    requiresLeap:false,
    hitNormal:new Vector3(),
    from:new Vector3(),
    to:new Vector3(),
    translation:new Vector3(),
    destination:new Vector3()
}

const bodyActivationCBs = {};

let physicalWorld;

function setPhysicalWorld(wrld) {
    physicalWorld = wrld;
}

function getPhysicalWorld() {
    return physicalWorld
}
function removePhysicalModel(physicalModel) {
    getPhysicalWorld().removePhysicalModel(physicalModel);
    physicalModel.deactivatePhysicalModel();

}



function rayTest(from, to, contactPointStore, contactNormal, debugDraw, staticOnly) {
    if (!contactNormal) {
        contactNormal = tempVec5;
    }

    if (!contactPointStore) {
        contactPointStore = tempContactPoint;
    }

    debugDraw = debugDraw || getSetting(ENUMS.Settings.DEBUG_VIEW_RAYCASTS);
//    evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:from, to:to, color:'GREEN'});

    tempTo.copy(to).sub(from);
    let hit = AmmoAPI.raycastPhysicsWorld(from, tempTo, contactPointStore, contactNormal, debugDraw, staticOnly)

    if (debugDraw) {
        if (hit) {
            tempVec.copy(tempTo)
        //    console.log(hit)
        //    evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:from, to:contactPointStore, color:'RED'});

            evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos: contactPointStore, color:'YELLOW', size:0.1})
            tempVec.copy(contactNormal).add(contactPointStore)
            evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:contactPointStore, to:tempVec, color:'CYAN'});
        } else {
        //    evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:from, to:to, color:'BLUE'});
        }
    }

    return hit;
}

function rayAllIntersects(from, to) {
    tempTo.copy(to).sub(from);
    return AmmoAPI.raycastAllIntersectingBodies(from, tempTo)
}

function ammoTranformToObj3d(trx, obj3d) {
    let p = trx.getOrigin();
    let q = trx.getRotation();

    obj3d.position.set(p.x(), p.y(), p.z());
    obj3d.quaternion.set(q.x(), q.y(), q.z(), q.w());
}

function bodyTransformToObj3d(body, obj3d, debugDraw) {
    let ms = body.getMotionState();

    let TRANSFORM_AUX = AmmoAPI.getAuxTransform();

    ms.getWorldTransform(TRANSFORM_AUX);
    let p = TRANSFORM_AUX.getOrigin();
    let q = TRANSFORM_AUX.getRotation();

    obj3d.position.set(p.x(), p.y(), p.z());
    obj3d.quaternion.set(q.x(), q.y(), q.z(), q.w());
 //   obj3d.rotateY(Math.PI)
 //   if (debugDraw) {
//       evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:ThreeAPI.getCameraCursor().getPos(), to:obj3d.position, color:'YELLOW'});
 //   }

}

function transformBody(objd3, body) {
     AmmoAPI.setBodyTransform(body, objd3.position, objd3.quaternion);
}

function setBodyVelocity(body, vel) {
  //  const ammoVel = body.getLinearVelocity();
    const VECTOR_AUX = AmmoAPI.getAuxVector3();
    VECTOR_AUX.setX(vel.x*2);
    VECTOR_AUX.setY(vel.y*2);
    VECTOR_AUX.setZ(vel.z*2);
    body.activate();
    body.setLinearVelocity(VECTOR_AUX)
}

let step = 0;
function detectFreeSpaceAbovePoint(point, marginHeight, contactPoint, contactNormal, maxSteps, debugDraw) {

    tempPos.copy(point);
    tempPos.y = point.y + marginHeight;

    let hit = rayTest(tempPos, point, contactPoint, contactNormal, debugDraw, true);
    if (hit) {
        step++;
        if (step > maxSteps) {
            return hit;
        } else {
    //        console.log(step);
            return detectFreeSpaceAbovePoint(contactPoint, marginHeight, contactPoint, contactNormal, maxSteps, debugDraw)
        }
    }
    step = 0;
}

function getBodyPointer(body) {
    return body.kB;
}

function getBodyByPointer(ptr) {
    return AmmoAPI.getBodyByPointer(ptr)
}

function getModelByBodyPointer(ptr) {
    let world = getPhysicalWorld();

    if (world.terrainBody.kB === ptr) {
        return world.terrainBody;
    }
    let models = world.physicalModels;
    for (let i = 0; i < models.length; i++){
        let model = models[i];
        let bodies = model.rigidBodies;
        for (let j = 0; j < bodies.length;j++) {
            let body = bodies[j];
            if (body.kB === ptr) {
                return model;
            }
        }

    }
    console.log("no body found for pointer ", ptr);
}

let obstructHhitCb = function(hit) {
    let world = getPhysicalWorld();
 //   console.log(hit);
    let ptr = hit.kB;

//    hit.__destroy__();
    if (ptr === getTerrainBodyPointer()) {
        //    viewObstuctionTest(hit.position, ThreeAPI.getCamera().position, obstructHhitCb);
        return ptr;
    }

    let physicalModel = getModelByBodyPointer(ptr);

    if (!physicalModel) {
        console.log("Hit nothing ", ptr)
        return ptr;
    }

    let model = physicalModel.call.getModel();

    if (!model) {
        model = physicalModel.call.getInstance();
        if (!model) {
            //    console.log("no instance hit (box model)", ptr, physicalModel)
            return ptr;
        }
    }

    if (world.viewObstuctingModels.indexOf(model) === -1) {
        world.viewObstuctingModels.push(model)

        model.call.viewObstructing(true)
    }

}

let lastFrom = null;

function viewObstuctionTest(from, to, hitCb) {

    frameTests++;
    if (frameTests > maxTests) {
        console.log("View Obstruct test max")
        return;
    }
    let hits = rayAllIntersects(from, to);
    while (hits.length) {
        let hit = hits.pop();
        let body = getBodyByPointer(hit);
        if (body) {
            if (body.isStaticObject()) {
                hitCb(hit);
            }
        }


    }
}

let obstructingModels = [];
let maxTests = 8;
let frameTests = 0;
let planeElev = 1.5;
let planeSize = 0.8

function getTerrainBodyPointer() {
    let world = getPhysicalWorld();
    if (world.terrainBody === null) {
        return 0
    }
    return world.terrainBody.kB;
}

function getBodyVelocity(body) {
    let ammoVec3 = body.getLinearVelocity();
    tempVel.set(ammoVec3.x(), ammoVec3.y(), ammoVec3.z())
    return tempVel;
}

function getBodyAngularVelocity(body) {
    let ammoVec3 = body.getAngularVelocity();
    tempAngVel.set(ammoVec3.x(), ammoVec3.y(), ammoVec3.z())
    return tempAngVel;
}

function processRayHitKickInfluence(hit, forceDirection, power, hitCb) {
    if (hit.ptr) {
        let ptr = hit.ptr;
        let body = getBodyByPointer(ptr)

        if (!body.isStaticObject()) {

        tempVec.copy(forceDirection);
        tempVec.y = 0.3;
        tempVec.normalize();
        tempVec.multiplyScalar(power);
        AmmoAPI.applyForceAtPointToBody(tempVec, hit.position, body)

            if (typeof (hitCb) === 'function') {
                hitCb(hit.position, forceDirection, power)
            }
        }

    }
}

function calcBoxSubmersion(height, size) {

        let depth = (height - size*0.5);

        if (depth < 0) {
            depth = Math.min(size , MATH.curveQuad(Math.abs(depth)));
            return size * depth * size;
        }
        return 0;

}

function bodyForObj3dByParams(obj3d, params, bodyCb) {
    MATH.rotObj3dToArray(obj3d, tempRot)
    AmmoAPI.setupRigidBody(obj3d, params.shape, params.mass, params.friction, zero, tempRot, params.scale, params.assetId, params.convex, params.children, bodyCb, params)
}

function applyActiveBulletForce(activeBullet, position, velocity, body) {
    tempVec.copy(velocity).multiplyScalar(activeBullet.info.mass)
    const origin = body.getWorldTransform().getOrigin(); // the arm is from the body's centre
    tempVec2.set(position.x - origin.x(), position.y - origin.y(), position.z - origin.z());
    AmmoAPI.applyForceAtPointToBody(tempVec, tempVec2, body)
}

function registerBodyActivationCB(ptr, cb) {
    bodyActivationCBs[ptr] = cb;
}

function unregisterBodyActivator(ptr) {
    bodyActivationCBs[ptr] = null;
}

/** momentum (kg m/s): of what hits the body, for those that only give way to enough of it. */
function callBodyActivation(ptr, momentum) {
    if (typeof (bodyActivationCBs[ptr]) ==='function') {
        bodyActivationCBs[ptr](momentum);
    }
}

function applyActivationProbe(pos, vel, mass) {

//    tempVec.add(vel);
    const momentum = vel.length() * mass;
    tempVec2.copy(vel);
    tempVec2.multiplyScalar(0.1);
    tempVec2.add(pos);
    const rayHit = rayTest(pos, tempVec2,tempVec, tempVec2, false);
    if (rayHit) {
        callBodyActivation(rayHit.ptr, momentum)
    }
}

export {
    setPhysicalWorld,
    getTerrainBodyPointer,
    getPhysicalWorld,
    detectFreeSpaceAbovePoint,
    rayTest,
    rayAllIntersects,
    bodyTransformToObj3d,
    removePhysicalModel,
    transformBody,
    setBodyVelocity,
    getBodyPointer,
    getBodyByPointer,
    getModelByBodyPointer,
    getBodyVelocity,
    getBodyAngularVelocity,
    processRayHitKickInfluence,
    calcBoxSubmersion,
    ammoTranformToObj3d,
    bodyForObj3dByParams,
    applyActiveBulletForce,
    registerBodyActivationCB,
    unregisterBodyActivator,
    callBodyActivation,
    applyActivationProbe
}
