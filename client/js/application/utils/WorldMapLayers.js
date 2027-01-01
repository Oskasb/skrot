// The maps placed like the terrains of the loaded world (world:World instances, world:Terrain `map`):
// one layer per terrain instance whose dataset has a map. The minimap draws them under its indicators.

let layers = [];
let version = 0;

/** layers: [{ map: its name, tiles: world:Terrain mapTiles, origin: [x, z] (m), extent: side it covers (m) }] */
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
