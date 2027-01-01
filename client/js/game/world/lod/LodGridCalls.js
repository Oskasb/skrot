import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";

const forestSections = new Map(); // 'x_y' -> TerrainForestSection in view

function terrainLodForest(lodBox, activate) {
    const {x, y} = lodBox.indexPos;
    const key = x + '_' + y;
    const section = forestSections.get(key);
    if (activate === true) {
        if (section) return;
        const opened = poolFetch('TerrainForestSection');
        forestSections.set(key, opened);
        opened.call.openSection(lodBox.indexPos);
    } else if (section) {
        section.call.closeSection();
        forestSections.delete(key);
        poolReturn(section);
    }
}

const lodGridCalls = {}
lodGridCalls['TERRAIN_LOD_FOREST'] = terrainLodForest


export {lodGridCalls}
