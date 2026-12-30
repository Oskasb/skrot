import {MATH} from "../../MATH.js";
import {getConfigs} from "../../utils/DataUtils.js";
import {assetFileUrl} from "../../utils/LoaderUtils.js";
import {getWorldMapLayers, getWorldMapVersion} from "../../../game/world/WorldMapLayers.js";

// Shared by the minimap and the world map: the zoom scale, the zoom steps and the world map image layers.

// At zoom z a map spans MAP_REFERENCE_SIZE / z metres (the main island's side, which the zoom steps assume).
const MAP_REFERENCE_SIZE = 2048 * 10;

/** Percent of the map per metre at a zoom. */
function metresToPercent(zoom) {
    return MATH.percentify(zoom, MAP_REFERENCE_SIZE, true);
}

/** The next zoom in (dir > 0) or out from a zoom config {min, max, inFactor, outFactor}; round: whole numbers. */
function stepZoom(zoomCfg, zoom, dir, round) {
    const next = MATH.clamp(zoom * (dir > 0 ? zoomCfg.inFactor : zoomCfg.outFactor), zoomCfg.min, zoomCfg.max);
    return round ? Math.round(next) : next;
}

function mapImageUrl(mapId) {
    const png = getConfigs().files['png'];
    const cfg = png && png[mapId];
    if (!cfg) {
        console.warn("Map: no image asset", mapId);
        return null;
    }
    return assetFileUrl(cfg.url);
}

/**
 * Background layers of an element showing the world map images (one per terrain of the loaded world, WorldMapLayers).
 * update(element) sets the images when the layers changed and returns true then; place(element, zoom, centre) sizes
 * and moves them for a view centred on centre (x, z) at that zoom, on the same scale as metresToPercent.
 */
class MapImageLayers {
    constructor() {
        this.version = -1;
    }

    reset() {
        this.version = -1;
    }

    update(element) {
        const version = getWorldMapVersion();
        if (version === this.version) return false;
        this.version = version;
        const urls = getWorldMapLayers().map((layer) => mapImageUrl(layer.map));
        element.style.backgroundImage = urls.map((url) => url ? 'url("' + url + '")' : 'none').join(', ');
        return true;
    }

    place(element, zoom, centerPos) {
        const s = zoom / MAP_REFERENCE_SIZE; // share of the element per metre
        const w = element.clientWidth, h = element.clientHeight;
        const sizes = [], positions = [];
        for (const layer of getWorldMapLayers()) {
            sizes.push(layer.extent * s * w + 'px ' + layer.extent * s * h + 'px');
            positions.push(w * (0.5 + (layer.origin[0] - centerPos.x) * s) + 'px ' + h * (0.5 + (layer.origin[1] - centerPos.z) * s) + 'px');
        }
        element.style.backgroundSize = sizes.join(', ');
        element.style.backgroundPosition = positions.join(', ');
    }
}

export { MAP_REFERENCE_SIZE, metresToPercent, stepZoom, MapImageLayers };
