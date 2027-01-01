import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {MATH} from "../../../application/MATH.js";
import {inheritAsParent} from "../../../application/utils/ModelUtils.js";
import {initBatchedShape} from "../sites/BatchedShape.js";

const tempObj3d = new Object3D();

/** Draws the shapes of a prop's simpler version (PropLod) placed under its Object3D: they have no physics. */
class ProxyShapes {
    constructor() {
        this.drawn = [];
    }

    show(shapes, parent) {
        this.hide();
        for (const shape of shapes) {
            MATH.obj3dFromConfig(tempObj3d, shape);
            inheritAsParent(tempObj3d, parent);
            this.drawn.push(initBatchedShape(shape.batched, tempObj3d));
        }
    }

    hide() {
        while (this.drawn.length) this.drawn.pop().call.closeShape();
    }
}

export { ProxyShapes };
