import {MATH} from "../../MATH.js";
import {getConfigs} from "../../utils/DataUtils.js";
import {assetFileUrl} from "../../utils/LoaderUtils.js";
import {getWorldMapLayers, getWorldMapVersion} from "../../../game/world/WorldMapLayers.js";

// Shared by the minimap and the world map: the zoom scale, the zoom steps and the world map image layers.

// The zoom scale: at zoom z a map spans MAP_REFERENCE_SIZE / z metres. The zoom steps in the Map doc assume it; the
// world's own size comes from its terrains (worldMapBounds).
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

/** The square (m) around every terrain of the loaded world: { minX, minZ, maxX, maxZ, size }. */
function worldMapBounds() {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const layer of getWorldMapLayers()) {
        minX = Math.min(minX, layer.origin[0]);
        minZ = Math.min(minZ, layer.origin[1]);
        maxX = Math.max(maxX, layer.origin[0] + layer.extent);
        maxZ = Math.max(maxZ, layer.origin[1] + layer.extent);
    }
    if (minX === Infinity) return { minX: 0, minZ: 0, maxX: MAP_REFERENCE_SIZE, maxZ: MAP_REFERENCE_SIZE, size: MAP_REFERENCE_SIZE };
    return { minX, minZ, maxX, maxZ, size: Math.max(maxX - minX, maxZ - minZ) };
}

/** The lowest zoom of a zoom config, lowered as needed so the map can show the whole world (and some margin). */
function worldZoomMin(zoomCfg) {
    return Math.min(zoomCfg.min, MAP_REFERENCE_SIZE / (worldMapBounds().size * 1.2));
}

/** The URL of a map's tile folder (world:Terrain mapTiles), or null. */
function tileFolder(map) {
    const entry = getConfigs().files['folder']?.[map + '.tiles'];
    if (!entry) {
        console.warn("Map: no tiles of", map);
        return null;
    }
    return assetFileUrl(entry.url.slice(0, entry.url.lastIndexOf('/') + 1));
}

/** The layers of the loaded world whose tiles exist, for a tiled map view. */
function mapTileLayers() {
    const layers = [];
    for (const { map, tiles, origin, extent } of getWorldMapLayers()) {
        const folder = tiles && tileFolder(map);
        if (folder) layers.push({ origin, extent, tiles, urlOf: (level, tx, ty) => `${folder}${level}_${tx}_${ty}.webp` });
    }
    return layers;
}

function styleTile(div, url, left, top, width, height) {
    if (div.mapUrl !== url) {
        div.mapUrl = url;
        div.style.backgroundImage = 'url("' + url + '")';
    }
    div.style.left = left + 'px';
    div.style.top = top + 'px';
    div.style.width = width + 'px';
    div.style.height = height + 'px';
}

/**
 * The world map images of the loaded world (one layer per terrain, WorldMapLayers) drawn into an element, under its
 * other children. A layer shows its single coarsest tile under the tiles of the level that matches its size on screen,
 * only those in view, so the browser loads and keeps only those images.
 * update(element) rebuilds the layers when the world changed (true then); place(element, zoom, centre) lays them out
 * for a view centred on centre (x, z) at that zoom, on the same scale as metresToPercent.
 */
class MapImageLayers {
    constructor() {
        this.version = -1;
        this.container = null;
        this.layers = [];
        this.divs = new Map(); // key -> tile div
    }

    reset() {
        this.version = -1;
        this.container = null;
        this.divs.clear();
    }

    update(element) {
        const version = getWorldMapVersion();
        if (version === this.version && this.container && this.container.parentNode === element) return false;
        this.version = version;
        // The element's own background (a CSS map image) is not drawn: the layers are.
        element.style.backgroundImage = 'none';
        if (!this.container || this.container.parentNode !== element) {
            this.container = document.createElement('div');
            this.container.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;pointer-events:none;border-radius:inherit;';
            element.insertBefore(this.container, element.firstChild);
        }
        this.container.replaceChildren();
        this.divs.clear();
        this.layers = mapTileLayers();
        return true;
    }

    tile(key) {
        let div = this.divs.get(key);
        if (!div) {
            div = document.createElement('div');
            div.style.cssText = 'position:absolute;background-size:100% 100%;background-repeat:no-repeat;';
            this.container.appendChild(div);
            this.divs.set(key, div);
        }
        div.used = true;
        return div;
    }

    place(element, zoom, centerPos) {
        if (!this.container) return;
        const s = zoom / MAP_REFERENCE_SIZE; // share of the element per metre
        const w = element.clientWidth, h = element.clientHeight;
        for (const div of this.divs.values()) div.used = false;
        this.layers.forEach((layer, n) => {
            const sizeX = layer.extent * s * w, sizeY = layer.extent * s * h; // the whole image on screen (px)
            const left = w * (0.5 + (layer.origin[0] - centerPos.x) * s);
            const top = h * (0.5 + (layer.origin[1] - centerPos.z) * s);
            if (left > w || top > h || left + sizeX < 0 || top + sizeY < 0) return;
            const t = layer.tiles;
            const top0 = t.levels - 1;
            styleTile(this.tile(n + '_top'), layer.urlOf(top0, 0, 0), left, top, sizeX, sizeY);
            // The level whose pixels are about one per screen pixel.
            const level = Math.max(0, Math.min(top0, Math.floor(Math.log2(t.width / Math.max(1, sizeX)))));
            if (level === top0) return;
            const levelW = Math.ceil(t.width / 2 ** level), levelH = Math.ceil(t.height / 2 ** level);
            const pxX = sizeX / levelW, pxY = sizeY / levelH; // screen px per level px
            const tilesX = Math.ceil(levelW / t.size), tilesY = Math.ceil(levelH / t.size);
            const tx0 = Math.max(0, Math.floor(-left / (t.size * pxX))), tx1 = Math.min(tilesX - 1, Math.floor((w - left) / (t.size * pxX)));
            const ty0 = Math.max(0, Math.floor(-top / (t.size * pxY))), ty1 = Math.min(tilesY - 1, Math.floor((h - top) / (t.size * pxY)));
            for (let ty = ty0; ty <= ty1; ty++) {
                for (let tx = tx0; tx <= tx1; tx++) {
                    const tw = Math.min(t.size, levelW - tx * t.size), th = Math.min(t.size, levelH - ty * t.size);
                    styleTile(this.tile(`${n}_${level}_${tx}_${ty}`), layer.urlOf(level, tx, ty),
                        left + tx * t.size * pxX, top + ty * t.size * pxY, tw * pxX, th * pxY);
                }
            }
        });
        for (const [key, div] of this.divs) {
            if (!div.used) {
                div.remove();
                this.divs.delete(key);
            }
        }
    }
}

export { MAP_REFERENCE_SIZE, metresToPercent, stepZoom, worldMapBounds, worldZoomMin, mapTileLayers, MapImageLayers };
