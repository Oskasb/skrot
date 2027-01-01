import {BodyPool, bodyPoolKey} from "./BodyPool.js";
import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {Euler} from "../../../../libs/three/math/Euler.js";
import {Object3D} from "../../../../libs/three/core/Object3D.js";
import {Quaternion} from "../../../../libs/three/math/Quaternion.js";
import {getObj3dScaleKey} from "../utils/ModelUtils.js";
import {isDev} from "../utils/DebugUtils.js";
import {MATH} from "../MATH.js";
import {getPhysicsWorldConfig, onPhysicsWorldConfig} from "./PhysicsConfig.js";
import {ACTIVATION_STATE, PARK_POSITIONS, COLLISION_GROUPS, TERRAIN_DROP} from "./AmmoConstants.js";
import {
    ammoBoxShape, ammoCompoundShape, ammoTrunkShape, createConvexHullFromBuffer, createTerrainShape, createTriMeshFromBuffer, releaseTerrainShape, setShapesAmmo
} from "./AmmoShapes.js";

// physics_world doc values (code defaults until it loads): gravity, step, sleep thresholds, body and terrain defaults.
const worldCfg = getPhysicsWorldConfig();

let threeVec = new Vector3();
let threeVec2 = new Vector3();
let threeEuler = new Euler();
let threeEuler2 = new Euler();
let threeObj = new Object3D();
let threeObj2 = new Object3D();

let tempObj = new Object3D();
let tempObj2 = new Object3D();
let tempVec = new Vector3();

let threeQuat = new Quaternion()
let TRANSFORM_AUX;
let QUAT_AUX;
let VECTOR_AUX;
let VECTOR_AUX2;
let rayCallback;
let rayFromVec;
let rayToVec;
let rayHits = [];

let Ammo;

let physicsStepCallbacks = [];
let stepCallbackIndex = -1; // of the callback that runs now

const STATE = ACTIVATION_STATE;

let shapes = [];
let bodyPools = {};


/** Set an Ammo transform's origin from a position {x, y, z}. */
function setBtOrigin(trx, p) {
    const origin = trx.getOrigin();
    origin.setX(p.x);
    origin.setY(p.y);
    origin.setZ(p.z);
}

/** QUAT_AUX = a quaternion {x, y, z, w} (for transform.setRotation). */
function setQuatAux(q) {
    QUAT_AUX.setX(q.x);
    QUAT_AUX.setY(q.y);
    QUAT_AUX.setZ(q.z);
    QUAT_AUX.setW(q.w);
}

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

let configureMeshShape = function(shape, mass, friction, position, quaternion) {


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


let bodyParamsDefault = {
    angular_factor:[1, 1, 1,],
    linear_factor:[1, 1, 1,]
}

// Per-body values from the physical doc (set by createRigidBody) win over the defaults.
let applyBodyParams = function(body) {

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
};


let lastTime;

let ZERO_QUATERNION = new Quaternion(0, 0, 0, 1);

let materialDynamic, materialStatic, materialInteractive;

let currentTime;

let groundMaterial;
let propMaterial;
let chassisMaterial;
let propGroundContactMaterial;
let groundPropContactMaterial;


// Physics letiables
let collisionConfiguration;
let dispatcher;
let broadphase;
let solver;
let physicsWorld;



let remaining = 0;
let MODEL = {};

MODEL.PhysicsStepTime = worldCfg.step.time;
MODEL.PhysicsMaxSubSteps = worldCfg.step.maxSubSteps;
MODEL.SpatialTolerance = 1;
MODEL.AngularVelocityTolerance = 1;
MODEL.TemporalTolerance = 1;
MODEL.PhysicsTotalTime = 0;
MODEL.TotalRenderTime = 0
MODEL.SimulatedTime = 0; // of the steps taken; the clocks above also pass the steps a slow frame skips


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

let geometryBuffers = {};
let geoShapes = {};
let geoCallbacks = {};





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

};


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


let hit = {
    fraction:0,
    position:new Vector3(),
    normal:new Vector3(),
    ptr:null
};
// Applies the physics_world step and gravity (on the world once it exists); called again when the doc (re)loads.
function applyWorldConfig() {
    MODEL.PhysicsStepTime = worldCfg.step.time;
    MODEL.PhysicsMaxSubSteps = worldCfg.step.maxSubSteps;
    if (physicsWorld) {
        physicsWorld.setGravity(new Ammo.btVector3(0, worldCfg.gravity, 0));
    }
}

onPhysicsWorldConfig(applyWorldConfig);

let allHitsRayResultCallback;
class AmmoFunctions {
    constructor(ammo) {
        Ammo = ammo;
        setShapesAmmo(ammo);

        rayFromVec = new Ammo.btVector3();
        rayToVec = new Ammo.btVector3();
        rayCallback = new Ammo.ClosestRayResultCallback(rayFromVec, rayToVec);
        allHitsRayResultCallback = new Ammo.AllHitsRayResultCallback(rayFromVec, rayToVec)
        TRANSFORM_AUX = new Ammo.btTransform();
        VECTOR_AUX = new Ammo.btVector3();
        VECTOR_AUX2 = new Ammo.btVector3();
        QUAT_AUX = new Ammo.btQuaternion();

    };


    getYGravity() {
        return worldCfg.gravity;
    }

    createPhysicalWorld() {
        //   Ammo = ammo;
        collisionConfiguration = new Ammo.btDefaultCollisionConfiguration();
        dispatcher = new Ammo.btCollisionDispatcher( collisionConfiguration );
        broadphase = new Ammo.btDbvtBroadphase();
        solver = new Ammo.btSequentialImpulseConstraintSolver();
        physicsWorld = new Ammo.btDiscreteDynamicsWorld( dispatcher, broadphase, solver, collisionConfiguration );
        applyWorldConfig();


        return physicsWorld;
    };



    forceAtPointToBody(forceVec3, pointVec, body) {

        let dead = body.isStaticObject();

        if (!dead) {

            body.activate();

            VECTOR_AUX.setX(forceVec3.x);
            VECTOR_AUX.setY(forceVec3.y);
            VECTOR_AUX.setZ(forceVec3.z);

            VECTOR_AUX2.setX(pointVec.x );
            VECTOR_AUX2.setY(pointVec.y );
            VECTOR_AUX2.setZ(pointVec.z );

            body.applyImpulse(VECTOR_AUX, VECTOR_AUX2) // , VECTOR_AUX2);
        //    body.applyTorque(VECTOR_AUX2);
        }
    };



    forceAndTorqueToBody(forceVec3, torqueVec, body) {

        body.activate();
        body.forceActivationState(STATE.ACTIVE);

        if (forceVec3) {
            VECTOR_AUX.setX(forceVec3.x);
            VECTOR_AUX.setY(forceVec3.y);
            VECTOR_AUX.setZ(forceVec3.z);

            body.applyCentralImpulse(VECTOR_AUX);
        }

        if (torqueVec) {
            VECTOR_AUX.setX(torqueVec.x );
            VECTOR_AUX.setY(torqueVec.y );
            VECTOR_AUX.setZ(torqueVec.z );

            body.applyTorque(VECTOR_AUX);
        }

    };

    applyForceToBodyWithMass(forceVec3, body, mass, randomize) {
        body.activate();
        body.forceActivationState(STATE.ACTIVE);

        let randomFactor = randomize || 0.01;

        let massFactor = 5000 * Math.sqrt(mass/3) + mass*150;

        forceVec3.multiplyScalar(massFactor);

        body.forceActivationState(STATE.ACTIVE);

        VECTOR_AUX.setX(forceVec3.x + forceVec3.x * (Math.random() - 0.5) * randomFactor);
        VECTOR_AUX.setY(forceVec3.y + forceVec3.y * (Math.random() - 0.5) * randomFactor);
        VECTOR_AUX.setZ(forceVec3.z + forceVec3.z * (Math.random() - 0.5) * randomFactor);

        body.applyCentralForce(VECTOR_AUX);

        VECTOR_AUX.setX(forceVec3.x * randomFactor + (Math.random() - 0.5) * massFactor*0.1 * randomFactor);
        VECTOR_AUX.setY(forceVec3.y * randomFactor * 0.1 + (Math.random() - 0.5) * massFactor*0.01 * randomFactor);
        VECTOR_AUX.setZ(forceVec3.z * randomFactor + (Math.random() - 0.5) * massFactor*0.1 * randomFactor);

        body.applyTorque(VECTOR_AUX);

    };

    getBodyActiveState(body) {
        return body.isActive()
    };

    applyBodyDamping(body, dampingV, dampingA) {
        return body.setDamping(dampingV, dampingA);
    };

    enableBodySimulation(body) {
        if (body.isStaticObject()) {

        } else {
            body.forceActivationState(STATE.ACTIVE);
        }

    };

    testDeactivation(body) {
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

    relaxBodySimulation(body) {
        //    body.deactivate();

        if (body.isStaticObject()) {
            return;
        }

        if (!this.getBodyActiveState(body)) {
            //    this.disableBodySimulation(body);
            return;
        }

        body.forceActivationState(STATE.WANTS_DEACTIVATION);


        if (this.testDeactivation(body)) {
            this.disableBodySimulation(body);
        }

    };

    disableBodySimulation(body) {
        body.forceActivationState(STATE.DISABLE_SIMULATION);
    };



    returnBodyToPool(body) {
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

    physicsRayGetIntersections(world, pos, dir) {
        rayFromVec.setX(pos.x);
        rayFromVec.setY(pos.y);
        rayFromVec.setZ(pos.z);

        rayToVec.setX(dir.x + pos.x);
        rayToVec.setY(dir.y + pos.y);
        rayToVec.setZ(dir.z + pos.z);

        allHitsRayResultCallback = new Ammo.AllHitsRayResultCallback(rayFromVec, rayToVec)

        allHitsRayResultCallback.get_m_rayFromWorld().setValue(pos.x, pos.y, pos.z);
        allHitsRayResultCallback.get_m_rayToWorld().setValue(dir.x + pos.x, dir.y +pos.y, dir.z+pos.z);
        //    rayCallback.set_m_collisionObject(null);

        allHitsRayResultCallback.set_m_closestHitFraction(1);

        world.rayTest(rayFromVec, rayToVec, allHitsRayResultCallback);

    //    let fraction = allHitsRayResultCallback.get_m_closestHitFraction();
        let objs = allHitsRayResultCallback.get_m_collisionObjects()
        MATH.emptyArray(rayHits);

        let obj = allHitsRayResultCallback.get_m_collisionObject()

        if (objs.size() !== 0) {
            let size = objs.size();
            for (let i = 0; i < size; i++) {
                console.log()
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
    physicsRayRange(world, pos, dir, posRes, normalRes, staticOnly) {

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
                    return this.physicsRayRange(world, hit.position, tempVec, posRes, normalRes, staticOnly)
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

    };


    cleanupPhysicalWorld(cb) {

        let shapeCount = shapes.length;

        while (shapes.length) {
            Ammo.destroy(shapes.pop())
        }

        Ammo.destroy(physicsWorld);
        Ammo.destroy(solver);
        Ammo.destroy(broadphase);
        Ammo.destroy(dispatcher);
        Ammo.destroy(collisionConfiguration);

        for (let key in bodyPools) {
            bodyPools[key].wipePool();
        }

        bodyPools = {};

        cb(shapeCount)
    };


    updatePhysicalWorld(world, dt) {
        let timePre = performance.now();

        MODEL.TotalRenderTime += dt;

        let maxCleanSteps = worldCfg.step.maxCatchUpSteps;
        let step = 0;

        while (MODEL.PhysicsTotalTime < MODEL.TotalRenderTime + MODEL.PhysicsStepTime) {
            MODEL.PhysicsTotalTime += MODEL.PhysicsStepTime;
            // Callbacks remove themselves while this runs (removePhysStepC): none may be skipped by it.
            for (stepCallbackIndex = 0; stepCallbackIndex < physicsStepCallbacks.length; stepCallbackIndex++) {
                physicsStepCallbacks[stepCallbackIndex](MODEL.PhysicsStepTime);
            }
            stepCallbackIndex = -1;
            world.stepSimulation(MODEL.PhysicsStepTime, MODEL.PhysicsMaxSubSteps, MODEL.PhysicsStepTime);
            MODEL.SimulatedTime += MODEL.PhysicsStepTime;
            step++;
            if (step > maxCleanSteps) {
                MODEL.PhysicsTotalTime = MODEL.TotalRenderTime + MODEL.PhysicsStepTime
            }
        }

        let physTime = performance.now() - timePre;
        return physTime;
    };

    /** How far the render clock is into the last physics step (0..1), for drawing between the last two steps. */
    getStepFraction() {
        const ahead = MODEL.PhysicsTotalTime - MODEL.TotalRenderTime - MODEL.PhysicsStepTime;
        return MATH.clamp(1 - ahead / MODEL.PhysicsStepTime, 0, 1);
    }

    getSimModel() {
        return MODEL;
    }

    createPhysicalTerrain(world, data, totalSize, posx, posz, minHeight, maxHeight, maxProp, shapeKey) {

   //     console.log("createPhysicalTerrain", totalSize, posx, posz, minHeight, maxHeight);



        let heightDiff = maxHeight-minHeight;
        let heightScale = heightDiff/100
        let margin = worldCfg.terrain.margin // * heightScale;

        let restitution =  worldCfg.terrain.restitution;
        let damping     =  worldCfg.terrain.damping;
        let friction    =  worldCfg.terrain.friction;

            console.log("Ground minY maxY: ", minHeight, maxHeight)

        // Margin not accounted for by raycasts... need to make two layers to work?
        let groundMass = 0;
        let groundShape = createTerrainShape( data, totalSize, maxHeight, minHeight, margin, shapeKey);
        if (shapes.indexOf(groundShape) === -1) shapes.push(groundShape); // a shape key is shared by its bodies

        let groundTransform = new Ammo.btTransform();
        groundTransform.setIdentity();
        // Shifts the terrain, since bullet re-centers it on its bounding box.
        let posY = minHeight*2 + heightDiff*0.5;
        groundTransform.setOrigin( new Ammo.btVector3(posx, posY-margin-TERRAIN_DROP ,posz) );


     /*
        let groundShapeNoMargin = createTerrainShape( data, totalSize, maxHeight, minHeight, 0.2);
        let groundNoMTrx = new Ammo.btTransform();
        groundNoMTrx.setIdentity();
        groundNoMTrx.setOrigin( new Ammo.btVector3(posx, posY-0.5 ,posz) );

        let groundLocalInertiaNoMg = new Ammo.btVector3( 0, 0, 0 );

        let groundMotionStateNoMg = new Ammo.btDefaultMotionState( groundNoMTrx );

        let rbInfoNoMg = new Ammo.btRigidBodyConstructionInfo( groundMass, groundMotionStateNoMg, groundShapeNoMargin, groundLocalInertiaNoMg )
        rbInfoNoMg.set_m_linearSleepingThreshold(0);
        rbInfoNoMg.set_m_angularSleepingThreshold(0);

        let groundBodyNoMg = new Ammo.btRigidBody(rbInfoNoMg);
        groundBodyNoMg.setWorldTransform(groundNoMTrx);
        groundBodyNoMg.setRestitution(restitution);
        groundBodyNoMg.setFriction(friction);
        groundBodyNoMg.setDamping(damping, damping);
        world.addRigidBody( groundBodyNoMg );
     */
    //
        let groundLocalInertia = new Ammo.btVector3( 0, 0, 0 );
        let groundMotionState = new Ammo.btDefaultMotionState( groundTransform );


        let rbInfo = new Ammo.btRigidBodyConstructionInfo( groundMass, groundMotionState, groundShape, groundLocalInertia )
        rbInfo.set_m_linearSleepingThreshold(0);
        rbInfo.set_m_angularSleepingThreshold(0);

        let groundBody = new Ammo.btRigidBody(rbInfo);
        groundBody.setWorldTransform(groundTransform);
        groundBody.setRestitution(restitution);
        groundBody.setFriction(friction);
        groundBody.setDamping(damping, damping);
        const {TERRAIN, STATIC, ALL} = COLLISION_GROUPS;
        world.addRigidBody( groundBody, TERRAIN, ALL ^ STATIC ^ TERRAIN );

        return groundBody;
    };


    /** Remove a terrain body made by createPhysicalTerrain; releaseShape: also free its heightfield shape (last user). */
    removePhysicalTerrain(world, body, shapeKey, releaseShape) {
        world.removeRigidBody(body);
        const motionState = body.getMotionState();
        Ammo.destroy(body);
        if (motionState) Ammo.destroy(motionState);
        if (releaseShape) {
            const shape = releaseTerrainShape(shapeKey);
            if (shape) MATH.splice(shapes, shape);
        }
    };

    // Trunk bodies are made and destroyed, not pooled: every tree has its own size.
    createTrunkBody(trunk, position, quaternion, wood) {
        const shape = ammoTrunkShape(trunk.shape, trunk.radius, trunk.length);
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
        return body;
    }

    destroyTrunkBody(world, body) {
        world.removeRigidBody(body);
        const motionState = body.getMotionState();
        Ammo.destroy(body);
        Ammo.destroy(motionState);
        Ammo.destroy(body.trunkShape);
    }

    setBodyMass(world, body, mass) {
        world.removeRigidBody(body); // static and dynamic bodies are in different collision groups
        VECTOR_AUX.setValue(0, 0, 0);
        if (mass) body.getCollisionShape().calculateLocalInertia(mass, VECTOR_AUX);
        body.setMassProps(mass, VECTOR_AUX);
        body.updateInertiaTensor();
        body.mass = mass;
        clearBodyVelocity(body);
        body.clearForces();
        world.addRigidBody(body);
        body.forceActivationState(mass ? STATE.ACTIVE : STATE.ISLAND_SLEEPING);
    }

    /** callback(pointer, pointer, impulse) for each pair of bodies that pushed on each other in the last step (kg m/s). */
    forEachContact(callback) {
        const count = dispatcher.getNumManifolds();
        for (let i = 0; i < count; i++) {
            const manifold = dispatcher.getManifoldByIndexInternal(i);
            let impulse = 0;
            for (let j = manifold.getNumContacts() - 1; j >= 0; j--) impulse += manifold.getContactPoint(j).getAppliedImpulse();
            if (impulse > 0) callback(Ammo.getPointer(manifold.getBody0()), Ammo.getPointer(manifold.getBody1()), impulse);
        }
    }

    readBodyPose(body, position, quaternion) {
        const transform = body.getWorldTransform();
        const origin = transform.getOrigin();
        position.set(origin.x(), origin.y(), origin.z());
        const rotation = transform.getRotation();
        quaternion.set(rotation.x(), rotation.y(), rotation.z(), rotation.w());
    }

    setBodyPosition(body, posVec) {

        let ms = body.getMotionState();

        ms.getWorldTransform(TRANSFORM_AUX);

        //    body.clearForces();

        TRANSFORM_AUX.setIdentity();

        setBtOrigin(TRANSFORM_AUX, posVec);

        body.setWorldTransform(TRANSFORM_AUX);

        body.getMotionState().setWorldTransform(TRANSFORM_AUX);

    };

    applyBodyTransform(body, position, quaternion) {
        TRANSFORM_AUX.setIdentity();
        setBtOrigin(TRANSFORM_AUX, position);

        setQuatAux(quaternion);

        TRANSFORM_AUX.setRotation(QUAT_AUX);

        body.setWorldTransform(TRANSFORM_AUX);

        body.getMotionState().setWorldTransform(TRANSFORM_AUX);
    }

    setBodyVel(body, vel) {

    }

    setGeometryBuffer(id, buffer) {
        geometryBuffers[id] = buffer;
    //    console.log("Set Buffer", id, [buffer])
        function onReady(body) {
            body.forceActivationState(STATE.DISABLE_SIMULATION);
            body.activate(false);
        }

        this.createRigidBody(tempObj, id+"_temp", id, 0, 1, tempVec, tempObj.quaternion, tempVec, false, onReady)

    };

    createRigidBody(obj3d, shapeKey, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material) {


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

            rigidBody = pooledBody(dataKey, mass, () => ammoCompoundShape(children));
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

    };


    /**
     * Gives a body of a compound shape other children (the vehicle tool, while shapes are edited). Their geometry
     * buffers must be loaded. The body keeps its pose, velocity and mass.
     */
    replaceCompoundShape(world, body, children, mass) {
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
    };

    getAuxTransform() {
        return TRANSFORM_AUX
    }

    getAuxVector() {
        return VECTOR_AUX
    }

    fitBodyAABB(body, min, max) {
        body.getAabb(VECTOR_AUX, VECTOR_AUX2)
        min.x = VECTOR_AUX.x();
        min.y = VECTOR_AUX.y();
        min.z = VECTOR_AUX.z();
        max.x = VECTOR_AUX2.x();
        max.y = VECTOR_AUX2.y();
        max.z = VECTOR_AUX2.z();
    }

    getGeometryBuffer(id) {
        return geometryBuffers[id];
    }

    addPhysStepCb(cb) {
        if (physicsStepCallbacks.indexOf(cb) === -1) {
            physicsStepCallbacks.push(cb);
        }
    }

    removePhysStepC(cb) {
        const index = physicsStepCallbacks.indexOf(cb);
        if (index === -1) return;
        physicsStepCallbacks.splice(index, 1);
        if (index <= stepCallbackIndex) stepCallbackIndex--;
    }

}

export {AmmoFunctions}



