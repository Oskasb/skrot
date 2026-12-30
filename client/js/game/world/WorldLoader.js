import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {setTerrainDataset, setTerrainInstances} from "../../3d/three/terrain/ComputeTerrain.js";

// Loads a world (world:World) for the terrain: the dataset of its first terrain instance (world:Terrain) is the one the
// terrain draws, placed at the origins of every instance of that dataset. Naive first step: instances of other datasets
// are skipped (they need their own textures and heightfields).

const DEFAULT_WORLD = 'world_main';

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
        const instances = (world && world.terrains) || [];
        if (!instances.length) {
            console.warn(`World ${worldId}: no terrains`);
            onReady(world);
            return;
        }
        const datasetOf = (inst) => (typeof inst.terrain === 'object' ? inst.terrain.id : inst.terrain);
        const dataset = datasetOf(instances[0]);
        jsonAsset(dataset, once(function(terrain) {
            const placed = instances.filter((inst) => datasetOf(inst) === dataset);
            const skipped = instances.filter((inst) => datasetOf(inst) !== dataset);
            if (skipped.length) {
                console.warn(`World ${world.id}: only instances of ${dataset} are loaded for now; skipped`, skipped.map((i) => i.id));
            }
            setTerrainDataset(terrain.heights, terrain.ground);
            setTerrainInstances(placed.map((inst) => inst.origin));
            onReady(world);
        }));
    }));
}

export { loadWorldTerrain, DEFAULT_WORLD };
