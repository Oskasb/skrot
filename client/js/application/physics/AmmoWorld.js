// The physics world: its settings (physics_world), the steps it takes, and what touched in the last one.

import {MATH} from "../MATH.js";
import {getPhysicsWorldConfig, onPhysicsWorldConfig} from "./PhysicsConfig.js";
import {Ammo} from "./AmmoAux.js";

const worldCfg = getPhysicsWorldConfig(); // code defaults until the doc loads

let dispatcher;
let physicsWorld;

const physicsStepCallbacks = [];
let stepCallbackIndex = -1; // of the callback that runs now

const MODEL = {
    PhysicsStepTime: worldCfg.step.time,
    PhysicsMaxSubSteps: worldCfg.step.maxSubSteps,
    PhysicsTotalTime: 0,
    TotalRenderTime: 0,
    SimulatedTime: 0 // of the steps taken; the clocks above also pass the steps a slow frame skips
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

function createPhysicalWorld() {
    const collisionConfiguration = new Ammo.btDefaultCollisionConfiguration();
    dispatcher = new Ammo.btCollisionDispatcher( collisionConfiguration );
    const broadphase = new Ammo.btDbvtBroadphase();
    const solver = new Ammo.btSequentialImpulseConstraintSolver();
    physicsWorld = new Ammo.btDiscreteDynamicsWorld( dispatcher, broadphase, solver, collisionConfiguration );
    applyWorldConfig();
    return physicsWorld;
}

function getYGravity() {
    return worldCfg.gravity;
}

function updatePhysicalWorld(world, dt) {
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
        if (step > maxCleanSteps || performance.now() - timePre > worldCfg.step.maxCatchUpMs) {
            MODEL.PhysicsTotalTime = MODEL.TotalRenderTime + MODEL.PhysicsStepTime
        }
    }

    let physTime = performance.now() - timePre;
    return physTime;
}

/** How far the render clock is into the last physics step (0..1), for drawing between the last two steps. */
function getStepFraction() {
    const ahead = MODEL.PhysicsTotalTime - MODEL.TotalRenderTime - MODEL.PhysicsStepTime;
    return MATH.clamp(1 - ahead / MODEL.PhysicsStepTime, 0, 1);
}

function getSimModel() {
    return MODEL;
}

function addPhysStepCb(cb) {
    if (physicsStepCallbacks.indexOf(cb) === -1) {
        physicsStepCallbacks.push(cb);
    }
}

function removePhysStepC(cb) {
    const index = physicsStepCallbacks.indexOf(cb);
    if (index === -1) return;
    physicsStepCallbacks.splice(index, 1);
    if (index <= stepCallbackIndex) stepCallbackIndex--;
}

/** callback(pointer, pointer, impulse) for each pair of bodies that pushed on each other in the last step (kg m/s). */
function forEachContact(callback) {
    const count = dispatcher.getNumManifolds();
    for (let i = 0; i < count; i++) {
        const manifold = dispatcher.getManifoldByIndexInternal(i);
        if (manifold.getNumContacts() === 0) continue;
        let impulse = 0; // stays so where one of them gives no resistance
        for (let j = manifold.getNumContacts() - 1; j >= 0; j--) impulse += manifold.getContactPoint(j).getAppliedImpulse();
        callback(Ammo.getPointer(manifold.getBody0()), Ammo.getPointer(manifold.getBody1()), impulse);
    }
}

export {
    createPhysicalWorld,
    getYGravity,
    updatePhysicalWorld,
    getStepFraction,
    getSimModel,
    addPhysStepCb,
    removePhysStepC,
    forEachContact
}
