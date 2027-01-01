// Edits of the loaded terrain (the terrain tool), and its data for saving.
//
// The height array holds dataset 0's stored heights (world - HEIGHT_MIN), texel (x, z) at local (x, z) * spacing, index
// z * side + x. terrainAt and physics read it; the terrain draws from the height pages. An edit changes that array and
// commits a region: the pages that read it are cut again from the grid.

import {datasetList} from "./TerrainInstances.js";
import {updateGroundPages, updateHeightPages} from "./TerrainPages.js";
import {GROUND_RATIO, groundOrigin} from "./TerrainChunks.js";
import {HEIGHT_MIN, HEIGHT_RANGE, getGroundDataArray, getTerrainParams, terrainData} from "./TerrainData.js";
import {getTerrainMeshes} from "./ComputeTerrain.js";

const editedHeights = () => terrainData.heights[0];
const editedGround = getGroundDataArray;
const groundSide = () => terrainData.datasets[0].width * GROUND_RATIO; // texels a side of dataset 0's ground map

/**
 * Commit changes of the height array in the texel rectangle [x0..x1] x [z0..z1] to the height pages (only the pages that read
 * those texels are cut again and uploaded). Returns false if the terrain has not loaded.
 */
function commitTerrainHeights(x0, z0, x1, z1) {
    if (!terrainData.ready) {
        return false;
    }
    const side = getTerrainParams().tx_width;
    x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(side - 1, Math.ceil(x1)); z1 = Math.min(side - 1, Math.ceil(z1));
    if (x1 >= x0 && z1 >= z0) {
        updateHeightPages(0, x0, z0, x1, z1);
        terrainData.bounds[0].bounds.update(x0, z0, x1, z1);
    }
    return true;
}

/**
 * World heights (m) as a new Float32Array, for saving the height grid (world:TerrainHeights). A texel whose stored
 * height still matches the loaded value is written as loaded: converting world -> stored -> world in Float32 can
 * move a value by one ulp, which would otherwise touch every texel on each save.
 */
function exportTerrainHeights() {
    if (!terrainData.ready) {
        return null;
    }
    const stored = editedHeights();
    const out = new Float32Array(stored.length);
    for (let i = 0; i < stored.length; i++) {
        const loaded = terrainData.loadedWorldHeights ? terrainData.loadedWorldHeights[i] : undefined;
        if (loaded !== undefined && stored[i] === Math.fround(loaded - HEIGHT_MIN)) {
            out[i] = loaded;
        } else {
            out[i] = stored[i] + HEIGHT_MIN;
        }
    }
    return out;
}

/**
 * Commit ground map changes (getGroundDataArray, RGBA bytes) in the texel rectangle [x0..x1] x [z0..z1] to the ground pages
 * that read those texels.
 */
function commitGroundData(x0, z0, x1, z1) {
    if (!editedGround()) {
        return false;
    }
    const side = groundSide();
    x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(side - 1, Math.ceil(x1)); z1 = Math.min(side - 1, Math.ceil(z1));
    if (x1 >= x0 && z1 >= z0) {
        updateGroundPages(0, x0, z0, x1, z1);
    }
    return true;
}

/** What a terrain editor needs, or null before the terrain has loaded. */
function getTerrainEditAccess() {
    if (!terrainData.ready) {
        return null;
    }
    return {
        heights: editedHeights(),
        side: getTerrainParams().tx_width,
        unitScale: getTerrainParams().unitScale,
        heightOffset: HEIGHT_MIN,       // world height = stored height + heightOffset
        maxStoredHeight: HEIGHT_RANGE,
        commit: commitTerrainHeights,
        heightsDoc: datasetList()[0].heights,        // world:TerrainHeights descriptor of the height grid
        ground: !editedGround() ? null : {
            data: editedGround(),          // RGBA bytes: R biome, G vegetation, B paved, A unused (255)
            side: groundSide(),
            texelSize: getTerrainParams().unitScale / GROUND_RATIO, // m per ground texel
            origin: groundOrigin(getTerrainParams().unitScale), // world x (and z) where ground texel 0 starts
            commit: commitGroundData,
            file: datasetList()[0].ground
        },
        exportHeights: exportTerrainHeights,
        meshes: getTerrainMeshes()
    };
}

export {getTerrainEditAccess}
