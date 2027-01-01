import {AmmoFunctions} from "./AmmoFunctions.js";
import {evt} from "../event/evt.js";
import {ENUMS} from "../ENUMS.js";
import {loadModelAsset} from "../utils/AssetUtils.js";
import {getBodyPointer, unregisterBodyActivator} from "../utils/PhysicsUtils.js";
import {MATH} from "../MATH.js";
import {requestPhysicsConfig} from "./PhysicsConfigLoader.js";

"use strict";

let ammoFunctions;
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
        //    AMMO = Ammo
        //    console.log("Ammo Ready", ammo);
            ammoFunctions = new AmmoFunctions(ammo);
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
        world = ammoFunctions.createPhysicalWorld();
        requestPhysicsConfig(); // the physics config docs, as soon as the data index has loaded
        return world;
    };


    registerPhysicsStepCallback(cb) {
        ammoFunctions.addPhysStepCb(cb);
    }

    getStepTime() {
        return ammoFunctions.getSimModel().PhysicsStepTime;
    }

    /** Seconds the bodies have moved on for since the start. */
    getSimulatedTime() {
        return ammoFunctions.getSimModel().SimulatedTime;
    }

    getStepFraction() {
        return ammoFunctions.getStepFraction();
    }

    unregisterPhysicsStepCallback(cb) {
        ammoFunctions.removePhysStepC(cb);
    }

    getYGravity = function() {
        return ammoFunctions.getYGravity();
    };


    // shapeKey: bodies with the same key share one heightfield shape (a terrain dataset placed several times).
    buildPhysicalTerrain = function(data, size, posx, posz, min_height, max_height, maxProp, shapeKey) {
        let body = ammoFunctions.createPhysicalTerrain(world, data, size, posx, posz, min_height, max_height, maxProp, shapeKey);
        return body;
    };

    removePhysicalTerrain = function(body, shapeKey, releaseShape) {
        ammoFunctions.removePhysicalTerrain(world, body, shapeKey, releaseShape);
    };

    registerGeoBuffer = function(id, buffer) {
        ammoFunctions.setGeometryBuffer(id, buffer);
    };

    getGeoBuffer = function(assetId, cb) {

        let buffer = ammoFunctions.getGeometryBuffer(assetId);

        if (buffer) {
            cb(buffer)
        } else {
            function onModel(model) {
        //        console.log("physics buffer model", model.scene);
                let mesh = model.scene.children[0];
                window.AmmoAPI.registerGeoBuffer(assetId, mesh.geometry.attributes.position.array)
                cb(ammoFunctions.getGeometryBuffer(assetId))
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
            if (waiting === 0 && body.shapeRequest === request) ammoFunctions.replaceCompoundShape(world, body, children, mass);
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

            let loadedBuffer = ammoFunctions.getGeometryBuffer(assetId)

            if (loadedBuffer) {
                ammoFunctions.createRigidBody(obj3d, shapeName, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material);
            } else {

                function onModel(model) {
                    console.log("physics buffer model", model.scene);
                    let mesh = model.scene.children[0];
                    window.AmmoAPI.registerGeoBuffer(assetId, mesh.geometry.attributes.position.array)
                    ammoFunctions.createRigidBody(obj3d, shapeName, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material);
                }
                loadModelAsset(assetId, onModel)
            }


        } else {
            ammoFunctions.createRigidBody(obj3d, shapeName, mass, friction, pos, rot, scale, assetId, convex, children, onReady, material);
        }

    };


    requestBodyDeactivation = function(body) {
        ammoFunctions.relaxBodySimulation(body);
    };

    requestBodyActivation = function(body) {
        ammoFunctions.enableBodySimulation(body);
    };

    testBodyRelaxing(body) {
        return ammoFunctions.testDeactivation(body)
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
            ammoFunctions.enableBodySimulation(body);
        }

    };

    excludeBody = function(body) {

        if (!body) {
            console.log("No body", bi, body);
            return;
        }

    //    ammoFunctions.disableBodySimulation(body);
        body.activate(false);
        unregisterBodyActivator(getBodyPointer(body))
        MATH.splice(bodyIndex, body);
        ammoFunctions.returnBodyToPool(body);
        world.removeRigidBody(body);
    };


    /** A static body around a tree trunk (TrunkShape) with the wood's friction and damping. */
    createTrunkBody(trunk, position, quaternion, wood) {
        const body = ammoFunctions.createTrunkBody(trunk, position, quaternion, wood);
        this.includeBody(body);
        return body;
    }

    removeTrunkBody(body) {
        unregisterBodyActivator(getBodyPointer(body));
        MATH.splice(bodyIndex, body);
        ammoFunctions.destroyTrunkBody(world, body);
    }

    /** Makes a static body dynamic, or with mass 0 a dynamic one static where it is. */
    setBodyMass(body, mass) {
        ammoFunctions.setBodyMass(world, body, mass);
    }

    forEachContact(callback) {
        ammoFunctions.forEachContact(callback);
    }

    readBodyPose(body, position, quaternion) {
        ammoFunctions.readBodyPose(body, position, quaternion);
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
        status.updateTime = ammoFunctions.updatePhysicalWorld(world, dt)
    };

    applyForceAndTorqueToBody = function(forceVec3, torqueVec, body) {
        ammoFunctions.forceAndTorqueToBody(forceVec3, torqueVec, body)
    };

    applyForceAtPointToBody = function(forceVec3, pointVec, body) {
        ammoFunctions.forceAtPointToBody(forceVec3, pointVec, body)
    };


    setBodyPosition = function(body, posVec) {
        ammoFunctions.setBodyPosition(body, posVec);
    };

    setBodyDamping(body, velFactor, angFactor) {

        ammoFunctions.applyBodyDamping(body, velFactor, angFactor);
    }

    setBodyTransform = function(body, posVec, quat) {
        ammoFunctions.applyBodyTransform(body, posVec, quat);
    };

    setBodyVelocity = function(body, velVec) {

        ammoFunctions.setBodyVel(body, velVec);

    };

    raycastPhysicsWorld = function(position, direction, hitPositionStore, hitNormalStore, debugDraw, staticOnly) {

        let hit = ammoFunctions.physicsRayRange(world, position, direction, hitPositionStore, hitNormalStore, staticOnly);
        if (hit) {
            if (debugDraw) {
                evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:position, to:hit.position, color:'RED'});
            }
            return hit;
        }
        if (debugDraw) {
            ThreeAPI.tempVec3.copy(position).add(direction);
            evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:position, to:ThreeAPI.tempVec3, color:'GREEN'});
        }
    };


    raycastAllIntersectingBodies = function(position, direction, hitPositionStore, hitNormalStore) {
        return ammoFunctions.physicsRayGetIntersections(world, position, direction);
    };

    getAuxTransform() {
        return ammoFunctions.getAuxTransform();
    }

    getAuxVector3() {
        return ammoFunctions.getAuxVector();
    }

}

export {AmmoAPI}