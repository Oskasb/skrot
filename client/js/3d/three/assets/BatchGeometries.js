import {waitInScope} from "../../../application/load/LoadTracker.js";
import {AssetBatchGeometry} from "./AssetBatchGeometry.js";

const loadedBatches = {};

/** callback(batch): the batch all instances of the document's models are drawn with, each time it is (re)built. */
function loadBatchGeometry(fileName, callback) {
    if (!loadedBatches[fileName]) {
        loadedBatches[fileName] = new AssetBatchGeometry(fileName);
    }
    loadedBatches[fileName].call.subscribe(waitInScope('batch ' + fileName, callback));
}

export {loadBatchGeometry}
