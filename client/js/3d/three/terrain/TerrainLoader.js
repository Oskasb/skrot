// Loads the terrain datasets of the world into TerrainData.js, the page pool (TerrainPages.js) and the physics
// (TerrainPhysics.js).

import {getConfigs} from "../../../application/utils/DataUtils.js";
import {jsonAsset, loadAsset, loadImageAsset} from "../../../application/utils/AssetUtils.js";
import {assetFileUrl} from "../../../application/utils/LoaderUtils.js";
import {currentScope, waitInScope} from "../../../application/load/LoadTracker.js";
import {datasetList, getTerrainInstances, isTerrainGridSource, setDatasetExtents} from "./TerrainInstances.js";
import {layoutPages, loadPinnedPages, setPageSource} from "./TerrainPages.js";
import {CHUNK_SIZE, GROUND_RATIO, chunkFolder, groundChunkFolder} from "./TerrainChunks.js";
import {addDetailListener, createHeightGrid, isChunkDetailed, layoutHeights, whenDetailed} from "./TerrainStreaming.js";
import {TerrainBounds} from "./TerrainBounds.js";
import {setTerrainPhysics} from "./TerrainPhysics.js";
import {HEIGHT_MAX, HEIGHT_MIN, terrainData} from "./TerrainData.js";

const COARSE_MARGIN = 60;  // m the ground may be off where its detail has not loaded (TerrainBounds)
const FOCUS_RADIUS = 300;  // m around them: past the reach of a physics probe (TerrainPhysics)
let focusPositions = [];    // where height detail is needed first (setTerrainFocus)

/** World positions ({x, z}) whose height detail loads first, e.g. where the scenario's pieces stand. Before loading. */
function setTerrainFocus(positions) {
    focusPositions = positions;
}

let onLoaded = null;

// Heights: each dataset's world:TerrainHeights descriptor, then its heights into the page pool (TerrainPages):
// from its chunk files where the descriptor has them, else (and in the terrain tool, which edits the grid) from
// the whole .r32 grid, cut into pages here. The CPU keeps each dataset's full grid of stored heights
// (world - HEIGHT_MIN) for terrainAt and the physics heightfields. Then the ground maps.

/** Loads the datasets (setTerrainDatasets), then calls onReady(): all of the terrain can be drawn then, coarsely where far. */
function loadTerrainData(onReady) {
    onLoaded = onReady;
    const list = datasetList();
    const descs = [];
    let pending = list.length;
    list.forEach(function(entry, d) {
        let descDone = false;
        jsonAsset(entry.heights, function(desc) {
            if (descDone) return; // jsonAsset calls again when the doc changes on disk
            descDone = true;
            descs[d] = desc;
            if (--pending === 0) descriptorsLoaded(list, descs);
        });
    });
}

function descriptorsLoaded(list, descs) {
    terrainData.datasets = descs.map(function(desc) {
        const spacing = desc.spacing || 10;
        return { id: desc.id, width: desc.width, height: desc.height, spacing, extent: desc.width * spacing };
    });
    layoutPages(terrainData.datasets);
    setDatasetExtents(terrainData.datasets.map((p) => p.extent));
    layoutHeights(terrainData.datasets, getTerrainInstances());
    terrainData.heightGrids = [];
    terrainData.heights = [];
    terrainData.loadedWorldHeights = null;
    let pending = descs.length;
    function datasetDone() {
        if (--pending === 0) loadGrounds(list);
    }
    descs.forEach(function(desc, d) {
        const p = terrainData.datasets[d];
        // The game starts from a coarse level of the chunk files and streams the detail in (TerrainStreaming); the
        // terrain tool reads the .r32 it edits.
        const url = desc.chunks && !isTerrainGridSource() ? heightFileUrl(desc.heights) : null;
        if (url) {
            const scope = currentScope();
            terrainData.heightGrids[d] = createHeightGrid(d, chunkFolder(url), HEIGHT_MIN);
            terrainData.heights[d] = terrainData.heightGrids[d].data; // the same array throughout: the detail is written into it
            terrainData.heightGrids[d].loadCoarse(scope).then(waitInScope('coarse heights', datasetDone));
            return;
        }
        loadAsset(desc.heights, 'r32', function(buffer) {
            const world = new Float32Array(buffer);
            const texels = p.width * p.height;
            const fits = world.length === texels;
            if (!fits) {
                console.error("Terrain heights:", desc.id, "has", world.length, "values, not", p.width, "x", p.height, "- loaded as sea");
            }
            const stored = new Float32Array(texels);
            for (let i = 0; i < texels; i++) {
                stored[i] = (fits ? (world[i] || 0) : 0) - HEIGHT_MIN;
            }
            if (d === 0 && fits) terrainData.loadedWorldHeights = world;
            terrainData.heights[d] = stored;
            datasetDone();
        });
    });
    whenDetailed(focusPositions, FOCUS_RADIUS, function() {}); // starts them now, next to the coarse level
}

function heightSource(d) {
    const grid = terrainData.heightGrids[d];
    return grid ? { heightGrid: grid, heightsFolder: grid.folder } : { heights: terrainData.heights[d], heightOffset: HEIGHT_MIN };
}

// Ground maps, one per dataset.
// The game streams a ground map from its chunk files (world:Terrain groundChunks); the terrain tool, and a map
// without chunk files, loads the whole image.
function loadGrounds(list) {
    const images = [];
    let pending = list.length;
    list.forEach(function(entry, d) {
        const folder = entry.groundChunks && !isTerrainGridSource() ? groundFolderUrl(entry.ground) : null;
        if (folder) {
            images[d] = { folder };
            if (--pending === 0) groundsLoaded(images);
            return;
        }
        loadImageAsset(entry.ground, function(img) {
            if (images[d]) return;
            images[d] = img;
            if (--pending === 0) groundsLoaded(images);
        });
    });
}

// Each dataset's ground: streamed from its chunk folder, or its whole map at GROUND_RATIO texels per height cell
// (a map of another size is scaled to that), kept as RGBA bytes for groundAt and cut into the ground pages.
// The terrain tool edits dataset 0's bytes and saves them. The heights pages are cut from the CPU grids.
// Then the physics chunks get their source, and the pinned pages load.
function groundsLoaded(images) {
    terrainData.grounds = [];
    images.forEach(function(img, d) {
        if (img.folder) {
            terrainData.grounds[d] = null;
            setPageSource(d, { ...heightSource(d), groundFolder: img.folder });
            return;
        }
        const p = terrainData.datasets[d];
        const w = p.width * GROUND_RATIO, h = p.height * GROUND_RATIO;
        if (img.width !== w || img.height !== h) {
            console.warn("Terrain ground map of", p.id, "is", img.width, "x", img.height, "- scaled to", w, "x", h);
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingEnabled = false; // the channels are indices: no blending when scaled
        ctx.drawImage(img, 0, 0, w, h);
        const bytes = ctx.getImageData(0, 0, w, h).data;
        canvas.width = canvas.height = 1; // frees its copy: a map is 256 MB at 8192 x 8192
        terrainData.grounds[d] = bytes;
        setPageSource(d, { ...heightSource(d), ground: bytes, groundWidth: w, groundHeight: h });
    });
    setTerrainPhysics(terrainData.datasets, terrainData.heights, getTerrainInstances(), HEIGHT_MIN, HEIGHT_MAX);
    measureHeights();
    loadPinnedPages(onLoaded);
}


/** The range of the ground everywhere, for culling; where the detail has not loaded, with a margin. */
function measureHeights() {
    terrainData.bounds = terrainData.datasets.map((p, d) => ({
        bounds: new TerrainBounds(terrainData.heights[d], { width: p.width, height: p.height, offset: HEIGHT_MIN }),
        spacing: p.spacing
    }));
    terrainData.heightGrids.forEach(function(grid, d) {
        for (let cz = 0; cz < grid.chunksZ; cz++) {
            for (let cx = 0; cx < grid.chunksX; cx++) measureChunk(d, cx, cz);
        }
    });
    addDetailListener(measureChunk);
}

function measureChunk(d, cx, cz) {
    if (!terrainData.bounds[d]) return;
    const x = cx * CHUNK_SIZE, z = cz * CHUNK_SIZE;
    terrainData.bounds[d].bounds.update(x, z, x + CHUNK_SIZE, z + CHUNK_SIZE, isChunkDetailed(d, cx, cz) ? 0 : COARSE_MARGIN);
}

/** Full URL of a height grid file (.r32) from the content index; its chunk folder sits next to it. */
function heightFileUrl(heightsId) {
    const files = getConfigs().files['r32'];
    const cfg = files && files[heightsId];
    return cfg ? assetFileUrl(cfg.url) : null;
}

/** URL of a ground map's chunk folder (next to its PNG, from the content index), or null. */
function groundFolderUrl(groundId) {
    const files = getConfigs().files['png'];
    const cfg = files && files[groundId];
    return cfg ? groundChunkFolder(assetFileUrl(cfg.url)) : null;
}

export {loadTerrainData, setTerrainFocus, FOCUS_RADIUS}
