import {Quaternion, Vector3} from "three/webgpu";
import {addPhysicsProbeListener, activatePhysicsProbe} from "../../../application/physics/PhysicsLodGrid.js";
import {getBodyAngularVelocity, getBodyPointer, getBodyVelocity, registerBodyActivationCB} from "../../../application/utils/PhysicsUtils.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";
import {
    clearForestLayout, forestDoc, forestSection, forEachPlantedTree, getForestSide, resolveTree, standTree
} from "./ForestLayout.js";
import {trunkShape, trunkVolume} from "./TrunkShape.js";
import {blastOnTrunk} from "./TrunkBlast.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

// The trees' trunks in the physics. Each component of a tree has a body of its own, shaped by the "trunks" of its batch
// document. The bodies are made around the physics probes (vehicles, shells, missiles, the sight's mark) and removed when
// none has been near for a while. They are static until something hits them (a shell, a missile), pushes on them (a
// vehicle) or explodes near them (blastForest) with more momentum than the wood takes: from the struck component up the
// tree then comes loose, falls, and stays where it comes to rest.

const REACH = 60;               // m around a probe where trees have bodies
const REACH_UP = 120;           // m above the ground a probe still counts
const CELL = 20;                // m: a probe counts for its whole cell, which is looked at ...
const CELL_SECONDS = 0.25;      // ... this often
const IDLE_SECONDS = 6;         // without a probe until the bodies go
const REST_SPEED = 0.3;         // m/s and rad/s: a fallen trunk that is slower for REST_SECONDS is static again
const LYING_REST_SPEED = 1.2;   // the same for one that lies: it slides no further
const REST_SECONDS = 1;
const LYING = 0.35;             // a trunk leaning further over than this (cosine from upright) lies on its branches,
const LYING_DAMPING = [0.5, 0.97]; // which the primitive lacks: they keep it from rolling away (linear, angular)
const FALL_SECONDS = 45;        // at most
const SEA_FLOOR = -30;          // m: where sunken ones stop
const WOOD = {density: 200, strength: 150, friction: 1, damping: 0.05, angular_damping: 0.3};

const UP = new Vector3(0, 1, 0);
const handled = new Set();      // probe cells of the current CELL_SECONDS
const standing = new Set();     // trees with bodies
const loose = new Map();        // falling component -> { since, rest }
const trunks = new Map();       // body pointer -> component
const pushed = [];              // component, impulse: of the last step's contacts
const axis = new Vector3();
const position = new Vector3();
const quaternion = new Quaternion();
const blastPush = new Vector3();
const blastPoint = new Vector3();
let handledSince = 0;
let lastSweep = 0;
let updating = false;
let listening = false;

function available() {
    return typeof AmmoAPI !== 'undefined' && AmmoAPI && typeof AmmoAPI.createTrunkBody === 'function';
}

function startForestPhysics() {
    if (listening) return;
    listening = true;
    addPhysicsProbeListener(probe);
}

/** Where the body of a component is, from where the component is drawn. */
function bodyPose(part) {
    position.fromArray(part.shape.center).applyQuaternion(part.quaternion).add(part.position);
    quaternion.copy(part.quaternion).multiply(part.tilt);
}

function makeBody(part, batch) {
    if (!part.shape) {
        const trunk = batch['trunks'][part.geometry];
        if (!trunk) return;
        const wood = Object.assign({}, WOOD, batch['wood']);
        part.shape = trunkShape(trunk, part.tree.size, part === part.tree.parts[0]);
        part.tilt = new Quaternion().setFromUnitVectors(UP, axis.fromArray(part.shape.axis));
        part.wood = wood;
        part.mass = trunkVolume(part.shape) * wood.density;
        part.strength = trunk.rooted ? Infinity : Math.PI * part.shape.radius ** 2 * wood.strength;
    }
    bodyPose(part);
    part.body = AmmoAPI.createTrunkBody(part.shape, position, quaternion, part.wood);
    trunks.set(getBodyPointer(part.body), part);
    registerBodyActivationCB(getBodyPointer(part.body), (momentum) => strike(part, momentum));
}

function removeBody(part) {
    loose.delete(part);
    if (part.body) {
        trunks.delete(getBodyPointer(part.body));
        AmmoAPI.removeTrunkBody(part.body);
    }
    part.body = null;
}

function notePush(pointerA, pointerB, impulse) {
    const a = trunks.get(pointerA), b = trunks.get(pointerB);
    if (a && !b) pushed.push(a, impulse);
    else if (b && !a) pushed.push(b, impulse);
}

/** Each physics step: what leaned on or ran into the trunks in the last one. */
function feelContacts() {
    if (trunks.size === 0) return;
    AmmoAPI.forEachContact(notePush);
    for (let i = 0; i < pushed.length; i += 2) strike(pushed[i], pushed[i + 1]);
    pushed.length = 0;
}

/** Something hit a component with this momentum (kg m/s), or is about to. */
function strike(part, momentum) {
    if (!(momentum > 0) || loose.has(part)) return;
    part.damage += momentum;
    if (part.damage < part.strength) return;
    const parts = part.tree.parts;
    // What stood on it falls too; a component that lies on the ground moves alone.
    const from = parts.indexOf(part);
    for (let i = from; i < parts.length; i++) {
        if (i === from || !parts[i].broken) setLoose(parts[i]);
    }
}

function setLoose(part) {
    if (!part.body || loose.has(part)) return;
    part.broken = true;
    AmmoAPI.setBodyMass(part.body, part.mass);
    loose.set(part, {since: getFrame().gameTime, rest: 0});
    if (!updating) {
        updating = true;
        registerPrerenderCallback(updateLoose);
    }
}

/** Each frame while trunks fall: draws them where their bodies are, and ends the ones at rest. */
function updateLoose() {
    const {gameTime, tpf} = getFrame();
    for (const [part, state] of [...loose]) {
        AmmoAPI.readBodyPose(part.body, position, quaternion);
        activatePhysicsProbe(position); // the ground and the trees it falls on
        part.quaternion.copy(quaternion).multiply(part.tilt.clone().invert());
        part.position.fromArray(part.shape.center).applyQuaternion(part.quaternion).negate().add(position);
        if (part.tree.view) part.tree.view.call.updateParts();

        // One that balances upright has not come to rest: only a tree that lies, or leans on something, stays.
        const tilt = Math.abs(axis.copy(UP).applyQuaternion(quaternion).y);
        const upright = tilt > 0.97;
        const lies = tilt < LYING && position.y - terrainAt(position) < part.shape.radius * 3;
        if (lies) AmmoAPI.setBodyDamping(part.body, LYING_DAMPING[0], LYING_DAMPING[1]);
        else AmmoAPI.setBodyDamping(part.body, part.wood.damping, part.wood.angular_damping);
        const slow = lies ? LYING_REST_SPEED : REST_SPEED;
        const isSlow = getBodyVelocity(part.body).length() < slow && getBodyAngularVelocity(part.body).length() < slow;
        state.rest = isSlow ? state.rest + tpf : 0;
        if ((state.rest > REST_SECONDS && !upright) || gameTime - state.since > FALL_SECONDS || position.y < SEA_FLOOR) {
            loose.delete(part);
            part.damage = 0;
            AmmoAPI.setBodyMass(part.body, 0);
        }
    }
    if (loose.size === 0) {
        updating = false;
        unregisterPrerenderCallback(updateLoose);
    }
}

function wakeTree(tree, now) {
    tree.lastProbe = now;
    if (standing.has(tree) || !resolveTree(tree)) return;
    const batch = forestDoc(tree.batch);
    if (!batch || !batch['trunks']) return;
    for (const part of tree.parts) {
        if (!part.body) makeBody(part, batch);
    }
    standing.add(tree);
}

/** A component can have fallen some way from where its tree grew. */
function isNear(tree, x, z) {
    if (Math.hypot(tree.position.x - x, tree.position.z - z) < REACH) return true;
    return tree.parts.some((part) => part.broken && Math.hypot(part.position.x - x, part.position.z - z) < REACH);
}

function probe(pos) {
    const side = getForestSide();
    if (!side || !available()) return;
    AmmoAPI.registerPhysicsStepCallback(feelContacts); // once: a second time does nothing
    const now = performance.now() / 1000;
    if (now - handledSince > CELL_SECONDS) {
        handledSince = now;
        handled.clear();
    }
    const cellX = Math.floor(pos.x / CELL), cellZ = Math.floor(pos.z / CELL);
    const key = cellX + '_' + cellZ + '_' + Math.floor(pos.y / CELL);
    if (handled.has(key)) return;
    handled.add(key);
    if (now - lastSweep > 1) sweep(now);
    if (pos.y > terrainAt(pos) + REACH_UP) return;

    wakeTreesNear((cellX + 0.5) * CELL, (cellZ + 0.5) * CELL, side, now);
}

function wakeTreesNear(x, z, side, now) {
    for (let sx = Math.floor((x - REACH) / side); sx <= Math.floor((x + REACH) / side); sx++) {
        for (let sz = Math.floor((z - REACH) / side); sz <= Math.floor((z + REACH) / side); sz++) {
            const trees = forestSection(sx, sz);
            if (!trees) continue;
            for (const tree of trees) {
                if (tree.stands !== false && isNear(tree, x, z)) wakeTree(tree, now);
            }
        }
    }
}

/** An explosion: its blast (Weapon option blast) fells the trees it is strong enough for, away from it. */
function blastForest(burst, blast) {
    const side = getForestSide();
    if (!side || !available()) return;
    wakeTreesNear(burst.x, burst.z, side, performance.now() / 1000);
    for (const tree of standing) {
        for (const part of tree.parts) {
            if (!part.body) continue;
            AmmoAPI.readBodyPose(part.body, position, quaternion);
            axis.copy(UP).applyQuaternion(quaternion);
            const momentum = blastOnTrunk(blast, burst, part.shape, position, axis, blastPush, blastPoint);
            if (momentum === 0) continue;
            strike(part, momentum);
            if (loose.has(part)) AmmoAPI.applyForceAtPointToBody(blastPush, blastPoint, part.body);
        }
    }
}

function sweep(now) {
    lastSweep = now;
    for (const tree of standing) {
        if (now - tree.lastProbe < IDLE_SECONDS || tree.parts.some((part) => loose.has(part))) continue;
        tree.parts.forEach(removeBody);
        standing.delete(tree);
    }
}

function removeAllBodies() {
    for (const tree of standing) tree.parts.forEach(removeBody);
    standing.clear();
    handled.clear();
}

/** Every felled tree stands again (the game starts over). */
function restoreForest() {
    removeAllBodies();
    forEachPlantedTree((tree) => {
        if (!tree.parts.some((part) => part.broken || part.damage)) return;
        standTree(tree);
        if (tree.view) tree.view.call.updateParts();
    });
}

/** The ground changed: the trees are planted again. */
function replantForest() {
    removeAllBodies();
    clearForestLayout();
}

/** Trees with bodies and components that fall, for diagnostics. */
function forestPhysicsCount() {
    return {trees: standing.size, loose: loose.size};
}

export {startForestPhysics, blastForest, restoreForest, replantForest, forestPhysicsCount};
