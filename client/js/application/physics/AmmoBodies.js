// Rigid bodies: made from the shapes of physical docs, reused through pools, moved, and put to sleep.

import {BodyPool, bodyPoolKey} from "./BodyPool.js";
import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {Object3D} from "../../../../libs/three/core/Object3D.js";
import {getObj3dScaleKey} from "../utils/ModelUtils.js";
import {isDev} from "../utils/UrlParams.js";
import {MATH} from "../MATH.js";
import {getPhysicsWorldConfig} from "./PhysicsConfig.js";
import {ACTIVATION_STATE as STATE, COLLISION_FLAGS, COLLISION_GROUPS, PARK_POSITIONS} from "./AmmoConstants.js";
import {
    addCompoundChildren, ammoBoxShape, ammoCompoundShape, ammoTrunkShapes, createConvexHullFromBuffer, createTriMeshFromBuffer
} from "./AmmoShapes.js";
import {Ammo, QUAT_AUX, TRANSFORM_AUX, VECTOR_AUX, setBtOrigin, setQuatAux} from "./AmmoAux.js";

const worldCfg = getPhysicsWorldConfig(); // physics_world: sleep thresholds and body defaults

const bodyPools = {};
const geometryBuffers = {}; // asset id -> its vertex positions, for hulls and meshes

const threeVec = new Vector3();
const threeObj = new Object3D();
const tempObj = new Object3D();
const tempVec = new Vector3();

function createBody(geometry, mass) {

    if(!mass) mass = 0;

    let transform = new Ammo.btTransform();
    transform.setIdentity();
    let motionState = new Ammo.btDefaultMotionState(transform);
    let localInertia = new Ammo.btVector3(0, 0, 0);
    geometry.calculateLocalInertia(mass, localInertia);

    let rbInfo = new Ammo.btRigidBodyConstructionInfo(mass, motionState, geometry, localInertia);

    if (mass) {
        rbInfo.set_m_linearSleepingThreshold(worldCfg.sleep.linear);
        rbInfo.set_m_angularSleepingThreshold(worldCfg.sleep.angular);
    }

    let body = new Ammo.btRigidBody(rbInfo);

    body.mass = mass; // this Ammo build has no getter for it


    return body;
}

function configureMeshShape(shape, mass, friction, position, quaternion) {


    shape.setMargin(0.00001);

    if(!mass) mass = 0;

    let transform = new Ammo.btTransform();
    transform.setIdentity();

    setBtOrigin(transform, position);

    let motionState = new Ammo.btDefaultMotionState(transform);
    let localInertia = new Ammo.btVector3(0, 0, 0);

    let rbInfo = new Ammo.btRigidBodyConstructionInfo(mass, motionState, shape, localInertia);
    let body = new Ammo.btRigidBody(rbInfo);

    body.shape = shape;
    body.getWorldTransform(transform);

    setQuatAux(quaternion);

    transform.setRotation(QUAT_AUX);

    body.setWorldTransform(transform);
    body.getMotionState().setWorldTransform(transform);

    //    let body = createBody(shape, mass);
    //    body.setActivationState(DISABLE_DEACTIVATION);
//    console.log("Mesh shape body:", body);

    applyBodyParams(body);

    return body;
}

const bodyParamsDefault = {
    angular_factor:[1, 1, 1,],
    linear_factor:[1, 1, 1,]
}

// Per-body values from the physical doc (set by createRigidBody) win over the defaults.
function applyBodyParams(body) {

    let bodyParams = bodyParamsDefault;
    const defaults = worldCfg.body;

    const valueOr = (value, fallback) => typeof value === 'number' ? value : fallback;
    body.setRestitution(valueOr(body.bodyRestitution, defaults.restitution));
    body.setFriction(valueOr(body.bodyFriction, defaults.friction));
    body.setDamping(valueOr(body.bodyDamping, defaults.damping), valueOr(body.bodyAngularDamping, defaults.angularDamping));

    if (bodyParams.angular_factor) {
        let af = bodyParams.angular_factor;

        let angFac = new Ammo.btVector3();

        angFac.setX(af[0]);
        angFac.setY(af[1]);
        angFac.setZ(af[2]);

        body.setAngularFactor(angFac);
    }

    if (bodyParams.linear_factor) {
        let lf = bodyParams.linear_factor;

        let linFac = new Ammo.btVector3();

        linFac.setX(lf[0]);
        linFac.setY(lf[1]);
        linFac.setZ(lf[2]);

        body.setLinearFactor(linFac);
    }



    //    body.forceActivationState(STATE.WANTS_DEACTIVATION);
}

/**
 * A body from the pool of dataKey, made (with a new pool around makeShape()) on first use; a reused body is cleared.
 * Active, tagged with its dataKey.
 */
function pooledBody(dataKey, mass, makeShape) {
    let body = fetchPoolBody(dataKey);
    if (!body) {
        const shape = makeShape();
        shape.setMargin(0);
        bodyPools[dataKey] = new BodyPool(shape, (physicsShape) => createBody(physicsShape, mass));
        body = fetchPoolBody(dataKey);
    } else {
        clearBodyState(body);
    }
    body.forceActivationState(STATE.ACTIVE);
    body.dataKey = dataKey;
    return body;
}

function fetchPoolBody(dataKey) {
    if (!bodyPools[dataKey]) {
        return;
    } else {
        return bodyPools[dataKey].getFromPool();
    }
}

function setBodyTransform(body, position, quaternion, friction, material) {
    if (typeof friction === 'number') body.bodyFriction = friction;
    // Per-shape material of the physical doc (unset: the physics_world body defaults, see applyBodyParams).
    body.bodyRestitution = material ? material.restitution : undefined;
    body.bodyDamping = material ? material.damping : undefined;
    body.bodyAngularDamping = material ? material.angular_damping : undefined;



//    let ms = body.getMotionState();

    //    ms.getWorldTransform(TRANSFORM_AUX);

    //    body.clearForces();

    TRANSFORM_AUX.setIdentity();
    setBtOrigin(TRANSFORM_AUX, position);


    //    body.getWorldTransform(TRANSFORM_AUX);

    setQuatAux(quaternion);

    TRANSFORM_AUX.setRotation(QUAT_AUX);

    body.setWorldTransform(TRANSFORM_AUX);

    body.getMotionState().setWorldTransform(TRANSFORM_AUX);

    VECTOR_AUX.setX(0);
    VECTOR_AUX.setY(0);
    VECTOR_AUX.setZ(0);
    clearBodyVelocity(body)


    applyBodyParams(body);

}

/**
 * How much of a push moves a body: 1, or 0 while it is not simulated. Bullet lets such a body take its share of every
 * contact, which adds up to a speed it never moves with: what leans on it goes through.
 */
function setMovable(body, factor) {
    VECTOR_AUX.setValue(factor, factor, factor);
    body.setLinearFactor(VECTOR_AUX);
    body.setAngularFactor(VECTOR_AUX);
}

function clearBodyVelocity(body) {
    body.getLinearVelocity().setX(0);
    body.getLinearVelocity().setY(0);
    body.getLinearVelocity().setZ(0);

    body.getAngularVelocity().setX(0);
    body.getAngularVelocity().setY(0);
    body.getAngularVelocity().setZ(0);
}

function clearBodyState(body) {
    MATH.vec3FromArray(tempVec, PARK_POSITIONS.BODY);
    TRANSFORM_AUX.setIdentity();
    setBtOrigin(TRANSFORM_AUX, tempVec);
    body.setWorldTransform(TRANSFORM_AUX);
    body.getMotionState().setWorldTransform(TRANSFORM_AUX);
    clearBodyVelocity(body)
    body.clearForces();
}

function createRigidBody(obj3d, shapeKey, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material) {


    const dataKey = bodyPoolKey(assetId || shapeKey, getObj3dScaleKey(obj3d, scale), mass, convex, children);

    MATH.vec3FromArray(threeVec, pos);
    threeVec.applyQuaternion(obj3d.quaternion);
    threeVec.add(obj3d.position)
    threeObj.position.set(0, 0, 0);
    let position = threeVec
        threeObj.quaternion.copy(obj3d.quaternion);
    MATH.rotXYZFromArray(threeObj, rot);
    let quaternion = threeObj.quaternion

    let scaleVec = MATH.vec3FromArray(threeObj.scale, scale);
    threeObj.scale.multiply(obj3d.scale);

    if (mass) {
    //    dynamicSpatial.setSpatialDynamicFlag(1);
    } else {
    //    dynamicSpatial.setSpatialDynamicFlag(0);
    }

    mass = mass || 0;

    let rigidBody;

    if (shapeKey === "terrain") {
        return;
    }

    if (shapeKey === "simple") {
        return;
    }

    if (shapeKey === "box") {

        rigidBody = pooledBody(dataKey, mass, () => ammoBoxShape(scaleVec.x, scaleVec.y, scaleVec.z));
        setBodyTransform(rigidBody, position, quaternion, friction, material);
        onReady(rigidBody)
        return;
    }

    if (shapeKey === "compound") {

        // The boxes of rooms (physics:PhysicalBody "part") come once the body has its inertia, as the hulls do when they
        // have loaded: a ship rolls and pitches the same with rooms in it.
        let newShape = null;
        rigidBody = pooledBody(dataKey, mass, () => newShape = ammoCompoundShape(children.filter((child) => !child.part)));
        if (newShape !== null) addCompoundChildren(newShape, children.filter((child) => child.part));
        MATH.vec3FromArray(position, pos);
        setBodyTransform(rigidBody, position, quaternion, friction, material);
        onReady(rigidBody)
        return;
    }


    if (shapeKey === "mesh") {
        console.log("Physical shapeKey Mesh ", assetId, dataKey)
        let body = fetchPoolBody(dataKey);

        if (!body) {
            let createFunc = function(bodyShape) {
                return configureMeshShape(bodyShape, mass, friction, position, quaternion)
            };

            let shape;

            try {
                if (convex) {
                    shape = createConvexHullFromBuffer(geometryBuffers[assetId]);
                } else {
                    shape = createTriMeshFromBuffer(geometryBuffers[assetId]);
                }
            }

            catch (err) {
                console.log("Physical Mesh error ", assetId, dataKey, err)
            }


            shape.setLocalScaling(new Ammo.btVector3(scaleVec.x, scaleVec.y, scaleVec.z));
            shape.setMargin(0.00001);
            bodyPools[dataKey] = new BodyPool(shape, createFunc);
            body = fetchPoolBody(dataKey);
            body.dataKey = dataKey;
        } else {
            body.forceActivationState(STATE.ACTIVE);
        }
        body.forceActivationState(STATE.ACTIVE);
        body.dataKey = dataKey;
        setBodyTransform(body, position, quaternion, friction, material);
        onReady(body)

    } else {
    //    onReady(rigidBody, rigid_body);
    }

}

/**
 * Gives a body of a compound shape other children (the vehicle tool, while shapes are edited). Their geometry
 * buffers must be loaded. The body keeps its pose, velocity and mass.
 */
function replaceCompoundShape(world, body, children, mass) {
    const shape = ammoCompoundShape(children);
    shape.setMargin(0);
    world.removeRigidBody(body); // drops its contacts with the old shape
    body.setCollisionShape(shape);
    // A body with hulls is created before they have all loaded, so its inertia lacks them: kept as the game has it.
    if (mass && !children.some((child) => child.shape === 'convex')) {
        const inertia = new Ammo.btVector3(0, 0, 0);
        shape.calculateLocalInertia(mass, inertia);
        body.setMassProps(mass, inertia);
        body.updateInertiaTensor();
        Ammo.destroy(inertia);
    }
    world.addRigidBody(body);
    body.activate(true);
    const old = body.replacedShape; // only shapes made here; the first one belongs to the body pool
    if (old) {
        for (let i = 0; i < old.getNumChildShapes(); i++) Ammo.destroy(old.getChildShape(i));
        Ammo.destroy(old);
    }
    body.replacedShape = shape;
}

function returnBodyToPool(body) {
//    console.log("Pool Body", bodyPools, body);
    clearBodyState(body);
    if (bodyPools[body.dataKey]) {
        bodyPools[body.dataKey].returnToPool(body)
    } else {
        if (isDev()) {
            console.log("No Body Pool for ", body);
        }
    }
}

function setGeometryBuffer(id, buffer) {
    geometryBuffers[id] = buffer;
//    console.log("Set Buffer", id, [buffer])
    function onReady(body) {
        body.forceActivationState(STATE.DISABLE_SIMULATION);
        body.activate(false);
    }

    createRigidBody(tempObj, id+"_temp", id, 0, 1, tempVec, tempObj.quaternion, tempVec, false, onReady)

}

function getGeometryBuffer(id) {
    return geometryBuffers[id];
}

// Trunk bodies are made and destroyed, not pooled: every tree has its own size.
function createTrunkBody(world, primitives, position, quaternion, wood, isYielding) {
    const shape = ammoTrunkShapes(primitives);
    TRANSFORM_AUX.setIdentity();
    setBtOrigin(TRANSFORM_AUX, position);
    setQuatAux(quaternion);
    TRANSFORM_AUX.setRotation(QUAT_AUX);
    const motionState = new Ammo.btDefaultMotionState(TRANSFORM_AUX);
    VECTOR_AUX.setValue(0, 0, 0);
    const info = new Ammo.btRigidBodyConstructionInfo(0, motionState, shape, VECTOR_AUX);
    const body = new Ammo.btRigidBody(info);
    Ammo.destroy(info);
    body.trunkShape = shape;
    body.mass = 0;
    body.setFriction(wood.friction);
    body.setRestitution(0.1);
    body.setDamping(wood.damping, wood.angular_damping);
    if (isYielding) body.setCollisionFlags(body.getCollisionFlags() | COLLISION_FLAGS.CF_NO_CONTACT_RESPONSE);
    addTrunkBody(world, body, false);
    return body;
}

function addTrunkBody(world, body, isBranch) {
    const {ALL, STATIC, TREE, TRUNK, BRANCH} = COLLISION_GROUPS;
    if (!body.mass) world.addRigidBody(body, TREE, ALL ^ STATIC ^ TREE ^ BRANCH);
    else if (isBranch) world.addRigidBody(body, BRANCH, ALL ^ TREE ^ TRUNK);
    else world.addRigidBody(body, TRUNK, ALL ^ BRANCH);
}

function destroyTrunkShape(shape) {
    if (shape.parts) shape.parts.forEach((part) => Ammo.destroy(part));
    Ammo.destroy(shape);
}

/** The body is out of the world's collisions with its old shape; setTrunkMass puts it back. */
function setTrunkShapes(world, body, primitives) {
    world.removeRigidBody(body);
    const old = body.trunkShape;
    body.trunkShape = ammoTrunkShapes(primitives);
    body.setCollisionShape(body.trunkShape);
    destroyTrunkShape(old);
}

function destroyTrunkBody(world, body) {
    world.removeRigidBody(body);
    const motionState = body.getMotionState();
    Ammo.destroy(body);
    Ammo.destroy(motionState);
    destroyTrunkShape(body.trunkShape);
}

function setTrunkMass(world, body, mass, isBranch) {
    world.removeRigidBody(body); // static and dynamic bodies are in different collision groups
    body.setCollisionFlags(body.getCollisionFlags() & ~COLLISION_FLAGS.CF_NO_CONTACT_RESPONSE);
    VECTOR_AUX.setValue(0, 0, 0);
    if (mass) body.getCollisionShape().calculateLocalInertia(mass, VECTOR_AUX);
    body.setMassProps(mass, VECTOR_AUX);
    body.updateInertiaTensor();
    body.mass = mass;
    clearBodyVelocity(body);
    body.clearForces();
    addTrunkBody(world, body, isBranch);
    // What starts to topple is slow at first: it must not go to sleep upright.
    body.forceActivationState(mass ? STATE.DISABLE_DEACTIVATION : STATE.ISLAND_SLEEPING);
}

function readBodyPose(body, position, quaternion) {
    const transform = body.getWorldTransform();
    const origin = transform.getOrigin();
    position.set(origin.x(), origin.y(), origin.z());
    const rotation = transform.getRotation();
    quaternion.set(rotation.x(), rotation.y(), rotation.z(), rotation.w());
}

function setBodyPosition(body, posVec) {

    let ms = body.getMotionState();

    ms.getWorldTransform(TRANSFORM_AUX);

    //    body.clearForces();

    TRANSFORM_AUX.setIdentity();

    setBtOrigin(TRANSFORM_AUX, posVec);

    body.setWorldTransform(TRANSFORM_AUX);

    body.getMotionState().setWorldTransform(TRANSFORM_AUX);

}

function applyBodyTransform(body, position, quaternion) {
    TRANSFORM_AUX.setIdentity();
    setBtOrigin(TRANSFORM_AUX, position);

    setQuatAux(quaternion);

    TRANSFORM_AUX.setRotation(QUAT_AUX);

    body.setWorldTransform(TRANSFORM_AUX);

    body.getMotionState().setWorldTransform(TRANSFORM_AUX);
}

function applyBodyDamping(body, dampingV, dampingA) {
    return body.setDamping(dampingV, dampingA);
}

function enableBodySimulation(body) {
    if (body.isStaticObject()) {

    } else {
        setMovable(body, 1);
        body.forceActivationState(STATE.ACTIVE);
    }

}

function testDeactivation(body) {
    //    return;
    const velVec = body.getLinearVelocity(VECTOR_AUX);

    const speed = Math.abs(velVec.x()) + Math.abs(velVec.y()) + Math.abs(velVec.z());


    if (speed > worldCfg.deactivation.maxSpeed) return;

    const aVel = body.getAngularVelocity();

    const spin = Math.abs(aVel.x()) + Math.abs(aVel.y()) + Math.abs(aVel.z());

    if (spin + speed < worldCfg.deactivation.maxMotion) {
        return true;
    } else {
        return false;
    }

}

function disableBodySimulation(body) {
    clearBodyVelocity(body);
    setMovable(body, 0);
    body.forceActivationState(STATE.DISABLE_SIMULATION);
}

function relaxBodySimulation(body) {
    //    body.deactivate();

    if (body.isStaticObject()) {
        return;
    }

    if (!body.isActive()) {
        //    disableBodySimulation(body);
        return;
    }

    body.forceActivationState(STATE.WANTS_DEACTIVATION);


    if (testDeactivation(body)) {
        disableBodySimulation(body);
    }

}

export {
    createRigidBody,
    replaceCompoundShape,
    returnBodyToPool,
    setGeometryBuffer,
    getGeometryBuffer,
    createTrunkBody,
    setTrunkShapes,
    destroyTrunkBody,
    setTrunkMass,
    readBodyPose,
    setBodyPosition,
    applyBodyTransform,
    applyBodyDamping,
    enableBodySimulation,
    relaxBodySimulation,
    testDeactivation
}
