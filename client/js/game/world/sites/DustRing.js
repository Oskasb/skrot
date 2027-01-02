import {Vector3} from "../../../../../libs/three/Three.Core.js";

// The dust a collapsing building drives out along the ground: where its clouds start, around the pile, and how fast they
// go, in several waves as more and more of the building lands.

const APART = 13;               // m between two clouds of a wave ...
const CLOUDS = [6, 16];         // ... of which there are so many at least and at most
const WAVES = [2, 6];           // for a low building and for one of TALL m
const TALL = 120;
const SPEED = [5, 13];          // m/s, the same; they slow down on their way (spawner_debris_ground)
const WITHIN = 0.85;            // of the pile's half size: from under its edge
const ASKEW = 0.35;             // rad

const between = ([low, high], share) => low + (high - low) * Math.min(1, share);

const waveCount = (height) => Math.round(between(WAVES, height / TALL));

/**
 * @param {Box3} box  of the pile
 * @param {number} height  the building had, m
 * @returns {{position: Vector3, velocity: Vector3}[]}  one wave; position.y is that of the box's bottom
 */
function dustRing(box, height, random = Math.random) {
    const halfX = (box.max.x - box.min.x) / 2, halfZ = (box.max.z - box.min.z) / 2;
    const count = Math.round(Math.min(CLOUDS[1], Math.max(CLOUDS[0], Math.PI * (halfX + halfZ) / APART)));
    const first = random() * Math.PI * 2;
    return Array.from({length: count}, (none, i) => {
        const angle = first + (i + random() * 0.5) / count * Math.PI * 2;
        const x = Math.cos(angle) * halfX * WITHIN, z = Math.sin(angle) * halfZ * WITHIN;
        const away = Math.atan2(z, x) + (random() - 0.5) * 2 * ASKEW;
        const speed = between(SPEED, height / TALL) * (0.7 + random() * 0.6);
        return {
            position: new Vector3((box.min.x + box.max.x) / 2 + x, box.min.y, (box.min.z + box.max.z) / 2 + z),
            velocity: new Vector3(Math.cos(away) * speed, 0, Math.sin(away) * speed)
        };
    });
}

export {dustRing, waveCount};
