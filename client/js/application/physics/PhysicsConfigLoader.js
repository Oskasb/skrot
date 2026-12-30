import {loadDoc} from "../load/ConfigDocs.js";
import {applyPhysicsConfigDoc, physicsConfigDocIds} from "./PhysicsConfig.js";

let requested = false;

/**
 * Loads the physics config docs (PhysicsConfig.js). Called when the physics world is created and on physics updates;
 * the docs apply once the data index is there (the game and the tools make the world first).
 */
function requestPhysicsConfig() {
    if (requested) return;
    requested = true;
    for (const id of physicsConfigDocIds()) {
        loadDoc(id, function(data) {
            applyPhysicsConfigDoc(id, data);
        });
    }
}

export {
    requestPhysicsConfig
}
