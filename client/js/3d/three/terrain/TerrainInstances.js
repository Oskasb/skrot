import {Vector4} from "../../../../../libs/three/Three.Core.js";
import {floor, select, uniform, uniformArray, vec2, vec3} from "three/tsl";

// The terrain data loaded without a world: a world:TerrainHeights descriptor and a ground map. The game loads these
// defaults; the terrain tool sets the dataset it edits (setTerrainDataset, before initComputeTerrain).
let HEIGHTS_DOC = 'terrain_heights_w01_20';
let GROUND_MAP = 'terrainmap_w01_20';

// Terrain instances (world:World): terrain datasets placed at global origins. Every lookup of the terrain (tile
// heights, texture UVs, ocean depth, CPU height and ground queries) maps a world x / z to the local coordinates and
// dataset of the first instance containing it; outside every instance it maps relative to the first, as the single
// terrain always did.
// Datasets (world:Terrain: a height grid and a ground map, all the same size) are packed side by side: the height and
// ground textures as an atlas of ATLAS_COLS x ATLAS_ROWS tiles (dataset d at column d % cols, row d / cols), the GPU
// height buffer and the CPU height array dataset after dataset. Each dataset gets a physics heightfield shape, each
// instance a static body with its dataset's shape. One dataset is the 1 x 1 atlas: the layout the terrain editor edits.
const MAX_TERRAIN_INSTANCES = 8;
const MAX_TERRAIN_DATASETS = 4; // the 4096 ground maps: a 2 x 2 atlas is 8192 texels, the WebGPU default texture limit
const terrainInstanceUniforms = uniformArray(Array.from({ length: MAX_TERRAIN_INSTANCES }, () => new Vector4()), 'vec4'); // x, z origin; dataset; w 1 = in use
const terrainInstanceExtent = uniform(20480); // MAP_BOUNDS + TILE_SIZE, set at load
const ATLAS_COLS = uniform(1);
const ATLAS_ROWS = uniform(1);
let terrainInstances = [{ x: 0, z: 0, dataset: 0 }];
let terrainDatasets = null; // [{ heights, ground }] from setTerrainDatasets; null: the single HEIGHTS_DOC / GROUND_MAP

/**
 * The terrain instances: [{ origin: [x, z], dataset }] (dataset: index into setTerrainDatasets, default 0), or plain
 * origins [x, z] of dataset 0. Call before initComputeTerrain (physics bodies are made at load).
 */
function setTerrainInstances(list) {
    const items = (list && list.length ? list : [[0, 0]]).slice(0, MAX_TERRAIN_INSTANCES);
    if (list && list.length > MAX_TERRAIN_INSTANCES) console.warn(`Terrain: only ${MAX_TERRAIN_INSTANCES} instances are drawn`);
    terrainInstances = items.map((it) => Array.isArray(it)
        ? { x: it[0], z: it[1], dataset: 0 }
        : { x: it.origin[0], z: it.origin[1], dataset: it.dataset || 0 });
    for (let i = 0; i < MAX_TERRAIN_INSTANCES; i++) {
        const o = terrainInstances[i];
        terrainInstanceUniforms.array[i].set(o ? o.x : 0, o ? o.z : 0, o ? o.dataset : 0, o ? 1 : 0);
    }
}

/** Terrain datasets to load, [{ heights: world:TerrainHeights id, ground: ground map basename }]; before loading. */
function setTerrainDatasets(list) {
    if (list && list.length > MAX_TERRAIN_DATASETS) console.warn(`Terrain: only ${MAX_TERRAIN_DATASETS} datasets are loaded`);
    terrainDatasets = list && list.length ? list.slice(0, MAX_TERRAIN_DATASETS) : null;
    if (terrainDatasets) setTerrainDataset(terrainDatasets[0].heights, terrainDatasets[0].ground);
}

function datasetList() {
    return terrainDatasets || [{ heights: HEIGHTS_DOC, ground: GROUND_MAP }];
}

/** TSL: the atlas UV of a dataset UV (u, v in 0..1 over one dataset). */
function atlasUv(u, v, dataset) {
    const col = dataset.mod(ATLAS_COLS);
    const row = floor(dataset.div(ATLAS_COLS));
    return vec2(u.add(col).div(ATLAS_COLS), v.add(row).div(ATLAS_ROWS));
}

function getTerrainInstances() {
    return terrainInstances;
}

/**
 * TSL: vec3(local x, local z, dataset) of a world x / z: the first instance containing it, else relative to the
 * first. Later instances are tested first in the chain, so the earliest one wins where instances overlap.
 */
function worldToTerrainLocal(worldX, worldZ) {
    const first = terrainInstanceUniforms.element(0);
    let local = vec3(worldX.sub(first.x), worldZ.sub(first.y), first.z);
    for (let i = MAX_TERRAIN_INSTANCES - 1; i >= 1; i--) {
        const o = terrainInstanceUniforms.element(i);
        const lx = worldX.sub(o.x), lz = worldZ.sub(o.y);
        const inside = o.w.greaterThan(0.5).and(lx.greaterThanEqual(0)).and(lx.lessThan(terrainInstanceExtent))
            .and(lz.greaterThanEqual(0)).and(lz.lessThan(terrainInstanceExtent));
        local = select(inside, vec3(lx, lz, o.z), local);
    }
    // The first instance itself wins over every later one.
    const fx = worldX.sub(first.x), fz = worldZ.sub(first.y);
    const inFirst = fx.greaterThanEqual(0).and(fx.lessThan(terrainInstanceExtent)).and(fz.greaterThanEqual(0)).and(fz.lessThan(terrainInstanceExtent));
    return select(inFirst, vec3(fx, fz, first.z), local);
}

/** CPU: the instance containing a world position (same rule as worldToTerrainLocal), else the first. */
function instanceAt(pos) {
    const extent = terrainInstanceExtent.value;
    for (let i = 0; i < terrainInstances.length; i++) {
        const c = terrainInstances[i];
        const lx = pos.x - c.x, lz = pos.z - c.z;
        if (lx >= 0 && lx < extent && lz >= 0 && lz < extent) return c;
    }
    return terrainInstances[0];
}

/** CPU: writes the terrain-local position of a world position to out; returns the dataset index there. */
function toTerrainLocal(pos, out) {
    const o = instanceAt(pos);
    out.set(pos.x - o.x, pos.y, pos.z - o.z);
    return o.dataset;
}

/** Which terrain data to load: a world:TerrainHeights descriptor id and a ground map basename. Call before loading. */
function setTerrainDataset(heightsDoc, groundMap) {
    HEIGHTS_DOC = heightsDoc;
    GROUND_MAP = groundMap;
}

export {
    MAX_TERRAIN_INSTANCES, MAX_TERRAIN_DATASETS, ATLAS_COLS, ATLAS_ROWS, terrainInstanceExtent,
    setTerrainInstances, setTerrainDatasets, setTerrainDataset, datasetList, getTerrainInstances,
    atlasUv, worldToTerrainLocal, instanceAt, toTerrainLocal
};
