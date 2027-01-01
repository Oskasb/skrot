// The parts of one tree: its two components (the trunk from the ground, and what goes on from JOINT up) and its small
// branches. Each knows where it is drawn and whether it has broken off. Shared by the forest and the props tool.

import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {Quaternion} from "../../../../../libs/three/math/Quaternion.js";
import {JOINT} from "./TrunkShape.js";
import {placeSmallBranch} from "./SmallBranches.js";

function createPart(tree, geometry, size) {
    return {
        tree: tree,
        geometry: geometry,         // its model in the tree's batch
        size: size,                 // m: the scale it is drawn at
        position: new Vector3(),    // of its drawn origin ...
        quaternion: new Quaternion(), // ... a small branch's own only once it broke off: until then it is on its component
        broken: false,
        damage: 0,
        body: null,                 // TreeBodies
        branch: null,               // a small branch: where it grows (SmallBranches) ...
        on: null                    // ... and the component that is
    };
}

/** Gives a tree of a size its two components, where they grow. tree: { position, quaternion, size } */
function addComponents(tree, trunk, branch) {
    tree.parts = [createPart(tree, trunk, tree.size), createPart(tree, branch, tree.size)];
    standTree(tree);
}

/** Gives it its small branches (smallBranches): needed once they can break off. */
function addSmallBranches(tree, branches) {
    tree.small = branches.map((branch) => {
        const part = createPart(tree, branch.model, tree.size * branch.size);
        part.branch = branch;
        part.on = tree.parts[branch.part];
        return part;
    });
}

/** Puts everything back where it grew. */
function standTree(tree) {
    tree.parts.forEach((part, i) => {
        part.position.copy(tree.position);
        part.position.y += i * tree.size * JOINT;
        part.quaternion.copy(tree.quaternion);
    });
    for (const part of allParts(tree)) {
        part.broken = false;
        part.damage = 0;
    }
}

function allParts(tree) {
    return tree.small ? [...tree.parts, ...tree.small] : tree.parts;
}

/** Whether something of it broke off. */
function isBroken(tree) {
    return tree.parts.some((part) => part.broken) || (!!tree.small && tree.small.some((part) => part.broken));
}

/** Sets an object to where a small branch is drawn. */
function placeBranchPart(object, part) {
    if (!part.broken) return placeSmallBranch(object, part.branch, part.on, part.tree.size);
    object.position.copy(part.position);
    object.quaternion.copy(part.quaternion);
    object.scale.setScalar(part.size);
}

export {addComponents, addSmallBranches, standTree, allParts, isBroken, placeBranchPart};
