import {uniform} from "../../../../../libs/three/Three.TSL.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";

// The ground texture atlas (world:GroundAtlas): its layout as uniforms for the terrain and ocean shaders. The values
// below are the fallback until (or if) the doc loads; they equal ground_atlas_8x8.
const GROUND_ATLAS_DOC = 'ground_atlas_8x8';

const GROUND_TILES = uniform(8);          // tiles per side
const GROUND_TILE_PAD = uniform(0.012);   // share of a tile kept clear of its edges
const atlas = { id: GROUND_ATLAS_DOC, tiles: 8, tilePad: 0.012, terrainMaterial: 'material_terrain', oceanMaterial: 'material_ocean' };

let requested = false;
const waiting = [];

/** Load the atlas doc once; onReady(atlas) when it is in (at once if it already is). Follows hot reloads. */
function loadGroundAtlas(onReady) {
    if (onReady) waiting.push(onReady);
    if (requested) {
        if (atlas.loaded) flush();
        return;
    }
    requested = true;
    jsonAsset(GROUND_ATLAS_DOC, function(data) {
        Object.assign(atlas, data);
        GROUND_TILES.value = atlas.tiles;
        GROUND_TILE_PAD.value = atlas.tilePad;
        atlas.loaded = true;
        flush();
    });
}

function flush() {
    while (waiting.length) waiting.shift()(atlas);
}

export { GROUND_TILES, GROUND_TILE_PAD, loadGroundAtlas };
