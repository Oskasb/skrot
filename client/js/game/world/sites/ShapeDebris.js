import {Object3D, Vector3} from "../../../../../libs/three/Three.Core.js";
import {activateWorldEffects, preloadWorldEffects} from "../../../3d/three/assets/WorldEffect.js";

// What is left of a shape that breaks: dust and chunks from all over it, for a few seconds, and no body.

const LARGE = ['particles_debris'];
const SMALL = ['particles_debris_small'];   // furniture and the like
const GROUND = ['particles_debris_ground']; // what a collapsing building drives out (DustRing)
const ABOVE_GROUND = 5;     // m: the middle of its clouds
const SMALL_SIZE = 2.5;     // m, its longest side
const SPACING = 7;          // m between the bursts of a large one ...
const MOST = 3;             // ... of which there are at most so many along a side
const SPREAD = 10;          // m/s; the spawners give their speeds (pVelSpread) in this

const burst = new Object3D();
const offset = new Vector3();

let isPreloaded = false;

/** Before anything can break: an effect that has not loaded yet shows nothing. */
function preloadDebris() {
    if (isPreloaded) return;
    isPreloaded = true;
    preloadWorldEffects(LARGE);
    preloadWorldEffects(SMALL);
    preloadWorldEffects(GROUND);
}

const along = (size) => Math.min(MOST, Math.max(1, Math.round(size / SPACING)));

function showDebris({position, quaternion, scale}) {
    const effect = Math.max(scale.x, scale.y, scale.z) < SMALL_SIZE ? SMALL : LARGE;
    const nx = along(scale.x), ny = along(scale.y), nz = along(scale.z);
    burst.up.set(SPREAD, SPREAD, SPREAD);
    for (let x = 0; x < nx; x++) {
        for (let y = 0; y < ny; y++) {
            for (let z = 0; z < nz; z++) {
                offset.set((x + 0.5) / nx - 0.5, (y + 0.5) / ny - 0.5, (z + 0.5) / nz - 0.5).multiply(scale).applyQuaternion(quaternion);
                burst.position.copy(position).add(offset);
                activateWorldEffects(burst, effect);
            }
        }
    }
}

/** clouds: a wave of DustRing. Each starts at the height of the ground where it is. */
function showGroundDust(clouds, groundAt) {
    for (const {position, velocity} of clouds) {
        burst.position.copy(position).setY(Math.max(0, groundAt(position)) + ABOVE_GROUND);
        burst.up.copy(velocity);
        activateWorldEffects(burst, GROUND);
    }
}

export {preloadDebris, showDebris, showGroundDust};
