// Rays through the physics world: the closest hit, or every body on the way.

import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {MATH} from "../MATH.js";
import {Ammo} from "./AmmoAux.js";

let rayCallback;
let rayFromVec;
let rayToVec;
const rayHits = [];
const tempVec = new Vector3();

const hit = {
    fraction:0,
    position:new Vector3(),
    normal:new Vector3(),
    ptr:null
};

/** Once the library has loaded (setAmmo). */
function initRaycast() {
    rayFromVec = new Ammo.btVector3();
    rayToVec = new Ammo.btVector3();
    rayCallback = new Ammo.ClosestRayResultCallback(rayFromVec, rayToVec);
}

function physicsRayGetIntersections(world, pos, dir) {
    rayFromVec.setX(pos.x);
    rayFromVec.setY(pos.y);
    rayFromVec.setZ(pos.z);

    rayToVec.setX(dir.x + pos.x);
    rayToVec.setY(dir.y + pos.y);
    rayToVec.setZ(dir.z + pos.z);

    const allHitsRayResultCallback = new Ammo.AllHitsRayResultCallback(rayFromVec, rayToVec)

    allHitsRayResultCallback.get_m_rayFromWorld().setValue(pos.x, pos.y, pos.z);
    allHitsRayResultCallback.get_m_rayToWorld().setValue(dir.x + pos.x, dir.y +pos.y, dir.z+pos.z);
    //    rayCallback.set_m_collisionObject(null);

    allHitsRayResultCallback.set_m_closestHitFraction(1);

    world.rayTest(rayFromVec, rayToVec, allHitsRayResultCallback);

//    let fraction = allHitsRayResultCallback.get_m_closestHitFraction();
    let objs = allHitsRayResultCallback.get_m_collisionObjects()
    MATH.emptyArray(rayHits);

    if (objs.size() !== 0) {
        let size = objs.size();
        for (let i = 0; i < size; i++) {
            rayHits.push(objs.at(i));
        }
        objs.__destroy__();
    //    console.log(allHitsRayResultCallback, obj, objs, objs.size());
    //    console.log(rayHits);
    //
    }
//    obj.__destroy__();
    allHitsRayResultCallback.__destroy__();
    return rayHits;
//    hit.fraction = fraction;
}

function physicsRayRange(world, pos, dir, posRes, normalRes, staticOnly) {

    rayFromVec.setX(pos.x);
    rayFromVec.setY(pos.y);
    rayFromVec.setZ(pos.z);

    rayToVec.setX(dir.x + pos.x);
    rayToVec.setY(dir.y + pos.y);
    rayToVec.setZ(dir.z + pos.z);

    //    new Ammo.ClosestRayResultCallback(rayFromVec, rayToVec);

    rayCallback.get_m_rayFromWorld().setValue(pos.x, pos.y, pos.z);
    rayCallback.get_m_rayToWorld().setValue(dir.x + pos.x, dir.y +pos.y, dir.z+pos.z);
    //    rayCallback.set_m_collisionObject(null);

    rayCallback.set_m_closestHitFraction(1);


    world.rayTest(rayFromVec, rayToVec, rayCallback);

    let fraction = rayCallback.get_m_closestHitFraction();


    if(fraction < 1){

        let body = rayCallback.get_m_collisionObject();
        let hitPoint = rayCallback.get_m_hitPointWorld();
        hit.position.set(hitPoint.x(), hitPoint.y(), hitPoint.z());

        if (staticOnly === true) {
            if (!body.isStaticObject()) {
                tempVec.copy(dir);
                tempVec.multiplyScalar((1-fraction)*0.1);
                hit.position.add(tempVec);
                tempVec.multiplyScalar(10)
                return physicsRayRange(world, hit.position, tempVec, posRes, normalRes, staticOnly)
            }
        }

        hit.fraction = fraction;

        let hitNormal = rayCallback.get_m_hitNormalWorld();
        hit.normal.set(hitNormal.x(), hitNormal.y(), hitNormal.z());

    //    console.log(rayCallback, rayCallback.get_m_collisionObject());

        hit.body = body
        hit.ptr = body.kB;
        posRes.copy(hit.position);
        normalRes.copy(hit.normal);
        //    console.log(hitPoint, hit.ptr);
        return hit;
    }

}

export {initRaycast, physicsRayGetIntersections, physicsRayRange}
