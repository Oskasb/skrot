import {VegetationGrid} from "./plants/VegetationGrid.js";
import {GroundBoundLodGrid} from "./lod/GroundBoundLodGrid.js";

let started = false;

/**
 * Loads the terrain and what grows on it, then calls onReady(). Once per page: later calls only call onReady.
 * Which terrain: loadWorldTerrain (WorldLoader.js) or setTerrainDataset, before this.
 */
function initWorldTerrain(onReady) {
    if (started) {
        onReady();
        return;
    }
    started = true;
    const three = window.ThreeAPI;
    three.initComputeTerrain(function() {
        const systems = three.worldSystems;
        systems.vegetation = new VegetationGrid('vegetation_w20');
        systems.vegetationNear = new VegetationGrid('vegetation_w20_near');
        systems.groundLodGrid = new GroundBoundLodGrid('ground_lod_grid')
        setTimeout(onReady, 100)
    });
}

export {initWorldTerrain}
