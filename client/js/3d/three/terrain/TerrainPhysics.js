import {CHUNK_SIZE} from "./TerrainChunks.js";
import {addPhysicsProbeListener} from "../../../application/physics/PhysicsLodGrid.js";
import {addDetailListener, isChunkDetailed, requestChunkDetail} from "./TerrainStreaming.js";

// Terrain collision in chunks: a static heightfield body per level 0 chunk of a terrain instance (CHUNK_SIZE cells,
// 1280 m on the 10 m main island), made around the physics probes (the active pieces, bullets, characters and the
// camera: PhysicsLodGrid activatePhysicsProbe) and removed once no probe has come near it for IDLE_SECONDS. Instances of
// a dataset share each chunk's heightfield shape; it is freed with its last body.
//
// Heights come from each dataset's full grid of stored heights (world - heightMin), as the single heightfield of an
// instance did before, so collisions match terrainAt. A chunk without its detail yet gets a body from the coarse
// heights, and asks for the detail; the body is made again when it arrives.

const PROBE_REACH = 250;     // m around a probe whose chunks get bodies
const IDLE_SECONDS = 15;     // a body no probe came near for this long is removed
const SWEEP_SECONDS = 1;     // how often idle bodies are looked for

let datasets = [];           // per dataset: { width, height, spacing }
let grids = [];              // per dataset: stored heights, row-major
let instances = [];          // [{ x, z, dataset }]
let heightMin = 0;
let heightMax = 0;
const bodies = new Map();    // instance_cx_cz -> { body, shapeKey, last }
const shapeUsers = new Map(); // shape key -> bodies using it
let lastSweep = 0;
let listening = false;

function available() {
    return typeof AmmoAPI !== 'undefined' && AmmoAPI && typeof AmmoAPI.removePhysicalTerrain === 'function';
}

/**
 * The terrain the chunks are made from: datasets [{ width, height, spacing }], their stored height grids, the instances
 * [{ x, z, dataset }] and the height range the heightfields span. Removes the bodies of a previous terrain.
 */
function setTerrainPhysics(datasetList, gridList, instanceList, minHeight, maxHeight) {
    clearTerrainPhysics();
    datasets = datasetList;
    grids = gridList;
    instances = instanceList;
    heightMin = minHeight;
    heightMax = maxHeight;
    if (!listening) {
        addPhysicsProbeListener(terrainPhysicsProbe);
        addDetailListener(rebuildBodies);
        listening = true;
    }
}

function removeBody(key, entry) {
    const users = (shapeUsers.get(entry.shapeKey) || 1) - 1;
    if (users > 0) shapeUsers.set(entry.shapeKey, users);
    else shapeUsers.delete(entry.shapeKey);
    if (available()) AmmoAPI.removePhysicalTerrain(entry.body, entry.shapeKey, users <= 0);
    bodies.delete(key);
}

function clearTerrainPhysics() {
    for (const [key, entry] of [...bodies]) removeBody(key, entry);
}

/** The (CHUNK_SIZE + 1)^2 stored heights of a level 0 chunk (samples past the grid edge repeat it). */
function chunkHeights(d, cx, cz) {
    const ds = datasets[d], grid = grids[d];
    const n = CHUNK_SIZE + 1;
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
        const z = Math.min(ds.height - 1, cz * CHUNK_SIZE + j);
        for (let i = 0; i < n; i++) {
            out[j * n + i] = grid[z * ds.width + Math.min(ds.width - 1, cx * CHUNK_SIZE + i)];
        }
    }
    return out;
}

/** The detail of a chunk came in: its bodies are made again from it. */
function rebuildBodies(d, cx, cz) {
    const shapeKey = `terrain_${d}_${cx}_${cz}`;
    const stale = [...bodies].filter(([, entry]) => entry.shapeKey === shapeKey);
    for (const [key, entry] of stale) removeBody(key, entry);
    for (const [key, entry] of stale) ensureBody(Number(key.split('_')[0]), cx, cz, entry.last);
}

function ensureBody(i, cx, cz, now) {
    const key = `${i}_${cx}_${cz}`;
    const had = bodies.get(key);
    if (had) {
        had.last = now;
        return;
    }
    const inst = instances[i];
    const ds = datasets[inst.dataset];
    const side = CHUNK_SIZE * ds.spacing;
    if (!isChunkDetailed(inst.dataset, cx, cz)) requestChunkDetail(inst.dataset, cx, cz);
    const shapeKey = `terrain_${inst.dataset}_${cx}_${cz}`;
    const body = AmmoAPI.buildPhysicalTerrain(chunkHeights(inst.dataset, cx, cz), side,
        inst.x + cx * side + side / 2, inst.z + cz * side + side / 2, heightMin, heightMax, 1, shapeKey);
    if (!body) return;
    shapeUsers.set(shapeKey, (shapeUsers.get(shapeKey) || 0) + 1);
    bodies.set(key, { body, shapeKey, last: now });
}

/** Make the chunk bodies within PROBE_REACH of a position (a physics probe); remove idle ones now and then. */
function terrainPhysicsProbe(pos) {
    if (!datasets.length || !available()) return;
    const now = performance.now() / 1000;
    for (let i = 0; i < instances.length; i++) {
        const inst = instances[i];
        const ds = datasets[inst.dataset];
        const grid = grids[inst.dataset];
        if (!ds || !grid) continue;
        const side = CHUNK_SIZE * ds.spacing;
        const chunksX = Math.max(1, Math.ceil((ds.width - 1) / CHUNK_SIZE));
        const chunksZ = Math.max(1, Math.ceil((ds.height - 1) / CHUNK_SIZE));
        const lx = pos.x - inst.x, lz = pos.z - inst.z;
        const cx0 = Math.max(0, Math.floor((lx - PROBE_REACH) / side)), cx1 = Math.min(chunksX - 1, Math.floor((lx + PROBE_REACH) / side));
        const cz0 = Math.max(0, Math.floor((lz - PROBE_REACH) / side)), cz1 = Math.min(chunksZ - 1, Math.floor((lz + PROBE_REACH) / side));
        for (let cz = cz0; cz <= cz1; cz++) {
            for (let cx = cx0; cx <= cx1; cx++) ensureBody(i, cx, cz, now);
        }
    }
    if (now - lastSweep >= SWEEP_SECONDS) {
        lastSweep = now;
        for (const [key, entry] of [...bodies]) {
            if (now - entry.last > IDLE_SECONDS) removeBody(key, entry);
        }
    }
}

/** Terrain chunk bodies in the physics world, for diagnostics. */
function terrainPhysicsCount() {
    return bodies.size;
}

export { setTerrainPhysics, clearTerrainPhysics, terrainPhysicsProbe, terrainPhysicsCount };
