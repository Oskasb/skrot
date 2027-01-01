// The point the camera looks around: PlayerCamera.js moves it, the maps and the detail levels read it. Made by
// initThreeScene (ThreeAPI.js), read through getCameraCursor() (ThreeContext.js).

import {Vector3} from "../../../../libs/three/Three.Core.js";

class CameraSpatialCursor {
    constructor() {
        this.pos = new Vector3();
    }

    /** The vector itself, not a copy. */
    getPos() {
        return this.pos;
    }
}

export { CameraSpatialCursor }
