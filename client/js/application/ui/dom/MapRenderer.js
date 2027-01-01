import {canDrawMaps} from "../../../3d/three/map/MapView.js";
import {mapConfig} from "../config/UiConfig.js";

// How the minimap and the world map are drawn: 'css' or 'webgpu'. The button on the minimap switches, the browser keeps
// the choice; without one the Map doc decides (ui_map: renderer). For comparing the two until the CSS maps go.

const STORAGE_KEY = 'skrot_map_renderer';
const CSS = 'css', WEBGPU = 'webgpu';

function storedChoice() {
    try {
        return localStorage.getItem(STORAGE_KEY);
    } catch (e) {
        return null;
    }
}

let choice = storedChoice();

/** True when the maps are to be drawn with WebGPU, and can be. */
function mapsUseGpu() {
    const wanted = choice === CSS || choice === WEBGPU ? choice : mapConfig().renderer;
    return wanted === WEBGPU && canDrawMaps();
}

function toggleMapRenderer() {
    choice = mapsUseGpu() ? CSS : WEBGPU;
    try {
        localStorage.setItem(STORAGE_KEY, choice);
    } catch (e) {
        console.warn("Map: the choice of renderer is not kept", e);
    }
}

export { mapsUseGpu, toggleMapRenderer, canDrawMaps };
