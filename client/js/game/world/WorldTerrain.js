import {VegetationGrid} from "./plants/VegetationGrid.js";
import {GroundBoundLodGrid} from "./lod/GroundBoundLodGrid.js";
import {initComputeTerrain} from "../../3d/three/ThreeAPI.js";
import {worldSystems} from "../../3d/three/ThreeContext.js";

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
    initComputeTerrain(function() {
        worldSystems.vegetation = new VegetationGrid('vegetation_w20');
        worldSystems.vegetationNear = new VegetationGrid('vegetation_w20_near');
        worldSystems.groundLodGrid = new GroundBoundLodGrid('ground_lod_grid')
        setTimeout(onReady, 100)
    });
}

export {initWorldTerrain}
