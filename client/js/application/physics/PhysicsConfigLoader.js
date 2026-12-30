import {getConfigs} from "../utils/DataUtils.js";
import {jsonAsset} from "../utils/AssetUtils.js";
import {applyPhysicsConfigDoc, physicsConfigDocIds} from "./PhysicsConfig.js";

/** True when the data index has an entry for the doc. jsonAsset of an unindexed doc would throw. */
function isDocIndexed(id) {
    const configs = getConfigs();
    return !!(configs && configs.files && configs.files['json'] && configs.files['json'][id]);
}

/**
 * Subscribes apply to a doc by id (jsonAsset: called on load and on every reload) when the doc is indexed; warns
 * and returns false when it is not, and the caller keeps its code defaults.
 */
function loadConfigDoc(id, apply) {
    if (!isDocIndexed(id)) {
        console.warn(`Config doc ${id} is not in the data index: using the code defaults`);
        return false;
    }
    jsonAsset(id, apply);
    return true;
}

let requested = false;

/**
 * Loads the physics config docs (PhysicsConfig.js) once the data index is there. Called when the physics world is
 * created and on every physics update until the index has loaded: the game and the tools make the world first.
 */
function requestPhysicsConfig() {
    if (requested || !getConfigs()) return;
    requested = true;
    const ids = physicsConfigDocIds();
    for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        loadConfigDoc(id, function(data) {
            applyPhysicsConfigDoc(id, data);
        });
    }
}

export {
    isDocIndexed,
    loadConfigDoc,
    requestPhysicsConfig
}
