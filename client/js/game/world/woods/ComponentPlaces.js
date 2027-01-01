// Where the two components of a tree are (world:Tree placement): the trunk at its foot and what goes on from JOINT up,
// unless the document moves, turns or scales them. In tree sizes, from the tree's foot; rot in rad (XYZ). Edited in the
// props tool. Imports nothing of the game: tests use it.

import {Euler} from "../../../../../libs/three/math/Euler.js";
import {Quaternion} from "../../../../../libs/three/math/Quaternion.js";
import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {JOINT} from "./TrunkShape.js";

const COMPONENTS = ['trunk', 'branch'];
const UNMOVED = {
    trunk: {pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1]},
    branch: {pos: [0, JOINT, 0], rot: [0, 0, 0], scale: [1, 1, 1]}
};

const withQuaternion = (place) => ({...place, quaternion: new Quaternion().setFromEuler(new Euler(...place.rot))});
const usual = COMPONENTS.map((name) => withQuaternion(UNMOVED[name]));

/** @returns {{pos: number[], rot: number[], scale: number[], quaternion}[]} of the trunk and of the upper component */
function componentPlaces(placement) {
    return placement ? COMPONENTS.map((name) => withQuaternion(placement[name] || UNMOVED[name])) : usual;
}

/** Sets an object to where a component is on an unturned tree of this size that stands at the origin. */
function placeComponent(object, place, treeSize) {
    object.position.fromArray(place.pos).multiplyScalar(treeSize);
    object.quaternion.copy(place.quaternion);
    object.scale.fromArray(place.scale).multiplyScalar(treeSize);
}

/** How far up the trunk's own model the upper component starts: there the trunk's primitive ends. */
function jointOnTrunk([trunk, upper]) {
    const joint = new Vector3().fromArray(upper.pos).sub(new Vector3().fromArray(trunk.pos));
    return joint.applyQuaternion(trunk.quaternion.clone().invert()).y / trunk.scale[1];
}

export {COMPONENTS, UNMOVED, componentPlaces, placeComponent, jointOnTrunk};
