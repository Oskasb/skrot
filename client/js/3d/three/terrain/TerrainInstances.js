import {Vector4} from "../../../../../libs/three/Three.Core.js";
import {select, uniformArray, vec3} from "three/tsl";

// The terrain data loaded without a world: a world:TerrainHeights descriptor and a ground map. The game loads these
// defaults; the terrain tool sets the dataset it edits (setTerrainDataset, before initWorldTerrain).
let HEIGHTS_DOC = 'terrain_heights_w01_20';
let GROUND_MAP = 'terrainmap_w01_20';
let FOREST = null; // world:Forest id; null: the ground grid's
// Heights from the whole .r32 grid instead of the chunk files (the terrain tool, which edits the grid).
let gridSource = false;

// Terrain instances (world:World): terrain datasets placed at global origins. Every lookup of the terrain (tile
// heights, texture UVs, ocean depth, CPU height and ground queries) maps a world x / z to the local coordinates and
// dataset of the first instance containing it; outside every instance it maps relative to the first, as the single
// terrain always did. An instance covers its dataset's extent (height grid width x spacing), so datasets of different
// sizes and spacings can sit side by side.
// Heights and ground maps come from the page pool (TerrainPages.js), any size per dataset. Each dataset gets a physics
// heightfield shape, each instance a static body with it.
const MAX_TERRAIN_INSTANCES = 8;
const MAX_TERRAIN_DATASETS = 8;
const DEFAULT_EXTENT = 20480; // until the datasets load: the main island
const terrainInstanceUniforms = uniformArray(Array.from({ length: MAX_TERRAIN_INSTANCES }, () => new Vector4()), 'vec4'); // x, z origin; dataset; w 1 = in use
const terrainInstanceExtents = uniformArray(new Array(MAX_TERRAIN_INSTANCES).fill(DEFAULT_EXTENT), 'float'); // side (m) of each instance's square
let terrainInstances = [{ x: 0, z: 0, dataset: 0, extent: DEFAULT_EXTENT }];
let terrainDatasets = null; // [{ heights, ground, forest }] from setTerrainDatasets; null: the single HEIGHTS_DOC / GROUND_MAP

/**
 * The terrain instances: [{ origin: [x, z], dataset }] (dataset: index into setTerrainDatasets, default 0), or plain
 * origins [x, z] of dataset 0. Call before initWorldTerrain (physics bodies are made at load).
 */
function setTerrainInstances(list) {
    const items = (list && list.length ? list : [[0, 0]]).slice(0, MAX_TERRAIN_INSTANCES);
    if (list && list.length > MAX_TERRAIN_INSTANCES) console.warn(`Terrain: only ${MAX_TERRAIN_INSTANCES} instances are drawn`);
    terrainInstances = items.map((it) => Array.isArray(it)
        ? { x: it[0], z: it[1], dataset: 0, extent: DEFAULT_EXTENT }
        : { x: it.origin[0], z: it.origin[1], dataset: it.dataset || 0, extent: DEFAULT_EXTENT });
    for (let i = 0; i < MAX_TERRAIN_INSTANCES; i++) {
        const o = terrainInstances[i];
        terrainInstanceUniforms.array[i].set(o ? o.x : 0, o ? o.z : 0, o ? o.dataset : 0, o ? 1 : 0);
    }
}

/** The side (m) each dataset covers, [extent per dataset]: sizes the instances of each. Set when the heights load. */
function setDatasetExtents(extents) {
    terrainInstances.forEach((o, i) => {
        o.extent = extents[o.dataset] || extents[0] || DEFAULT_EXTENT;
        terrainInstanceExtents.array[i] = o.extent;
    });
}

/** Load heights from the whole .r32 grid (true: the terrain tool) or from the chunk files where a grid has them. */
function setTerrainGridSource(useGrid) {
    gridSource = useGrid === true;
}

function isTerrainGridSource() {
    return gridSource;
}

/** Terrain datasets to load, [{ heights: world:TerrainHeights id, ground: ground map basename, forest: world:Forest id or null }]; before loading. */
function setTerrainDatasets(list) {
    if (list && list.length > MAX_TERRAIN_DATASETS) console.warn(`Terrain: only ${MAX_TERRAIN_DATASETS} datasets are loaded`);
    terrainDatasets = list && list.length ? list.slice(0, MAX_TERRAIN_DATASETS) : null;
    if (terrainDatasets) setTerrainDataset(terrainDatasets[0].heights, terrainDatasets[0].ground, terrainDatasets[0].forest);
}

function datasetList() {
    return terrainDatasets || [{ heights: HEIGHTS_DOC, ground: GROUND_MAP, forest: FOREST }];
}

/** World [x, z] of the first terrain with these heights (a world:TerrainHeights id); null: the world has none. */
function terrainOrigin(heightsDoc) {
    const dataset = datasetList().findIndex((d) => d.heights === heightsDoc);
    const instance = terrainInstances.find((o) => o.dataset === dataset);
    return instance ? [instance.x, instance.z] : null;
}

function getTerrainInstances() {
    return terrainInstances;
}

/**
 * TSL: vec3(local x, local z, dataset) of a world x / z: the first instance containing it, else relative to the
 * first. Later instances are tested first in the chain, so the earliest one wins where instances overlap. Only the
 * instances set by now are tested: the shaders are built after setTerrainInstances.
 */
function worldToTerrainLocal(worldX, worldZ) {
    const first = terrainInstanceUniforms.element(0);
    let local = vec3(worldX.sub(first.x), worldZ.sub(first.y), first.z);
    for (let i = terrainInstances.length - 1; i >= 1; i--) {
        const o = terrainInstanceUniforms.element(i);
        const extent = terrainInstanceExtents.element(i);
        const lx = worldX.sub(o.x), lz = worldZ.sub(o.y);
        const inside = o.w.greaterThan(0.5).and(lx.greaterThanEqual(0)).and(lx.lessThan(extent))
            .and(lz.greaterThanEqual(0)).and(lz.lessThan(extent));
        local = select(inside, vec3(lx, lz, o.z), local);
    }
    // The first instance itself wins over every later one.
    const firstExtent = terrainInstanceExtents.element(0);
    const fx = worldX.sub(first.x), fz = worldZ.sub(first.y);
    const inFirst = fx.greaterThanEqual(0).and(fx.lessThan(firstExtent)).and(fz.greaterThanEqual(0)).and(fz.lessThan(firstExtent));
    return select(inFirst, vec3(fx, fz, first.z), local);
}

/** CPU: the instance containing a world position (same rule as worldToTerrainLocal), else the first. */
function instanceAt(pos) {
    for (let i = 0; i < terrainInstances.length; i++) {
        const c = terrainInstances[i];
        const lx = pos.x - c.x, lz = pos.z - c.z;
        if (lx >= 0 && lx < c.extent && lz >= 0 && lz < c.extent) return c;
    }
    return terrainInstances[0];
}

/** CPU: writes the terrain-local position of a world position to out; returns the dataset index there. */
function toTerrainLocal(pos, out) {
    const o = instanceAt(pos);
    out.set(pos.x - o.x, pos.y, pos.z - o.z);
    return o.dataset;
}

/** The world:Forest id of the terrain at a world position; null: it names none. */
function terrainForestAt(pos) {
    const dataset = datasetList()[instanceAt(pos).dataset];
    return (dataset && dataset.forest) || null;
}

/** Which terrain data to load: a world:TerrainHeights id, a ground map basename and its world:Forest. Call before loading. */
function setTerrainDataset(heightsDoc, groundMap, forest = null) {
    FOREST = forest;
    HEIGHTS_DOC = heightsDoc;
    GROUND_MAP = groundMap;
}

export {
    MAX_TERRAIN_INSTANCES, MAX_TERRAIN_DATASETS,
    setTerrainInstances, setTerrainDatasets, setTerrainDataset, setDatasetExtents, setTerrainGridSource, isTerrainGridSource,
    datasetList, getTerrainInstances, terrainOrigin, terrainForestAt,
    worldToTerrainLocal, instanceAt, toTerrainLocal
};
