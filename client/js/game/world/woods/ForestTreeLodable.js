import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {loadBatchGeometry} from "../../../application/utils/AssetUtils.js";
import {forestDoc, resolveTree} from "./ForestLayout.js";

const tempObj = new Object3D();

// Draws one tree of the forest (ForestLayout) while it is near enough: an instance of each of its components.
class ForestTreeLodable {
    constructor() {
        const view = this;
        const batchInstances = [];
        let tree = null;
        let lodLevel = 0;
        let batch = null;       // the geometry batch ...
        let batchName = null;   // ... and its document
        let waiting = false;    // for the tree's document

        function setLodLevel(level) {
            lodLevel = level;
            if (tree === null) return;
            if (lodLevel < tree.minLodLevel) hide();
            else show();
        }

        function show() {
            if (batchInstances.length !== 0) return;
            if (!resolveTree(tree)) {
                if (tree.stands === null) waitForDocument();
                return;
            }
            if (batchName !== tree.batch) {
                batch = null;
                batchName = tree.batch;
                const name = batchName;
                loadBatchGeometry(name, function(loaded) {
                    if (batchName !== name) return;
                    batch = loaded;
                    setLodLevel(lodLevel);
                });
                return;
            }
            if (batch === null) return;
            for (const part of tree.parts) batchInstances.push(batch.call.activateBatchInstance(part.geometry));
            updateParts();
        }

        function waitForDocument() {
            if (waiting) return;
            waiting = true;
            ThreeAPI.registerPrerenderCallback(retry);
        }

        function retry() {
            if (tree !== null && !forestDoc(tree.file)) return;
            waiting = false;
            ThreeAPI.unregisterPrerenderCallback(retry);
            setLodLevel(lodLevel);
        }

        /** Draws the components where they are now. */
        function updateParts() {
            for (let i = 0; i < batchInstances.length; i++) {
                const part = tree.parts[i];
                tempObj.position.copy(part.position);
                tempObj.quaternion.copy(part.quaternion);
                tempObj.scale.setScalar(tree.size);
                batchInstances[i].call.transformObj(tempObj);
            }
        }

        function hide() {
            while (batchInstances.length) batch.call.deactivateBatchInstance(batchInstances.pop());
        }

        function openTree(newTree) {
            tree = newTree;
            tree.view = view;
            lodLevel = 0;
        }

        function closeTree() {
            hide();
            if (tree !== null && tree.view === view) tree.view = null;
            tree = null;
        }

        this.call = {
            openTree:openTree,
            closeTree:closeTree,
            updateParts:updateParts,
            setLodLevel:setLodLevel
        }
    }
}

export { ForestTreeLodable }
