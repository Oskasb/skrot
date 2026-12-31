// Bullet (Ammo) constants, shared by the physics and game modules. Imports nothing.

// Activation states of a collision object (btCollisionObject ACTIVE_TAG ... DISABLE_SIMULATION).
const ACTIVATION_STATE = Object.freeze({
    ACTIVE: 1,
    ISLAND_SLEEPING: 2,
    WANTS_DEACTIVATION: 3,
    DISABLE_DEACTIVATION: 4,
    DISABLE_SIMULATION: 5
});

// Collision flags of a collision object (btCollisionObject::CollisionFlags).
const COLLISION_FLAGS = Object.freeze({
    CF_STATIC_OBJECT: 1,
    CF_KINEMATIC_OBJECT: 2,
    CF_NO_CONTACT_RESPONSE: 4,
    CF_CUSTOM_MATERIAL_CALLBACK: 8,
    CF_CHARACTER_OBJECT: 16,
    CF_DISABLE_VISUALIZE_OBJECT: 32,
    CF_DISABLE_SPU_COLLISION_PROCESSING: 64
});

// Where things are parked out of sight while unused. They differ, and each stays what its code always used:
// BODY a pooled physics body (AmmoFunctions), INSTANCE_Y a hidden instance (InstanceSpatial, ThreeSetup -100000),
// MODEL_Y a loading model (ThreeModel -5000), EFFECT_Y an idle effect (GameEffect -1000).
const PARK_POSITIONS = Object.freeze({
    BODY: Object.freeze([1000, 0, 1000]),
    INSTANCE_Y: -100000,
    MODEL_Y: -5000,
    EFFECT_Y: -1000
});

// Broadphase groups: Bullet's own (btBroadphaseProxy), which addRigidBody(body) picks from, and TERRAIN for the
// heightfields. Terrain collides with everything the static group does; characters leave it out and follow it with rays.
const COLLISION_GROUPS = {
    DEFAULT:1,
    STATIC:2,
    CHARACTER:32,
    TERRAIN:64,
    ALL:-1
};

// Rays hit the terrain this far below its drawn height (contacts: this much less the terrain's margin), m.
const TERRAIN_DROP = 0.1;

export {
    ACTIVATION_STATE,
    COLLISION_FLAGS,
    PARK_POSITIONS,
    COLLISION_GROUPS,
    TERRAIN_DROP
}
