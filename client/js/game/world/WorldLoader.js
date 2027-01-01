import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {setTerrainDatasets, setTerrainInstances, MAX_TERRAIN_DATASETS} from "../../3d/three/terrain/TerrainInstances.js";
import {setOceanDoc} from "../../3d/three/water/Ocean.js";
import {setWorldMapLayers} from "../../application/utils/WorldMapLayers.js";
import {setTerrainAreas} from "./areas/AreaSystem.js";
import {once} from "../../application/utils/ObjectUtils.js";

// Loads a world (world:World) for the terrain: each distinct terrain dataset (world:Terrain) its instances use, and
// the instances at their origins. The terrain loads up to MAX_TERRAIN_DATASETS datasets (any sizes and spacings) and
// draws up to 8 instances.

const DEFAULT_WORLD = 'world_main';
const MAX_DATASETS = MAX_TERRAIN_DATASETS;

/** Sets the terrain up for a world, then calls onReady(world). Call before initWorldTerrain. */
function loadWorldTerrain(worldId, onReady) {
    jsonAsset(worldId || DEFAULT_WORLD, once(function(world) {
        setOceanDoc(world && world.ocean);
        const instances = (world && world.terrains) || [];
        if (!instances.length) {
            console.warn(`World ${worldId}: no terrains`);
            onReady(world);
            return;
        }
        const datasetOf = (inst) => (typeof inst.terrain === 'object' ? inst.terrain.id : inst.terrain);
        const ids = [];
        for (const inst of instances) {
            const id = datasetOf(inst);
            if (!ids.includes(id)) ids.push(id);
        }
        if (ids.length > MAX_DATASETS) {
            console.warn(`World ${world.id}: only the first ${MAX_DATASETS} terrain datasets are loaded; skipped`, ids.slice(MAX_DATASETS));
        }
        const used = ids.slice(0, MAX_DATASETS);
        const terrains = {};
        const heights = {};
        used.forEach(function(id) {
            jsonAsset(id, once(function(terrain) {
                // The heights descriptor too: its width and spacing give the side the map image covers.
                jsonAsset(terrain.heights, once(function(desc) {
                    terrains[id] = terrain;
                    heights[id] = desc;
                    if (Object.keys(terrains).length < used.length) return;
                    setTerrainDatasets(used.map((tid) => ({ heights: terrains[tid].heights, ground: terrains[tid].ground, forest: terrains[tid].forest || null, groundChunks: !!terrains[tid].groundChunks })));
                    setTerrainInstances(instances
                        .filter((inst) => used.includes(datasetOf(inst)))
                        .map((inst) => ({ origin: inst.origin, dataset: used.indexOf(datasetOf(inst)) })));
                    setWorldMapLayers(instances
                        .filter((inst) => used.includes(datasetOf(inst)) && terrains[datasetOf(inst)].map)
                        .map((inst) => {
                            const desc = heights[datasetOf(inst)];
                            const terrain = terrains[datasetOf(inst)];
                            return { map: terrain.map, tiles: terrain.mapTiles || null, origin: inst.origin, extent: desc.width * desc.spacing };
                        }));
                    setTerrainAreas(instances
                        .filter((inst) => used.includes(datasetOf(inst)) && terrains[datasetOf(inst)].areas)
                        .map((inst) => ({ areas: terrains[datasetOf(inst)].areas, origin: inst.origin })));
                    onReady(world);
                }));
            }));
        });
    }));
}

export { loadWorldTerrain, DEFAULT_WORLD };
