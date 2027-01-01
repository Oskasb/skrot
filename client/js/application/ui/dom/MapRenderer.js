import {canDrawMaps} from "../../../3d/three/map/MapView.js";
import {ENUMS} from "../../ENUMS.js";
import {getSetting} from "../../utils/StatusUtils.js";

/** Whether WebGPU draws the minimap and the world map: where it can, unless the player chose the CSS maps. */
function mapsUseGpu() {
    return getSetting(ENUMS.Settings.MAP_CSS) !== 1 && canDrawMaps();
}

export { mapsUseGpu };
