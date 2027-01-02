import {Box3, Vector3} from "../../../../../libs/three/Three.Core.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";
import {getPhysicsWorldConfig} from "../../../application/physics/PhysicsConfig.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";
import {hitpointsOf} from "./ShapeDamage.js";
import {layRubble} from "./Rubble.js";
import {dustRing, waveCount} from "./DustRing.js";
import {showGroundDust} from "./ShapeDebris.js";

// A building that has lost too much comes down as a whole. Its shapes are not simulated for that: each falls straight to
// its place in the rubble (Rubble.js). Where they will lie is known, and kept in its BuildingState, from the start.

const COLLAPSES_AT = 0.2;       // of all its shapes, by their strength: so much is broken
const FEWEST = 12;              // shapes: smaller things just break
const STANDS = 8;               // m over the ground: with fixed shapes higher than that it has a core that stays up
const SIDEWAYS = 0.5;           // s, at least, for what has hardly any way down

const position = new Vector3();

/** What a building has of shapes that can fall, and how much of it is broken (0 to 1). */
function lossOf(shapes) {
    let all = 0, lost = 0;
    for (const {info} of shapes) {
        if (!info.broken && info.dynamicMass === 0) continue;
        const weight = hitpointsOf(info.obj3d.scale, 1);
        all += weight;
        if (info.broken) lost += weight;
    }
    return all === 0 ? 0 : lost / all;
}

function canCollapse(shapes) {
    if (shapes.length < FEWEST) return false;
    return !shapes.some(({info}) => !info.broken && info.dynamicMass === 0
        && info.box.max.y - terrainAt(info.box.getCenter(position)) > STANDS);
}

const isLost = (shapes) => lossOf(shapes) >= COLLAPSES_AT && canCollapse(shapes);

/** The top of the fixed shapes at a place, or the ground. */
function groundUnder(shapes) {
    const fixed = shapes.filter(({info}) => !info.broken && info.dynamicMass === 0).map(({info}) => info.box);
    return (at) => {
        let ground = terrainAt(at);
        for (const box of fixed) {
            if (at.x > box.min.x && at.x < box.max.x && at.z > box.min.z && at.z < box.max.z) ground = Math.max(ground, box.max.y);
        }
        return ground;
    };
}

/** Lets all shapes of a building fall. Those that are taken away meanwhile (the camera left) lie there when they come back. */
function collapse(shapes) {
    const gravity = -getPhysicsWorldConfig().gravity;
    const standing = shapes.filter(({info}) => !info.broken && info.dynamicMass > 0);
    if (!standing.length) return;
    const places = layRubble(standing.map(({info}) => info.obj3d), groundUnder(shapes));
    let falling = standing.map((shape, i) => {
        const fall = {...places[i], from: shape.info.obj3d.position.clone(), turnedFrom: shape.info.obj3d.quaternion.clone()};
        shape.call.startFall(fall);
        return {shape, fall};
    });
    const pile = new Box3();
    let top = -Infinity;
    for (const {fall} of falling) {
        pile.expandByPoint(fall.rest.position);
        top = Math.max(top, fall.from.y);
    }
    const height = top - pile.min.y;
    const waves = waveCount(height);
    let wave = 0;
    let landed = 0;
    let time = 0;

    function update() {
        time += getFrame().tpf;
        falling = falling.filter(({shape, fall}) => {
            if (shape.info.fall !== fall) return false; // taken away, maybe in use elsewhere
            const since = time - fall.delay;
            if (since <= 0) return true;
            const height = fall.from.y - fall.rest.position.y;
            const share = Math.min(1, Math.max(since / SIDEWAYS * (height < gravity * SIDEWAYS * SIDEWAYS / 2 ? 1 : 0),
                height > 0 ? gravity * since * since / 2 / height : 0));
            shape.call.showFall(share);
            if (share === 1) landed++;
            return share < 1;
        });
        if (wave < waves && landed > standing.length * wave / waves) {
            wave++;
            showGroundDust(dustRing(pile, height), terrainAt);
        }
        if (!falling.length) unregisterPrerenderCallback(update);
    }

    registerPrerenderCallback(update);
}

export {lossOf, isLost, collapse};
