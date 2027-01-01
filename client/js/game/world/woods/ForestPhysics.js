import {addPhysicsProbeListener} from "../../../application/physics/PhysicsLodGrid.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";
import {
    clearForestLayout, forestDoc, forestSection, forEachPlantedTree, getForestSide, resolveTree, treeBranches
} from "./ForestLayout.js";
import {addSmallBranches, allParts, isBroken, standTree} from "./TreeParts.js";
import {blastTree, isFalling, looseCount, makeTreeBodies, removeTreeBodies, startTreeBodies} from "./TreeBodies.js";

// Which trees have bodies (TreeBodies): those around the physics probes (vehicles, shells, missiles, the sight's mark).
// The bodies are removed when no probe has been near for a while.

const REACH = 60;               // m around a probe where trees have bodies
const REACH_UP = 120;           // m above the ground a probe still counts
const CELL = 20;                // m: a probe counts for its whole cell, which is looked at ...
const CELL_SECONDS = 0.25;      // ... this often
const IDLE_SECONDS = 6;         // without a probe until the bodies go

const handled = new Set();      // probe cells of the current CELL_SECONDS
const standing = new Set();     // trees with bodies
let handledSince = 0;
let lastSweep = 0;
let listening = false;

function available() {
    return typeof AmmoAPI !== 'undefined' && AmmoAPI && typeof AmmoAPI.createTrunkBody === 'function';
}

function startForestPhysics() {
    if (listening) return;
    listening = true;
    addPhysicsProbeListener(probe);
}

function wakeTree(tree, now) {
    tree.lastProbe = now;
    if (standing.has(tree) || !resolveTree(tree)) return;
    const batch = forestDoc(tree.batch);
    if (!batch || !batch['trunks']) return;
    if (!tree.small) addSmallBranches(tree, treeBranches(tree));
    makeTreeBodies(tree, batch);
    standing.add(tree);
}

/** A part can have fallen some way from where its tree grew. */
function isNear(tree, x, z) {
    if (Math.hypot(tree.position.x - x, tree.position.z - z) < REACH) return true;
    return allParts(tree).some((part) => part.broken && Math.hypot(part.position.x - x, part.position.z - z) < REACH);
}

function probe(pos) {
    const side = getForestSide();
    if (!side || !available()) return;
    startTreeBodies();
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

/** An explosion: its blast (Weapon option blast) breaks the trees it is strong enough for, away from it. */
function blastForest(burst, blast) {
    const side = getForestSide();
    if (!side || !available()) return;
    wakeTreesNear(burst.x, burst.z, side, performance.now() / 1000);
    for (const tree of standing) blastTree(tree, burst, blast);
}

function sweep(now) {
    lastSweep = now;
    for (const tree of standing) {
        if (now - tree.lastProbe < IDLE_SECONDS || isFalling(tree)) continue;
        removeTreeBodies(tree);
        standing.delete(tree);
    }
}

function removeAllBodies() {
    for (const tree of standing) removeTreeBodies(tree);
    standing.clear();
    handled.clear();
}

/** Every felled tree stands again (the game starts over). */
function restoreForest() {
    removeAllBodies();
    forEachPlantedTree((tree) => {
        if (!isBroken(tree) && !allParts(tree).some((part) => part.damage)) return;
        standTree(tree);
        if (tree.view) tree.view.call.updateParts();
    });
}

/** The ground changed: the trees are planted again. */
function replantForest() {
    removeAllBodies();
    clearForestLayout();
}

/** Trees with bodies and parts that fall, for diagnostics. */
function forestPhysicsCount() {
    return {trees: standing.size, loose: looseCount()};
}

export {startForestPhysics, blastForest, restoreForest, replantForest, forestPhysicsCount};
