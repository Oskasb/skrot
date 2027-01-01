import {Vector2} from "three/webgpu";
import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {registerGroundLodCallback, unregisterGroundLodCallback} from "../../../application/grids/GroundBoundLodBox.js";
import {addLodPropInTurns, removeLodProp} from "../lod/PropLodView.js";
import {forestSquare} from "./ForestLayout.js";

// The drawn trees of one section of the ground grid, while it is in view.
class TerrainForestSection {
    constructor() {
        const section = this;
        this.indexPos = new Vector2();
        const indexPos = this.indexPos;
        const views = [];
        let isActive = false;
        let lod = 0;            // of its ground: the higher, the nearer
        let trees = null;       // the ones it draws
        let coarseness = null;  // of the ground they were decided by

        function lodUpdated(lodLevel) {
            lod = lodLevel;
            for (let i = 0; i < views.length; i++) views[i].call.setLodLevel(lodLevel);
        }

        function closeTrees() {
            while (views.length) {
                const view = views.pop();
                view.call.closeTree();
                poolReturn(view);
            }
            trees = null;
        }

        function closeSection() {
            closeTrees();
            removeLodProp(section);
            if (isActive) unregisterGroundLodCallback(indexPos, lodUpdated);
            isActive = false;
        }

        /** Takes over what the layout decided since: the trees come, and change until the ground there has its detail. */
        function updateLod() {
            const square = forestSquare(indexPos.x, indexPos.y);
            if (!square) return;
            if (square.coarseness === 0) removeLodProp(section);
            if (square.trees === trees && square.coarseness === coarseness) return;
            coarseness = square.coarseness;
            if (square.trees !== trees) {
                closeTrees();
                trees = square.trees;
                for (const tree of trees) {
                    const view = poolFetch('ForestTreeLodable');
                    view.call.openTree(tree);
                    views.push(view);
                }
            }
            lodUpdated(lod);
        }

        function openSection(index) {
            closeSection();
            indexPos.copy(index);
            coarseness = null;
            isActive = true;
            registerGroundLodCallback(indexPos, lodUpdated);
            addLodPropInTurns(section);
            updateLod();
        }

        this.call = {
            openSection:openSection,
            closeSection:closeSection,
            updateLod:updateLod
        }
    }
}

export { TerrainForestSection }
