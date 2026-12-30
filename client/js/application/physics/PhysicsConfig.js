// Physics config docs (data/json/config/physics). The objects below are the code defaults and equal the docs; a doc
// overwrites its object in place when it arrives (and again on every hot reload), so modules that hold a reference
// to one always read the current values. A missing doc leaves the defaults in place.
//
// This module imports nothing, so modules can read it while they are evaluated whatever the import order; the
// docs are loaded by PhysicsConfigLoader.js.

const PHYSICS_WORLD_DOC = 'physics_world';
const ATMOSPHERE_DOC = 'atmosphere';

// config:physics:World
const PHYSICS_WORLD = {
    gravity: -9.81,         // = MATH.G
    step: {
        time: 0.01,         // fixed physics step, seconds
        maxSubSteps: 1,     // Bullet sub steps per step
        maxCatchUpSteps: 5  // steps taken in one frame before the physics clock jumps to the render clock
    },
    sleep: {
        linear: 1.0,        // dynamic body sleeping thresholds (btRigidBodyConstructionInfo)
        angular: 0.4
    },
    deactivation: {
        maxSpeed: 2,        // a relaxing body above this speed (sum of |v| axes) stays simulated
        maxMotion: 0.01     // below this speed + spin the body leaves the simulation
    },
    body: {
        restitution: 0.5,
        damping: 0.1,
        angularDamping: 0.2,
        friction: 2.9
    },
    terrain: {
        friction: 10.0,
        restitution: 0.3,
        damping: 0.2,
        margin: 0.5
    },
    lodGrid: {
        cellSize: 50,       // metres per physics activation cell
        activationFrames: 5 // frames a probed cell (and its neighbours) stays active
    }
};

// config:physics:Atmosphere
const ATMOSPHERE = {
    speedOfSound: 340.3,    // m/s at sea level
    // Speed of sound relative to sea level by altitude (m), [[altitude, factor], ...].
    machByAlt: [[0, 1], [12200, 0.867], [12200, 0.867], [20000, 0.867], [32000, 0.88]],
    waterDensity: 1025      // kg/m3; reference only, the buoyancy does not read it (PhysicalBody buoyancy_force)
};

const configs = {};
configs[PHYSICS_WORLD_DOC] = {target: PHYSICS_WORLD, listeners: []};
configs[ATMOSPHERE_DOC] = {target: ATMOSPHERE, listeners: []};

function assignDeep(target, source) {
    for (const key in source) {
        const value = source[key];
        if (value && typeof value === 'object' && !Array.isArray(value)
            && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
            assignDeep(target[key], value);
        } else if (key !== 'id') {
            target[key] = value;
        }
    }
}

/** The ids of the physics config docs. */
function physicsConfigDocIds() {
    return Object.keys(configs);
}

/** Writes a loaded config doc's data over its config object and tells the listeners. */
function applyPhysicsConfigDoc(docId, data) {
    const config = configs[docId];
    if (!config || !data) return;
    assignDeep(config.target, data);
    for (let i = 0; i < config.listeners.length; i++) {
        config.listeners[i](config.target);
    }
}

/** Calls cb(config) each time the physics_world doc is applied. */
function onPhysicsWorldConfig(cb) {
    configs[PHYSICS_WORLD_DOC].listeners.push(cb);
}

function getPhysicsWorldConfig() {
    return PHYSICS_WORLD;
}

function getAtmosphere() {
    return ATMOSPHERE;
}

export {
    physicsConfigDocIds,
    applyPhysicsConfigDoc,
    onPhysicsWorldConfig,
    getPhysicsWorldConfig,
    getAtmosphere
}
