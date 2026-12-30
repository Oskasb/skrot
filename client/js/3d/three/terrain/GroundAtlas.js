import {uniform} from "../../../../../libs/three/Three.TSL.js";
import {followDoc} from "../../../application/load/ConfigDocs.js";

// The ground texture atlas (world:GroundAtlas): its layout as uniforms for the terrain and ocean shaders. The values
// below are the fallback until (or if) the doc loads; they equal ground_atlas_8x8.
const GROUND_ATLAS_DOC = 'ground_atlas_8x8';

const GROUND_TILES = uniform(8);          // tiles per side
const GROUND_TILE_PAD = uniform(0.012);   // share of a tile kept clear of its edges
const atlas = { tiles: 8, tilePad: 0.012, terrainMaterial: 'material_terrain', oceanMaterial: 'material_ocean' };

let requested = false;
let ready = false;
const waiting = [];

function applyAtlas() {
    GROUND_TILES.value = atlas.tiles;
    GROUND_TILE_PAD.value = atlas.tilePad;
}

/** Follow the atlas doc (requested on the first call); onReady(atlas) once it is in, at once if it already is. */
function loadGroundAtlas(onReady) {
    if (onReady) waiting.push(onReady);
    if (!requested) {
        requested = true;
        followDoc(GROUND_ATLAS_DOC, atlas, function() {
            applyAtlas();
            ready = true;
            flush();
        }, applyAtlas);
    }
    if (ready) flush();
}

function flush() {
    while (waiting.length) waiting.shift()(atlas);
}

export { GROUND_TILES, GROUND_TILE_PAD, loadGroundAtlas };
