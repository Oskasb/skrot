import * as World from "./AmmoWorld.js";
import * as Forces from "./AmmoForces.js";
import * as Raycast from "./AmmoRaycast.js";
import * as Terrain from "./AmmoTerrain.js";
import * as Bodies from "./AmmoBodies.js";
import {TRANSFORM_AUX, VECTOR_AUX, VECTOR_AUX2, setAmmo} from "./AmmoAux.js";
import {setShapesAmmo} from "./AmmoShapes.js";
import {evt} from "../event/evt.js";
import {ENUMS} from "../ENUMS.js";
import {loadModelAsset} from "../utils/AssetUtils.js";
import {getBodyPointer, unregisterBodyActivator} from "../utils/PhysicsUtils.js";
import {MATH} from "../MATH.js";
import {requestPhysicsConfig} from "./PhysicsConfigLoader.js";
import {Vector3} from "../../../../libs/three/Three.Core.js";

const tempVec3 = new Vector3();

"use strict";

let world;

let bodyIndex = [];



let status = {
    bodyCount:0,
    updateTime:0
};

let Ammo;

let initApi = function(onReady) {
        window.AMMO.then(function(ammo) {
            Ammo = ammo
            setAmmo(ammo);
            setShapesAmmo(ammo);
            Raycast.initRaycast();
            onReady()
        });
};

class AmmoAPI {

    constructor(onReady) {
        initApi(onReady);
    }

    getAmmo() {
        return Ammo;
    }

    initPhysics = function() {
        world = World.createPhysicalWorld();
        requestPhysicsConfig(); // the physics config docs, as soon as the data index has loaded
        return world;
    };


    registerPhysicsStepCallback(cb) {
        World.addPhysStepCb(cb);
    }

    getStepTime() {
        return World.getSimModel().PhysicsStepTime;
    }

    /** Seconds the bodies have moved on for since the start. */
    getSimulatedTime() {
        return World.getSimModel().SimulatedTime;
    }

    getStepFraction() {
        return World.getStepFraction();
    }

    unregisterPhysicsStepCallback(cb) {
        World.removePhysStepC(cb);
    }

    getYGravity = function() {
        return World.getYGravity();
    };


    // shapeKey: bodies with the same key share one heightfield shape (a terrain dataset placed several times).
    buildPhysicalTerrain = function(data, size, posx, posz, min_height, max_height, maxProp, shapeKey) {
        let body = Terrain.createPhysicalTerrain(world, data, size, posx, posz, min_height, max_height, maxProp, shapeKey);
        return body;
    };

    removePhysicalTerrain = function(body, shapeKey, releaseShape) {
        Terrain.removePhysicalTerrain(world, body, shapeKey, releaseShape);
    };

    registerGeoBuffer = function(id, buffer) {
        Bodies.setGeometryBuffer(id, buffer);
    };

    getGeoBuffer = function(assetId, cb) {

        let buffer = Bodies.getGeometryBuffer(assetId);

        if (buffer) {
            cb(buffer)
        } else {
            function onModel(model) {
        //        console.log("physics buffer model", model.scene);
                let mesh = model.scene.children[0];
                window.AmmoAPI.registerGeoBuffer(assetId, mesh.geometry.attributes.position.array)
                cb(Bodies.getGeometryBuffer(assetId))
            }
            loadModelAsset(assetId, onModel)
        }

    }

    /** Replaces the children of a body's compound shape, once the geometry of its hulls has loaded. */
    replaceBodyShape(body, children, mass) {
        const request = {};
        body.shapeRequest = request; // a later call wins over one still waiting for geometry
        const assets = [...new Set(children.filter((c) => c.shape === 'convex').map((c) => c.asset))];
        let waiting = assets.length + 1;
        const loaded = () => {
            waiting--;
            if (waiting === 0 && body.shapeRequest === request) Bodies.replaceCompoundShape(world, body, children, mass);
        };
        for (const asset of assets) this.getGeoBuffer(asset, loaded);
        loaded();
    }

    // material (optional): restitution, damping and angular_damping of the body (a physical doc shape); unset values
    // fall back to the physics_world body defaults.
    setupRigidBody = function(obj3d, shapeName, mass, friction, pos, rot, scale, assetId, convex, children, bodyReadyCB, material) {

        let onReady = function(body) {
            window.AmmoAPI.includeBody(body)



            bodyReadyCB(body);
        };

        if (typeof (assetId) === "string") {

            let loadedBuffer = Bodies.getGeometryBuffer(assetId)

            if (loadedBuffer) {
                Bodies.createRigidBody(obj3d, shapeName, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material);
            } else {
                // The caller's arrays are its own again, for the next body, while the model loads.
                pos = [...pos];
                rot = [...rot];
                scale = [...scale];

                function onModel(model) {
                    console.log("physics buffer model", model.scene);
                    let mesh = model.scene.children[0];
                    window.AmmoAPI.registerGeoBuffer(assetId, mesh.geometry.attributes.position.array)
                    Bodies.createRigidBody(obj3d, shapeName, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material);
                }
                loadModelAsset(assetId, onModel)
            }


        } else {
            Bodies.createRigidBody(obj3d, shapeName, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material);
        }

    };


    requestBodyDeactivation = function(body) {
        Bodies.relaxBodySimulation(body);
    };

    requestBodyActivation = function(body) {
        Bodies.enableBodySimulation(body);
    };

    testBodyRelaxing(body) {
        return Bodies.testDeactivation(body)
    }

    includeBody = function(body) {

        if (!world) return;

        if (!body) {
            console.log("Cant add !body", body);
            return;
        }

        if (bodyIndex.indexOf(body) !== -1) {
            console.warn("Body already included")
        } else {
            world.addRigidBody(body);
            body.activate(true);
            bodyIndex.push(body);
            Bodies.enableBodySimulation(body);
        }

    };

    excludeBody = function(body) {

        if (!body) {
            console.log("No body", bi, body);
            return;
        }

        body.activate(false);
        unregisterBodyActivator(getBodyPointer(body))
        MATH.splice(bodyIndex, body);
        Bodies.returnBodyToPool(body);
        world.removeRigidBody(body);
    };


    /**
     * A static body of a tree (TrunkShape) with the wood's friction and damping.
     * primitives: its own, then those on it, each with its position and quaternion from the body.
     * isYielding: it is felt (forEachContact) but stops nothing, until setTrunkMass.
     */
    createTrunkBody(primitives, position, quaternion, wood, isYielding = false) {
        const body = Bodies.createTrunkBody(world, primitives, position, quaternion, wood, isYielding);
        bodyIndex.push(body);
        return body;
    }

    /** Other primitives for the same body; setTrunkMass has to follow. */
    setTrunkShapes(body, primitives) {
        Bodies.setTrunkShapes(world, body, primitives);
    }

    removeTrunkBody(body) {
        unregisterBodyActivator(getBodyPointer(body));
        MATH.splice(bodyIndex, body);
        Bodies.destroyTrunkBody(world, body);
    }

    /** Makes a static body of a tree dynamic, or with mass 0 a dynamic one static where it is. */
    setTrunkMass(body, mass, isBranch = false) {
        Bodies.setTrunkMass(world, body, mass, isBranch);
    }

    forEachContact(callback) {
        World.forEachContact(callback);
    }

    readBodyPose(body, position, quaternion) {
        Bodies.readBodyPose(body, position, quaternion);
    }

    getBodyByPointer(ptr) {
        for (let i = 0; i < bodyIndex.length; i++) {
            const body = bodyIndex[i];
            const bPtr = getBodyPointer(body);
            if (bPtr === ptr) {
                return body;
            }
        }
        return null;
    }

    updatePhysicsSimulation = function(dt) {
        requestPhysicsConfig(); // no-op once requested; the world is made before the data index loads
        status.updateTime = World.updatePhysicalWorld(world, dt)
    };

    applyForceAndTorqueToBody = function(forceVec3, torqueVec, body) {
        Forces.forceAndTorqueToBody(forceVec3, torqueVec, body)
    };

    applyForceAtPointToBody = function(forceVec3, pointVec, body) {
        Forces.forceAtPointToBody(forceVec3, pointVec, body)
    };


    setBodyPosition = function(body, posVec) {
        Bodies.setBodyPosition(body, posVec);
    };

    setBodyDamping(body, velFactor, angFactor) {

        Bodies.applyBodyDamping(body, velFactor, angFactor);
    }

    setBodyTransform = function(body, posVec, quat) {
        Bodies.applyBodyTransform(body, posVec, quat);
    };

    setBodyVelocity = function(body, velVec) {
    };

    raycastPhysicsWorld = function(position, direction, hitPositionStore, hitNormalStore, debugDraw, staticOnly) {

        let hit = Raycast.physicsRayRange(world, position, direction, hitPositionStore, hitNormalStore, staticOnly);
        if (hit) {
            if (debugDraw) {
                evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:position, to:hit.position, color:'RED'});
            }
            return hit;
        }
        if (debugDraw) {
            tempVec3.copy(position).add(direction);
            evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:position, to:tempVec3, color:'GREEN'});
        }
    };


    raycastAllIntersectingBodies = function(position, direction, hitPositionStore, hitNormalStore) {
        return Raycast.physicsRayGetIntersections(world, position, direction);
    };

    /** Metres across along the ground, of the box around a body as it lies now. */
    getBodyWidth(body) {
        body.getAabb(VECTOR_AUX, VECTOR_AUX2);
        return Math.max(VECTOR_AUX2.x() - VECTOR_AUX.x(), VECTOR_AUX2.z() - VECTOR_AUX.z());
    }

    getAuxTransform() {
        return TRANSFORM_AUX;
    }

    getAuxVector3() {
        return VECTOR_AUX;
    }

}

export {AmmoAPI}