// The world map images placed like the terrains of the loaded world (world:World instances, world:Terrain `map`):
// one layer per terrain instance whose dataset has a map image. The minimap draws them under its indicators.
// Until a world loads, the layer is the main island's map at the origin (what the minimap always showed).

const DEFAULT_LAYERS = [{ map: 'worldmap_w01_20', origin: [0, 0], extent: 20480 }];

let layers = DEFAULT_LAYERS;
let version = 0;

/** layers: [{ map: image asset id, origin: [x, z] (m), extent: side the image covers (m) }] */
function setWorldMapLayers(list) {
    layers = list;
    version++;
}

function getWorldMapLayers() {
    return layers;
}

/** Bumps on every setWorldMapLayers, so a view can tell when to rebuild its images. */
function getWorldMapVersion() {
    return version;
}

export { setWorldMapLayers, getWorldMapLayers, getWorldMapVersion };
