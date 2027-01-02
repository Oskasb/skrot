// The terrain as the CPU has it: per dataset its heights and ground map, and what stands on them asks here (terrainAt,
// groundAt). TerrainLoader.js fills it; the terrain tool edits dataset 0 (TerrainEditing.js). It draws nothing.

import {Box3, Vector3} from "../../../../../libs/three/Three.Core.js";
import {getTerrainInstances, toTerrainLocal} from "./TerrainInstances.js";
import {pageGroundAt, pageGroundCoarseness} from "./TerrainPages.js";
import {GROUND_RATIO, groundOrigin, mostPaved} from "./TerrainChunks.js";
import {groundRange} from "./TerrainBounds.js";
import * as TerrainFunctions from "./TerrainFunctions.js";

// Heights are stored as world - HEIGHT_MIN. HEIGHT_RANGE is what the old RGB height texture held, and HEIGHT_STEP a whole
// B channel of it (255 * 10 m): the ambient occlusion and the shoreline (TerrainNodes.js) were tuned on its steps.
const HEIGHT_MIN = -200;
const HEIGHT_STEP = 255 * 10;
const HEIGHT_RANGE = 255 * 0.1 + 255 * 1 + 255 * 10;
const HEIGHT_MAX = HEIGHT_RANGE + HEIGHT_MIN;

const terrainData = {
    ready: false,             // the terrain is being drawn: terrainAt answers from here on
    datasets: [],             // { id, width, height, spacing, extent } from the world:TerrainHeights descriptors
    heights: [],              // per dataset: its grid of stored heights
    heightGrids: [],          // per dataset: its HeightGrid when streamed from chunk files
    loadedWorldHeights: null, // dataset 0's world heights as loaded, when the whole grid was: for saving (TerrainEditing)
    grounds: [],              // per dataset: its ground map RGBA bytes, null when streamed
    bounds: []                // per dataset: { bounds: TerrainBounds, spacing }
};

// Dataset 0 in short (the terrain tool's dataset, the fog scale).
const terrainParams = {
    tx_width: null,
    unitScale: 1,
    minHeight: 0,
    maxHeight: 1
};

const terrainScale = new Vector3(1, 1, 1);
const worldBox = new Box3();
const instanceLocalPos = new Vector3();

/** After loading, before the first frame that draws it. */
function describeTerrain() {
    const first = terrainData.datasets[0];
    worldBox.min.set(0, HEIGHT_MIN, 0);
    worldBox.max.set((first.width - 1) * first.spacing, HEIGHT_MAX, (first.height - 1) * first.spacing);
    terrainParams.unitScale = first.spacing;
    terrainParams.tx_width = first.width;
    terrainParams.minHeight = HEIGHT_MIN;
    terrainParams.maxHeight = HEIGHT_MAX;
}

/** The highest and lowest ground in a world rectangle, for culling (TerrainPatches). */
function groundRangeIn(x0, z0, x1, z1, out) {
    return groundRange(getTerrainInstances(), terrainData.bounds, x0, z0, x1, z1, out);
}

/** The CPU height array: of one dataset when given its index, else of all of them (one dataset: the same). */
function getHeightmapData(dataset) {
    if (dataset !== undefined && terrainData.heights[dataset]) {
        return terrainData.heights[dataset];
    }
    return terrainData.ready ? terrainData.heights[0] : null;
}

function getGroundDataArray() {
    return terrainData.grounds[0] || null;
}

function getTerrainParams() {
    return terrainParams;
}

function terrainAt(pos, normalStore) {
    if (!terrainData.ready)  {
        return pos.y;
    }
    const dataset = toTerrainLocal(pos, instanceLocalPos);
    const d = terrainData.heights[dataset] ? dataset : 0;
    const p = terrainData.datasets[d];
    return TerrainFunctions.getHeightAt(instanceLocalPos, terrainData.heights[d], p.spacing, p.width, p.width - 1, normalStore, terrainScale, worldBox.min);
}

/** Height of what is below a position: the ground, or the sea where there is none or no land is loaded. */
function surfaceAt(pos) {
    return terrainData.ready ? Math.max(0, terrainAt(pos)) : 0;
}

/** How coarse the ground is that groundAt reads at a position now: 0 is its best, which comes with the camera. */
function groundCoarsenessAt(pos) {
    const dataset = toTerrainLocal(pos, instanceLocalPos);
    const d = terrainData.datasets[dataset] ? dataset : 0;
    return terrainData.grounds[d] ? 0 : pageGroundCoarseness(d, instanceLocalPos.x, instanceLocalPos.z);
}

function groundAt(pos, dataStore) {
    if (!terrainData.datasets.length || !terrainData.grounds.length)  {
        dataStore.x = 0;
        dataStore.y = 0;
        dataStore.z = 0;
        dataStore.w = 0;
        return dataStore;
    }
    const dataset = toTerrainLocal(pos, instanceLocalPos);
    const d = terrainData.datasets[dataset] ? dataset : 0;
    if (!terrainData.grounds[d]) {
        // A streamed ground map: the loaded ground page there (the finest loaded level; callers are near the camera).
        pageGroundAt(d, instanceLocalPos.x, instanceLocalPos.z, dataStore);
        return dataStore;
    }
    // The whole map, at half resolution as pageGroundAt reads it, so the tools grow the plants and trees of the game.
    const p = terrainData.datasets[d], view = terrainData.grounds[d];
    const width = p.width * GROUND_RATIO, height = p.height * GROUND_RATIO; // groundsLoaded scales every map to this
    const halfTexel = p.spacing / GROUND_RATIO * 2, origin = groundOrigin(p.spacing);
    const texel = (local, side) => Math.min(side / 2 - 1, Math.max(0, Math.floor((local - origin) / halfTexel))) * 2;
    const at = mostPaved(view, width, height, texel(instanceLocalPos.x, width), texel(instanceLocalPos.z, height));
    dataStore.x = view[at] / 255;
    dataStore.y = view[at + 1] / 255;
    dataStore.z = view[at + 2] / 255;
    dataStore.w = view[at + 3] / 255;
    return dataStore;
}

export {
    HEIGHT_MIN,
    HEIGHT_MAX,
    HEIGHT_RANGE,
    HEIGHT_STEP,
    terrainData,
    worldBox,
    describeTerrain,
    groundRangeIn,
    getHeightmapData,
    getGroundDataArray,
    getTerrainParams,
    terrainAt,
    surfaceAt,
    groundAt,
    groundCoarsenessAt
}
