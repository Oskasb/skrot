import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {setTerrainDatasets, setTerrainInstances} from "../../3d/three/terrain/ComputeTerrain.js";
import {setOceanDoc} from "../../3d/three/water/Ocean.js";

// Loads a world (world:World) for the terrain: each distinct terrain dataset (world:Terrain) its instances use, and
// the instances at their origins. The terrain packs up to 4 datasets (of one size) and draws up to 8 instances.

const DEFAULT_WORLD = 'world_main';
const MAX_DATASETS = 4;

function once(fn) {
    let done = false;
    return function(...args) {
        if (done) return;
        done = true;
        fn(...args);
    };
}

/** Sets the terrain up for a world, then calls onReady(world). Call before ThreeAPI.initComputeTerrain. */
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
        used.forEach(function(id) {
            jsonAsset(id, once(function(terrain) {
                terrains[id] = terrain;
                if (Object.keys(terrains).length < used.length) return;
                setTerrainDatasets(used.map((tid) => ({ heights: terrains[tid].heights, ground: terrains[tid].ground })));
                setTerrainInstances(instances
                    .filter((inst) => used.includes(datasetOf(inst)))
                    .map((inst) => ({ origin: inst.origin, dataset: used.indexOf(datasetOf(inst)) })));
                onReady(world);
            }));
        });
    }));
}

export { loadWorldTerrain, DEFAULT_WORLD };
