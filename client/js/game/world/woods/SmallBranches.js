// Where the small branches of a tree are (world:Tree small_branches): around its stem from the lowest to the highest,
// each turned a golden angle from the one below, so that they cover all sides whatever their number. Every tree of a
// document has them in the same places, as its picture far away shows them. Only imports TrunkShape: tests use it.

import {JOINT} from "./TrunkShape.js";

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const UNEVEN = {turn: 0.5, tilt: 0.25, size: 0.25}; // rad, rad, part of it: at most, either way

/** -1 .. 1, always the same for the same numbers. */
function uneven(seed, i) {
    const value = Math.sin(seed * 78.233 + i * 12.9898) * 43758.5453;
    return (value - Math.floor(value)) * 2 - 1;
}

const between = ([from, to], part) => from + (to - from) * part;

/** The middle of a component's stem at a height above its origin: along its physics primitive, in tree sizes. */
function stemAt({from, to}, height) {
    const part = Math.max(0, (height - from[1]) / (to[1] - from[1]));
    return [between([from[0], to[0]], part), height, between([from[2], to[2]], part)];
}

/**
 * @param id of the tree's document
 * @param spec its small_branches; it may have none
 * @param stems the primitives ("trunks") of its two components in the batch document
 * @returns {{model, part, position: number[], quaternion: number[], size}[]} part: the component it grows on, 0 or 1;
 * the position from that one's origin and the size are in tree sizes
 */
function smallBranches(id, spec, stems) {
    if (!spec) return [];
    const seed = [...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 97;
    return Array.from({length: spec.count}, (_, i) => {
        const up = spec.count > 1 ? i / (spec.count - 1) : 1;
        const height = between(spec.heights, up);
        const part = height < JOINT ? 0 : 1;
        const turn = i * GOLDEN_ANGLE + uneven(seed, i) * UNEVEN.turn;
        const tilt = between(spec.tilts, up) * Math.PI / 180 + uneven(seed + 1, i) * UNEVEN.tilt;
        const [sy, cy, sx, cx] = [Math.sin(turn / 2), Math.cos(turn / 2), Math.sin(tilt / 2), Math.cos(tilt / 2)];
        return {
            model: spec.models[i % spec.models.length],
            part,
            position: stemAt(stems[part], height - part * JOINT),
            quaternion: [cy * sx, sy * cx, -sy * sx, cy * cx], // leans over (x), then turns around the stem (y)
            size: between(spec.sizes, up) * (1 + uneven(seed + 2, i) * UNEVEN.size)
        };
    });
}

/** Sets an object to where a small branch is, from the place of the component it grows on and the tree's size. */
function placeSmallBranch(object, branch, part, treeSize) {
    object.position.fromArray(branch.position).multiplyScalar(treeSize).applyQuaternion(part.quaternion).add(part.position);
    object.quaternion.fromArray(branch.quaternion).premultiply(part.quaternion);
    object.scale.setScalar(treeSize * branch.size);
}

export {smallBranches, placeSmallBranch};
