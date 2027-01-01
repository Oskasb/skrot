// The areas of the world: the sites with an outline (world:Site `area`) and the named terrain areas (world:TerrainAreas)
// of each terrain. Follows the player and sets the current area (application/utils/CurrentArea.js), which the minimap and
// the announcement show.

import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {getGamePlayer} from "../../../application/utils/GameUtils.js";
import {setCurrentArea} from "../../../application/utils/CurrentArea.js";
import {AreaFinder} from "./AreaFinder.js";

const CHECK_SECONDS = 0.25;
const STAY_SECONDS = 1; // in an area before it counts: along a border the name does not flicker

const finder = new AreaFinder();
const terrainDocs = new Map(); // id of a world:TerrainAreas -> its data, null while it loads
let terrains = [];             // {areas: id, origin} of the loaded world

let sinceCheck = 0;
let candidate = null;
let stayed = 0;

/** A site has loaded or changed. id: its file name; the data does not carry it. origin: [x, z] of its terrain. */
function setSiteArea(id, site, origin) {
    finder.set(`site/${id}`, {id, label: site.label, kind: 'site', type: site.category || 'other'}, site.area, origin);
}

function placeTerrainAreas() {
    finder.clear('terrain/');
    terrains.forEach(({areas, origin}, i) => {
        const doc = terrainDocs.get(areas);
        for (const area of (doc && doc.areas) || []) {
            finder.set(`terrain/${i}/${area.id}`, {id: area.id, label: area.label, kind: 'terrain', type: area.type}, area.area, origin);
        }
    });
}

/** The terrains of the world that is loading: [{areas: id of its world:TerrainAreas, origin: [x, z]}]. */
function setTerrainAreas(list) {
    terrains = list;
    for (const {areas} of list) {
        if (terrainDocs.has(areas)) continue;
        terrainDocs.set(areas, null);
        jsonAsset(areas, (data) => {
            terrainDocs.set(areas, data);
            placeTerrainAreas();
        });
    }
    placeTerrainAreas();
}

/** Each frame. */
function updateCurrentArea(tpf) {
    sinceCheck += tpf;
    if (sinceCheck < CHECK_SECONDS) return;
    const pos = getGamePlayer().getPos();
    const area = finder.at(pos.x, pos.z);
    stayed = area === candidate ? stayed + sinceCheck : 0;
    candidate = area;
    sinceCheck = 0;
    if (stayed >= STAY_SECONDS) setCurrentArea(area);
}

export { setSiteArea, setTerrainAreas, updateCurrentArea };
