import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {LatestAsset} from "../../../application/load/LatestAsset.js";
import {initBatchedShape} from "./BatchedShape.js";
import {bodyForObj3dByParams, bodyTransformToObj3d, getBodyPointer, registerBodyActivationCB} from "../../../application/utils/PhysicsUtils.js";
import {Box3} from "three";
import {
    activatePhysicsProbe,
    physIndexForPos,
    registerPhysicsGridCallback,
    unregisterPhysicsGridCallback
} from "../../../application/physics/PhysicsLodGrid.js";
import {Vector2} from "../../../../../libs/three/math/Vector2.js";
import "../../../application/event/evt.js";
import {debugDrawToPos} from "../../../application/utils/DebugUtils.js";
import {getFrame} from "../../../application/utils/DataUtils.js";

const MOVED = [0.05, 0.02];     // m, rad from where it was built: less is only its body settling
const OUT_OF_PLACE = [0.5, 0.1]; // the same: more shows from afar, so a simpler version does not fit (PropLod)
const FALL_SECONDS = 45;        // at most, for one that does not come to rest
const SEA_FLOOR = -30;          // m: where sunken ones stop

class StructureShape{
    constructor() {

        const struct = this;
        const home = new Object3D(); // where it was built

        const obj3d = new Object3D();

        const info = {
            obj3d:obj3d,
            physIndexPos:new Vector2(),
            pos:obj3d.position,
            box:new Box3(),
            visual:null,
            body:null,
            dynamicMass:0,
            activating:false,
            deactivating:false,
            dynamicActive:false,
            json:null,
            visualPending:false, // the visual was asked for before the shape's data arrived
            parent:null,
            state:null,         // BuildingState, and the shape's key in it
            key:null,
            activationTime:0,   // when something last hit it
            startTime:0         // when it last came loose
        }

        const bodyParams = {}
        this.info = info;
        const shapeDocument = new LatestAsset(jsonAsset, setJson);
        const physicalDocument = new LatestAsset(jsonAsset, setPhysical);

        /** Places the shape: where it was built, or where the physics left it (BuildingState). */
        function init(fileName, trxObj, parent, state, key) {
            info.parent = parent;
            info.state = state;
            info.key = key;
            home.position.copy(trxObj.position);
            home.quaternion.copy(trxObj.quaternion);
            obj3d.scale.copy(trxObj.scale)
            const pose = state.poseOf(key);
            obj3d.position.copy((pose || home).position);
            obj3d.quaternion.copy((pose || home).quaternion);
            info.box.setFromCenterAndSize(obj3d.position, obj3d.scale)
            physIndexForPos(obj3d.position, info.physIndexPos)
            parent.call.noteDisturbed(struct, pose !== null && (pose.falling || isPast(OUT_OF_PLACE)));
            shapeDocument.open(fileName);
        }

        function isPast([distance, angle]) {
            return obj3d.position.distanceTo(home.position) > distance || obj3d.quaternion.angleTo(home.quaternion) > angle;
        }

        /** Each frame while its body moves. */
        function update() {
            bodyTransformToObj3d(info.body, obj3d);
            if (info.visual) info.visual.applyTransformObj3d(obj3d);
            info.state.store(info.key, obj3d, true);
            activatePhysicsProbe(obj3d.position); // the ground and what else it falls on

            const now = getFrame().gameTime;
            if (now - info.activationTime > 5 && AmmoAPI.testBodyRelaxing(info.body)) {
                settle();
            } else if (now - info.startTime > FALL_SECONDS || obj3d.position.y < SEA_FLOOR) {
                settle();
                detachBody(); // still moving: a new body, made by the physics grid, is at rest
            }
        }

        function activatePhysicsSimulation() {
            if (bodyParams.mass === 0 || info.body === null || info.dynamicActive) return;
            info.dynamicActive = true;
            info.startTime = getFrame().gameTime;
            info.parent.call.noteDisturbed(struct, true);
            AmmoAPI.requestBodyActivation(info.body);
            ThreeAPI.registerPrerenderCallback(update);
        }

        function deactivatePhysicsSimulation() {
            info.dynamicActive = false;
            ThreeAPI.unregisterPrerenderCallback(update);
            if (info.body !== null) {
                AmmoAPI.requestBodyDeactivation(info.body);
            }
        }

        /** It has come to rest, and stays where it is. */
        function settle() {
            deactivatePhysicsSimulation();
            if (isPast(MOVED)) {
                info.state.store(info.key, obj3d, false);
            } else {
                info.state.forget(info.key);
                obj3d.position.copy(home.position);
                obj3d.quaternion.copy(home.quaternion);
                if (info.visual) info.visual.applyTransformObj3d(obj3d);
            }
            info.box.setFromCenterAndSize(obj3d.position, obj3d.scale)
            info.parent.call.noteDisturbed(struct, isPast(OUT_OF_PLACE));

            unregisterPhysicsGridCallback(info.physIndexPos, physicsActivationCB)
            physIndexForPos(obj3d.position, info.physIndexPos)
            activatePhysics();
            if (info.deactivating) detachBody();
        }

        function notifyDynamicActivation() {
            info.activationTime = getFrame().gameTime;
            if (info.dynamicActive === false) {
                info.parent.info.building.call.wakePhysics();
            }
        }

        function attachBody(body) {
            if (info.activating === false) {
                AmmoAPI.excludeBody(body); // the shape was removed while its geometry loaded
                return;
            }
            if (info.body !== null) {
                if (info.body !== body) {
                    AmmoAPI.excludeBody(info.body);
                }
            }
            info.body = body
            info.activating = false;

            if (bodyParams.mass !== 0) {
                AmmoAPI.requestBodyDeactivation(info.body);
                registerBodyActivationCB(getBodyPointer(info.body), notifyDynamicActivation)
                const pose = info.state.poseOf(info.key);
                if (pose && pose.falling) {
                    info.activationTime = getFrame().gameTime;
                    activatePhysicsSimulation();
                }
            }
        }

        function detachBody() {

            if (info.dynamicActive === false) {
                info.deactivating = false;
                if (info.body !== null) {
                    AmmoAPI.excludeBody(info.body);
                    info.body = null;
                }
            } else {
                info.deactivating = true;
            }

        }

        function physicsActivationCB(value) {
            if (value !== 0) {
                info.deactivating = false;
                if (info.body === null) {
                    if (info.activating === false) {
                        info.activating = true;
                    //    debugDrawToPos(obj3d.position, 'GREEN')
                        bodyForObj3dByParams(obj3d, bodyParams, attachBody)
                    }
                }
            } else {
             //   debugDrawToPos(obj3d.position, 'RED')
                detachBody()
            }
        }

        function activatePhysics() {
            registerPhysicsGridCallback(info.physIndexPos, physicsActivationCB)
        }

        function deactivatePhysics() {
            deactivatePhysicsSimulation()
            detachBody();
            unregisterPhysicsGridCallback(info.physIndexPos, physicsActivationCB)
        }

        function activateVisualStructure() {

            if (info.visual !== null) {
                console.log("Visual not null", info)
                return;
            }

            // The shape's data loads asynchronously (jsonAsset): show it once it arrives (setJson).
            if (info.json === null) {
                info.visualPending = true;
                return;
            }

            const batched = info.json['batched'];
            if (typeof (batched) === 'string') {
                info.visual = initBatchedShape(batched, obj3d)
            }
        }

        function deactivateVisualStructure() {
            info.visualPending = false;
            if (info.visual !== null) {
                info.visual.call.closeShape();
                info.visual = null;
            }
        }

        function setPhysical(cfg) {
            const volume = obj3d.scale.x*obj3d.scale.y*obj3d.scale.z;
            bodyParams.shape = cfg['shape'];
            info.dynamicMass = cfg['mass']*volume;
            bodyParams.mass = info.dynamicMass;
            bodyParams.friction = cfg['friction'];
            // Optional material of the physical shape doc (unset: the physics_world body defaults).
            bodyParams.restitution = cfg['restitution'];
            bodyParams.damping = cfg['damping'];
            bodyParams.angular_damping = cfg['angular_damping'];
            bodyParams.scale = cfg['scale'];
            bodyParams.assetId = cfg['asset'] || null;
            bodyParams.convex = cfg['convex'] || false;
            bodyParams.children = false;
            activatePhysics()
        }

        function setJson(jsn) {

            info.json = jsn;
            if (info.visualPending) {
                info.visualPending = false;
                activateVisualStructure();
            }
            const physicalId = jsn['physical'];

            if (typeof (physicalId) === 'string') {
                physicalDocument.open(physicalId);

            }

        }

        function close() {
            shapeDocument.close();
            physicalDocument.close();
            deactivateVisualStructure();
            deactivatePhysics();
        }

        this.call = {
            close:close,
            activateVisualStructure:activateVisualStructure,
            deactivateVisualStructure:deactivateVisualStructure,
            activatePhysicsSimulation:activatePhysicsSimulation,
            init:init
        }

    }

    removeShape() {
        this.call.close();
        this.info.activating = false;
        this.info.deactivating = false;
        this.info.parent = null;
        this.info.state = null;
        this.info.activationTime = 0;
        this.info.json = null; // a reused shape must not show the previous shape before its own data arrives
        poolReturn(this);
    }

    getPos() {
        return this.info.pos;
    }

}



/** A shape of a structure; key: its own in the building's state. */
function createStructureShape(fileName, trxObj, parent, state, key) {
    const struct = poolFetch('StructureShape')
    struct.call.init(fileName, trxObj, parent, state, key);
    return struct;
}

export {
    StructureShape,
    createStructureShape
}