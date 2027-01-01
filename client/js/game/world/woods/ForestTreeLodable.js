import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {loadBatchGeometry} from "../../../3d/three/assets/BatchGeometries.js";
import {LatestAsset} from "../../../application/load/LatestAsset.js";
import {addLodPropInTurns, removeLodProp} from "../lod/PropLodView.js";
import {lodLevelFor} from "../lod/PropLod.js";
import {forestDoc, resolveTree} from "./ForestLayout.js";
import {treePlanes} from "./TreePlanes.js";

const tempObj = new Object3D();
const ahead = tempObj.position.clone();

const HIDDEN = -1; // as the drawn version; else a level of PropLod: 0 its components, 1 a plane with its picture

// Draws one tree of the forest (ForestLayout) while it is near enough: an instance of each of its components, or a
// plane when it is small on screen. A tree that fell or broke is always drawn with its components.
class ForestTreeLodable {
    constructor() {
        const view = this;
        const batchInstances = [];
        let tree = null;
        let drawn = HIDDEN;
        let batch = null;       // the geometry batch of the tree
        let batchName = null;
        let planes = null;      // the TreePlanes of the tree ...
        let plane = null;       // ... and its own, while it is drawn so
        const treeBatch = new LatestAsset(loadBatchGeometry, (loaded) => { batch = loaded; });

        /** LOD level of the ground it stands on: the higher, the nearer. */
        function setLodLevel(level) {
            if (tree === null) return;
            if (level < tree.minLodLevel) {
                removeLodProp(view);
                setDrawn(HIDDEN);
            } else {
                addLodPropInTurns(view);
            }
        }

        /** Every few frames while it is near enough (PropLodView). */
        function updateLod(eye) {
            if (!resolveTree(tree)) {
                if (tree.stands === false) { // the ground does not suit it
                    removeLodProp(view);
                    setDrawn(HIDDEN);
                }
                return; // or its document is still loading
            }
            const lods = forestDoc(tree.file)['lods'];
            let level = 0;
            if (lods && !tree.parts.some((part) => part.broken)) {
                planes = treePlanes(lods[0].planes);
                const extent = planes.call.extentOf(tree.parts[0].geometry, tree.parts[1].geometry, tree.size);
                if (extent > 0) level = lodLevelFor(lods, eye.sizeAt(tree.position, extent), Math.max(drawn, 0));
            }
            if (level !== drawn) setDrawn(level);
        }

        function setDrawn(version) {
            if (version === 0 && !isBatchReady()) return; // what is drawn stays until then
            if (plane !== null) planes.call.remove(plane);
            plane = null;
            while (batchInstances.length) batch.call.deactivateBatchInstance(batchInstances.pop());
            drawn = version;
            if (version === 0) {
                for (const part of tree.parts) batchInstances.push(batch.call.activateBatchInstance(part.geometry));
                updateParts();
            } else if (version > 0) {
                ahead.set(0, 0, 1).applyQuaternion(tree.quaternion);
                plane = planes.call.add(tree.parts[0].geometry, tree.parts[1].geometry, tree.position, Math.atan2(ahead.x, ahead.z), tree.size);
            }
        }

        function isBatchReady() {
            if (batchName !== tree.batch) {
                batch = null;
                batchName = tree.batch;
                treeBatch.open(batchName);
            }
            return batch !== null;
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

        function openTree(newTree) {
            tree = newTree;
            tree.view = view;
        }

        function closeTree() {
            removeLodProp(view);
            setDrawn(HIDDEN);
            if (tree !== null && tree.view === view) tree.view = null;
            tree = null;
        }

        this.call = {
            openTree:openTree,
            closeTree:closeTree,
            updateLod:updateLod,
            updateParts:updateParts,
            setLodLevel:setLodLevel
        }
    }
}

export { ForestTreeLodable }
