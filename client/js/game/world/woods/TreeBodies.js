// The trees' wood in the physics. Each component and each small branch of a tree has a body of its own, shaped by the
// "trunks" of its batch document. They are static until something hits them (a shell, a missile), pushes on them (a
// vehicle) or explodes near them with more momentum than the wood takes. A small branch then breaks off alone; from a
// struck component up the tree comes loose, with the small branches that are still on it as parts of its body. What
// fell stays where it comes to rest. Which trees have bodies is up to ForestPhysics, and to the props tool.

import {Object3D, Quaternion, Vector3} from "three/webgpu";
import {activatePhysicsProbe} from "../../../application/physics/PhysicsLodGrid.js";
import {getBodyAngularVelocity, getBodyPointer, getBodyVelocity, registerBodyActivationCB} from "../../../application/utils/PhysicsUtils.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";
import {trunkShape, trunkVolume} from "./TrunkShape.js";
import {jointOnTrunk} from "./ComponentPlaces.js";
import {blastOnTrunk} from "./TrunkBlast.js";
import {allParts, placeBranchPart} from "./TreeParts.js";

const REST_SPEED = 0.3;         // m/s and rad/s: a fallen part that is slower for REST_SECONDS is static again
const LYING_REST_SPEED = 1.2;   // the same for one that lies: it slides no further
const REST_SECONDS = 1;
const LYING = 0.35;             // one leaning further over than this (cosine from upright) lies on its leaves,
const LYING_DAMPING = [0.5, 0.97]; // which the primitives lack: they keep it from rolling away (linear, angular)
const FALL_SECONDS = 45;        // at most
const SEA_FLOOR = -30;          // m: where sunken ones stop
const WOOD = {density: 200, strength: 150, friction: 1, damping: 0.05, angular_damping: 0.3};

const UP = new Vector3(0, 1, 0);
const loose = new Map();        // falling part -> { since, rest }
const byPointer = new Map();    // body pointer -> part
const pushed = [];              // part, impulse: of the last step's contacts
const views = new Set();        // of the trees that moved this frame
const axis = new Vector3();
const position = new Vector3();
const quaternion = new Quaternion();
const origin = new Vector3();
const turned = new Quaternion();
const blastPush = new Vector3();
const blastPoint = new Vector3();
const drawn = new Object3D();
let updating = false;
let simulated = 0;              // s: when updateLoose last ran

/** What leans on or runs into the trees is felt from now on. */
function startTreeBodies() {
    AmmoAPI.registerPhysicsStepCallback(feelContacts); // once: a second time does nothing
}

/** Where the body of a part is, from where the part is drawn. */
function bodyPose(part, position, quaternion) {
    if (part.branch) placeBranchPart(drawn, part);
    const {position: at, quaternion: turn} = part.branch ? drawn : part;
    position.fromArray(part.shape.center).applyQuaternion(turn).add(at);
    quaternion.copy(turn).multiply(part.tilt);
}

/** Its primitive and wood, the first time: false if its model has none. */
function shapePart(part, batch) {
    if (part.shape) return true;
    const trunk = batch['trunks'][part.geometry];
    if (!trunk) return false;
    part.wood = Object.assign({}, WOOD, batch['wood']);
    part.shape = trunkShape(trunk, part.scale.toArray(), part === part.tree.parts[0] ? jointOnTrunk(part.tree.places) : Infinity);
    part.tilt = new Quaternion().setFromUnitVectors(UP, axis.fromArray(part.shape.axis));
    part.mass = trunkVolume(part.shape) * part.wood.density;
    part.strength = trunk.rooted ? Infinity : Math.PI * part.shape.radius ** 2 * part.wood.strength;
    return true;
}

/** The small branches that are still on a component and have a primitive. */
function branchesOn(part) {
    return part.branch ? [] : part.tree.small.filter((small) => small.on === part && !small.broken && small.shape);
}

/** A part's primitive, and with it those of its small branches, each where it is from the part's body. */
function primitives(part, withBranches) {
    if (!withBranches) return [part.shape];
    bodyPose(part, origin, turned);
    turned.invert();
    return [part.shape, ...branchesOn(part).map((small) => {
        bodyPose(small, position, quaternion);
        return {
            ...small.shape,
            position: position.clone().sub(origin).applyQuaternion(turned),
            quaternion: quaternion.clone().premultiply(turned)
        };
    })];
}

function makeBody(part) {
    const shapes = primitives(part, part.broken);
    bodyPose(part, position, quaternion);
    part.body = AmmoAPI.createTrunkBody(shapes, position, quaternion, part.wood, !!part.branch && !part.broken);
    const pointer = getBodyPointer(part.body);
    byPointer.set(pointer, part);
    registerBodyActivationCB(pointer, (momentum) => strike(part, momentum));
}

function removeBody(part) {
    loose.delete(part);
    if (part.body) {
        byPointer.delete(getBodyPointer(part.body));
        AmmoAPI.removeTrunkBody(part.body);
    }
    part.body = null;
}

/** Gives a tree with small branches (addSmallBranches) its bodies; batch: the data of its batch document. */
function makeTreeBodies(tree, batch) {
    const parts = allParts(tree).filter((part) => shapePart(part, batch));
    for (const part of parts) {
        if (!part.body && (!part.branch || part.broken || !part.on.broken)) makeBody(part);
    }
}

function removeTreeBodies(tree) {
    allParts(tree).forEach(removeBody);
}

function isFalling(tree) {
    return loose.size > 0 && allParts(tree).some((part) => loose.has(part));
}

function notePush(pointerA, pointerB, impulse) {
    const a = byPointer.get(pointerA), b = byPointer.get(pointerB);
    if (a && !b) pushed.push(a, impulse || momentumInto(a, pointerB));
    else if (b && !a) pushed.push(b, impulse || momentumInto(b, pointerA));
}

/**
 * Of what touches a small branch that still grows: that stops nothing by itself, or it would hold an aircraft like a
 * post until it snaps. Snapped, it is in the way with its own mass.
 */
function momentumInto(part, pointer) {
    const body = part.branch && !part.broken && AmmoAPI.getBodyByPointer(pointer);
    return body ? getBodyVelocity(body).length() * (body.mass || 0) : 0;
}

/** Each physics step: what leaned on or ran into the trees in the last one. */
function feelContacts() {
    if (byPointer.size === 0) return;
    AmmoAPI.forEachContact(notePush);
    for (let i = 0; i < pushed.length; i += 2) strike(pushed[i], pushed[i + 1]);
    pushed.length = 0;
}

/** Something hit a part with this momentum (kg m/s), or is about to. */
function strike(part, momentum) {
    if (!(momentum > 0) || !part.body || loose.has(part)) return;
    part.damage += momentum;
    if (part.damage < part.strength) return;
    if (part.branch) {
        setLoose(part);
        return;
    }
    const parts = part.tree.parts;
    // What stood on it falls too; a component that lies on the ground moves alone.
    const from = parts.indexOf(part);
    for (let i = from; i < parts.length; i++) {
        if (i === from || !parts[i].broken) setLoose(parts[i]);
    }
}

function setLoose(part) {
    if (!part.body || loose.has(part)) return;
    let mass = part.mass;
    if (part.branch) {
        if (!part.broken) { // where it grew is where it starts to fall
            placeBranchPart(drawn, part);
            part.position.copy(drawn.position);
            part.quaternion.copy(drawn.quaternion);
        }
    } else {
        const branches = branchesOn(part);
        if (!part.broken && branches.length) {
            AmmoAPI.setTrunkShapes(part.body, primitives(part, true));
            branches.forEach(removeBody);
        }
        for (const small of branches) mass += small.mass;
    }
    part.broken = true;
    AmmoAPI.setTrunkMass(part.body, mass, !!part.branch);
    loose.set(part, {since: AmmoAPI.getSimulatedTime(), rest: 0});
    if (!updating) {
        updating = true;
        simulated = AmmoAPI.getSimulatedTime();
        registerPrerenderCallback(updateLoose);
    }
}

/** Each frame while something falls: draws it where its body is, and ends what is at rest. */
function updateLoose() {
    const now = AmmoAPI.getSimulatedTime();
    const passed = now - simulated;
    simulated = now;
    for (const [part, state] of [...loose]) {
        AmmoAPI.readBodyPose(part.body, position, quaternion);
        activatePhysicsProbe(position); // the ground and the trees it falls on
        part.quaternion.copy(quaternion).multiply(turned.copy(part.tilt).invert());
        part.position.fromArray(part.shape.center).applyQuaternion(part.quaternion).negate().add(position);
        if (part.tree.view) views.add(part.tree.view);

        // One that balances upright has not come to rest: only what lies, or leans on something, stays.
        const tilt = Math.abs(axis.copy(UP).applyQuaternion(quaternion).y);
        const upright = tilt > 0.97;
        const ground = part.tree.ground ?? terrainAt(position);
        const lies = tilt < LYING && position.y - ground < part.shape.radius * 3;
        if (lies) AmmoAPI.setBodyDamping(part.body, LYING_DAMPING[0], LYING_DAMPING[1]);
        else AmmoAPI.setBodyDamping(part.body, part.wood.damping, part.wood.angular_damping);
        const slow = lies ? LYING_REST_SPEED : REST_SPEED;
        const isSlow = getBodyVelocity(part.body).length() < slow && getBodyAngularVelocity(part.body).length() < slow;
        state.rest = isSlow ? state.rest + passed : 0;
        if ((state.rest > REST_SECONDS && !upright) || now - state.since > FALL_SECONDS || position.y < SEA_FLOOR) {
            loose.delete(part);
            part.damage = 0;
            AmmoAPI.setTrunkMass(part.body, 0);
        }
    }
    for (const view of views) view.call.updateParts();
    views.clear();
    if (loose.size === 0) {
        updating = false;
        unregisterPrerenderCallback(updateLoose);
    }
}

/** An explosion (Weapon option blast): it breaks what it is strong enough for off a tree, away from it. */
function blastTree(tree, burst, blast) {
    for (const part of allParts(tree)) { // the components first: small branches fall with them
        if (!part.body) continue;
        AmmoAPI.readBodyPose(part.body, position, quaternion);
        axis.copy(UP).applyQuaternion(quaternion);
        const momentum = blastOnTrunk(blast, burst, part.shape, position, axis, blastPush, blastPoint);
        if (momentum === 0) continue;
        hitPart(part, momentum, blastPush, blastPoint);
    }
}

/** A hit with this momentum, which also pushes the part if it is or comes loose: push in kg m/s at a point from its middle. */
function hitPart(part, momentum, push, at) {
    strike(part, momentum);
    if (loose.has(part)) AmmoAPI.applyForceAtPointToBody(push, at, part.body);
    return loose.has(part);
}

/** Parts that fall now. */
function looseCount() {
    return loose.size;
}

export {startTreeBodies, makeTreeBodies, removeTreeBodies, isFalling, hitPart, blastTree, looseCount};
