// The parts of one tree: its two components (the trunk, and what goes on further up) and its small
// branches. Each knows where it is drawn and whether it has broken off. Shared by the forest and the props tool.

import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {Quaternion} from "../../../../../libs/three/math/Quaternion.js";
import {componentPlaces, placeComponent} from "./ComponentPlaces.js";
import {placeSmallBranch} from "./SmallBranches.js";

function createPart(tree, geometry) {
    return {
        tree: tree,
        geometry: geometry,         // its model in the tree's batch
        scale: new Vector3(1, 1, 1), // m: that it is drawn at
        position: new Vector3(),    // of its drawn origin ...
        quaternion: new Quaternion(), // ... a small branch's own only once it broke off: until then it is on its component
        broken: false,
        damage: 0,
        body: null,                 // TreeBodies
        branch: null,               // a small branch: where it grows (SmallBranches) ...
        on: null                    // ... and the component that is
    };
}

/** Gives a tree of a size its two components, where they grow (componentPlaces). tree: { position, quaternion, size } */
function addComponents(tree, trunk, branch, places = componentPlaces()) {
    tree.places = places;
    tree.parts = [createPart(tree, trunk), createPart(tree, branch)];
    standTree(tree);
}

/** Gives it its small branches (smallBranches): needed once they can break off. */
function addSmallBranches(tree, branches) {
    tree.small = branches.map((branch) => {
        const part = createPart(tree, branch.model);
        part.scale.setScalar(tree.size * branch.size);
        part.branch = branch;
        part.on = tree.parts[branch.part];
        return part;
    });
}

/** Puts everything back where it grew. */
function standTree(tree) {
    tree.parts.forEach((part, i) => {
        placeComponent(part, tree.places[i], tree.size);
        part.position.applyQuaternion(tree.quaternion).add(tree.position);
        part.quaternion.premultiply(tree.quaternion);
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
    object.scale.copy(part.scale);
}

export {addComponents, addSmallBranches, standTree, allParts, isBroken, placeBranchPart};
