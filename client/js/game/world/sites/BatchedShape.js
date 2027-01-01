import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {jsonAsset, loadBatchGeometry} from "../../../application/utils/AssetUtils.js";
import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {bodyTransformToObj3d} from "../../../application/utils/PhysicsUtils.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {evt} from "../../../application/event/evt.js";

class BatchedShape {
    constructor() {
        const batchedShape = this;
        const obj3d = new Object3D();
        let assetBatchGeometry = null; // the one its instance is in
        let json = null;
        let fileName = null;    // the document shown; null: in the pool
        const batchInstances = [];

        // Shapes are pooled, and a document or batch can arrive after its shape was closed or reused for another one.
        // So each is listened to once, and only what the shape shows now is acted on.
        const documents = new Map(); // file name -> its latest data, null until it arrives
        const batches = new Map();   // the same for batch geometries

        function removeInstances() {
            while (batchInstances.length) {
                assetBatchGeometry.call.deactivateBatchInstance(batchInstances.pop());
            }
        }

        function latest(known, name, load, onArrived) {
            if (known.has(name)) {
                if (known.get(name) !== null) onArrived();
                return;
            }
            known.set(name, null);
            load(name, (data) => {
                known.set(name, data);
                onArrived();
            });
        }

        function showInstance(batchName) {
            if (fileName === null || json === null || json.batch !== batchName) return;
            removeInstances();
            assetBatchGeometry = batches.get(batchName);
            const modelInstance = assetBatchGeometry.call.activateBatchInstance(json['model']);
            modelInstance.call.transformObj(obj3d);
            batchInstances.push(modelInstance);
        }

        function showDocument(name) {
            if (fileName !== name) return;
            removeInstances();
            json = documents.get(name);
            const batchName = json.batch;
            latest(batches, batchName, loadBatchGeometry, () => showInstance(batchName));
        }

        function init(fName, trxObj3d) {
            fileName = fName;
            json = null;
            obj3d.position.copy(trxObj3d.position);
            obj3d.quaternion.copy(trxObj3d.quaternion);
            obj3d.scale.copy(trxObj3d.scale)
            latest(documents, fName, jsonAsset, () => showDocument(fName));
        }

        function closeShape() {
            fileName = null;
            json = null;
            removeInstances();
            poolReturn(batchedShape);
        }

        function getObj3d() {
            return obj3d;
        }

        function applyTrx(trxObj) {
            obj3d.position.copy(trxObj.position);
            obj3d.quaternion.copy(trxObj.quaternion);
            obj3d.scale.copy(trxObj.scale)

            for (let i = 0; i < batchInstances.length; i++) {
                batchInstances[i].call.transformObj(obj3d);
            }
        }

        function stickToBody(body) {
            bodyTransformToObj3d(body, obj3d);
        //    evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos:obj3d.position, size: 3, color:'YELLOW'})
            for (let i = 0; i < batchInstances.length; i++) {
                batchInstances[i].call.transformObj(obj3d);
            }
        }

        this.call = {
            init:init,
            closeShape:closeShape,
            stickToBody:stickToBody,
            getObj3d:getObj3d,
            applyTrx:applyTrx
        }
    }

    getPos() {
        return this.call.getObj3d().position;
    }

    applyTransformObj3d(obj3d) {
        this.call.applyTrx(obj3d)
    }

}

function initBatchedShape(fileName, trxObj3d) {
    let bShape = poolFetch('BatchedShape');
    bShape.call.init(fileName, trxObj3d);
    return bShape;
}

export {
    BatchedShape,
    initBatchedShape
}