import {Vector2} from "three/webgpu";
import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {registerGroundLodCallback, unregisterGroundLodCallback} from "../../../application/grids/GroundBoundLodBox.js";

// The drawn trees of one section of the ground grid, while it is in view.
class TerrainForestSection {
    constructor() {
        this.indexPos = new Vector2();
        const indexPos = this.indexPos;
        const views = [];
        let isActive = false;

        function lodUpdated(lodLevel) {
            for (let i = 0; i < views.length; i++) views[i].call.setLodLevel(lodLevel);
        }

        function closeSection() {
            while (views.length) {
                const view = views.pop();
                view.call.closeTree();
                poolReturn(view);
            }
            if (isActive) unregisterGroundLodCallback(indexPos, lodUpdated);
            isActive = false;
        }

        /** trees: of the section, from ForestLayout. */
        function openSection(index, trees) {
            closeSection();
            indexPos.copy(index);
            for (const tree of trees) {
                const view = poolFetch('ForestTreeLodable');
                view.call.openTree(tree);
                views.push(view);
            }
            isActive = true;
            registerGroundLodCallback(indexPos, lodUpdated);
        }

        this.call = {
            openSection:openSection,
            closeSection:closeSection
        }
    }
}

export { TerrainForestSection }
