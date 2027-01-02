import {Box3, Euler, Object3D, Quaternion, Vector3} from "../../../../../libs/three/Three.Core.js";

// Where the shapes of a building that collapses come to lie: flat and a little askew on a pile over its ground, the lowest
// ones at the bottom. What would make the pile too high breaks as it lands. No physics: BuildingCollapse moves them there.

const CELL = 3;             // m, of the grid the pile's height is kept in
const PILE = {low: 2.5, share: 0.035, high: 7}; // m: its greatest height, with this share of the building's
const SPREAD = [0.95, 1.2]; // times a shape's distance from the middle
const SCATTER = 2.5;        // m, to any side
const TILT = 0.16;          // rad, at most
const TURN = 0.5;           // the same, about the vertical
const PACKING = 0.75;       // of a shape's thickness: others sink in between
const CRUMBS = 1.2;         // m: smaller ones are not kept
const FALL_ORDER = 0.012;   // s later for each metre it is higher ...
const FALL_SCATTER = 0.3;   // ... and by chance

const euler = new Euler();
const tip = new Quaternion();
const thin = new Vector3();
const UP = new Vector3(0, 1, 0);
const box = new Box3();
const middle = new Vector3();

/** Tips a shape over, the shortest way, until its thinnest side is up, and turns it a little. */
function layFlat({scale, quaternion}, out, random) {
    const x = Math.abs(scale.x), y = Math.abs(scale.y), z = Math.abs(scale.z);
    thin.set(0, 0, 0);
    if (y <= x && y <= z) thin.y = 1;
    else if (x <= z) thin.x = 1;
    else thin.z = 1;
    thin.applyQuaternion(quaternion);
    if (Math.abs(thin.y) < 0.1) thin.multiplyScalar(random() < 0.5 ? -1 : 1); // it stands: to either side
    else if (thin.y < 0) thin.negate();
    const turn = (most) => (random() - 0.5) * 2 * most;
    out.setFromEuler(euler.set(turn(TILT), turn(TURN), turn(TILT), 'YXZ'));
    out.multiply(tip.setFromUnitVectors(thin, UP)).multiply(quaternion);
}

function boxOf(rest) {
    rest.updateMatrix();
    box.min.set(-0.5, -0.5, -0.5);
    box.max.set(0.5, 0.5, 0.5);
    return box.applyMatrix4(rest.matrix);
}

/**
 * @param {{position, quaternion, scale}[]} shapes  those that fall, as they are now
 * @param {function(Vector3): number} groundAt  what the pile lies on
 * @returns {{rest: Object3D, breaks: boolean, delay: number}[]}  for each shape; delay: seconds until it starts to fall
 */
function layRubble(shapes, groundAt, random = Math.random) {
    const pile = new Map(); // cell -> m over the ground
    const cells = (visit) => {
        for (let i = Math.floor(box.min.x / CELL); i <= Math.floor(box.max.x / CELL); i++) {
            for (let j = Math.floor(box.min.z / CELL); j <= Math.floor(box.max.z / CELL); j++) visit(i + '_' + j);
        }
    };
    let low = Infinity, high = -Infinity;
    middle.set(0, 0, 0);
    for (const {position} of shapes) {
        middle.add(position);
        low = Math.min(low, position.y);
        high = Math.max(high, position.y);
    }
    middle.divideScalar(shapes.length);
    const most = Math.min(PILE.high, PILE.low + (high - low) * PILE.share);

    const places = new Array(shapes.length);
    const order = shapes.map((shape, i) => i).sort((a, b) => shapes[a].position.y - shapes[b].position.y);
    for (const i of order) {
        const {position, scale} = shapes[i];
        const rest = new Object3D();
        const spread = SPREAD[0] + (SPREAD[1] - SPREAD[0]) * random();
        rest.scale.copy(scale);
        rest.position.set(
            middle.x + (position.x - middle.x) * spread + (random() - 0.5) * 2 * SCATTER, 0,
            middle.z + (position.z - middle.z) * spread + (random() - 0.5) * 2 * SCATTER);
        layFlat(shapes[i], rest.quaternion, random);
        boxOf(rest);
        let sum = 0, count = 0, top = 0;
        cells((key) => {
            const height = pile.get(key) || 0;
            sum += height;
            count++;
            top = Math.max(top, height);
        });
        const under = (sum / count + top) / 2;
        const thickness = Math.min(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
        const breaks = under + thickness > most || Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)) < CRUMBS;
        if (!breaks) cells((key) => pile.set(key, Math.max(pile.get(key) || 0, under + thickness * PACKING)));
        rest.position.y = groundAt(rest.position) + under + thickness / 2;
        places[i] = {rest, breaks, delay: (position.y - low) * FALL_ORDER + random() * FALL_SCATTER};
    }
    return places;
}

export {layRubble};
