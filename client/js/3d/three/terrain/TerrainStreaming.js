import {HeightGrid} from "./HeightGrid.js";
import {CHUNK_SIZE, chunkFileName} from "./TerrainChunks.js";
import {fetchBytes} from "./TerrainPages.js";
import {currentScope, streamScope, waitInScope} from "../../../application/load/LoadTracker.js";

// Which height detail loads when (HeightGrid, one per dataset with chunk files). First what is asked for by name:
// where the scenario's pieces will stand (whenDetailed), under a physics probe, a drawn page. Then the rest, nearest
// the camera first and few at a time (streamHeights, each frame), so that it does not get in the way of other loading.
//
// A height read before the detail is in is a coarse one, metres off in places. What reads a height once and keeps it
// asks isDetailed or whenDetailed first; what listens (addDetailListener) is told where detail arrived.

const BACKGROUND_FETCHES = 4;

let grids = [];      // per dataset: HeightGrid, or null when its whole grid was loaded
let params = [];     // per dataset: { spacing, width, height }
let instances = [];  // [{ x, z, dataset }]
const listeners = [];       // { after, before }

function heightStream() {
    return streamScope('heights', 'Terrain heights');
}

/** Datasets [{ width, height, spacing }] and instances of the terrain being loaded. */
function layoutHeights(datasetParams, instanceList) {
    params = datasetParams;
    instances = instanceList;
    grids = datasetParams.map(() => null);
}

/** The grid of dataset d, streamed from its chunk folder. */
function createHeightGrid(d, folder, offset) {
    grids[d] = new HeightGrid({ width: params[d].width, height: params[d].height, offset },
        (level, cx, cz, scope) => fetchBytes(folder + chunkFileName(level, cx, cz), 'hchunk', scope || heightStream()),
        (cx, cz) => listeners.forEach(({ after }) => after(d, cx, cz)),
        (cx, cz) => listeners.forEach(({ before }) => before && before(d, cx, cz)));
    grids[d].folder = folder;
    return grids[d];
}

/** after(dataset, cx, cz) when the detail of a level 0 chunk came in; before(...) right before the heights change. */
function addDetailListener(after, before = null) {
    if (!listeners.some((listener) => listener.after === after)) listeners.push({ after, before });
}

/** m between the samples of dataset d. */
function datasetSpacing(d) {
    return params[d].spacing;
}

/** The chunks without detail within radius of world (x, z): [{ d, cx, cz }]. */
function coarseChunks(x, z, radius) {
    const list = [];
    for (const inst of instances) {
        const grid = grids[inst.dataset];
        if (!grid || !grid.missing) continue;
        for (const [cx, cz] of grid.chunksNear(params[inst.dataset].spacing, x - inst.x, z - inst.z, radius)) {
            if (!grid.isDetailed(cx, cz)) list.push({ d: inst.dataset, cx, cz });
        }
    }
    return list;
}

/** True when the ground within radius (m) of world (x, z) has its full detail, or never gets any. */
function isDetailed(x, z, radius = 0) {
    return coarseChunks(x, z, radius).length === 0;
}

/** callback() once the ground within radius (m) of every position has its full detail: at once if it has. */
function whenDetailed(positions, radius, callback) {
    const chunks = positions.flatMap((pos) => coarseChunks(pos.x, pos.z, radius));
    if (!chunks.length) {
        callback();
        return;
    }
    const scope = currentScope();
    Promise.all(chunks.map((c) => grids[c.d].request(c.cx, c.cz, scope))).then(waitInScope('ground detail', () => callback()));
}

function isChunkDetailed(d, cx, cz) {
    return !grids[d] || grids[d].isDetailed(cx, cz);
}

function requestChunkDetail(d, cx, cz) {
    if (grids[d]) grids[d].request(cx, cz, null);
}

/** Loads the rest around a camera position. Call each frame. */
function streamHeights(camera) {
    const missing = grids.reduce((n, grid) => n + (grid ? grid.missing - grid.requests.size : 0), 0);
    const active = grids.reduce((n, grid) => n + (grid ? grid.requests.size : 0), 0);
    if (missing) {
        for (let n = active; n < BACKGROUND_FETCHES; n++) {
            const next = nearestMissing(camera);
            if (!next) break;
            grids[next.d].request(next.cx, next.cz, null);
        }
    }
    const waiting = grids.reduce((n, grid) => n + (grid ? grid.missing - grid.requests.size : 0), 0);
    const stream = heightStream();
    if (stream.queued !== waiting) {
        stream.queue(waiting);
        stream.check();
    }
}

function nearestMissing(camera) {
    let best = null, bestDistance = Infinity;
    for (const inst of instances) {
        const grid = grids[inst.dataset];
        if (!grid || !grid.missing) continue;
        const side = CHUNK_SIZE * params[inst.dataset].spacing;
        const lx = camera.x - inst.x, lz = camera.z - inst.z;
        for (let cz = 0; cz < grid.chunksZ; cz++) {
            for (let cx = 0; cx < grid.chunksX; cx++) {
                if (grid.isDetailed(cx, cz) || grid.isRequested(cx, cz)) continue;
                const distance = Math.hypot((cx + 0.5) * side - lx, (cz + 0.5) * side - lz);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = { d: inst.dataset, cx, cz };
                }
            }
        }
    }
    return best;
}

export {
    layoutHeights, createHeightGrid, addDetailListener, datasetSpacing, isDetailed, whenDetailed, isChunkDetailed, requestChunkDetail,
    streamHeights
};
