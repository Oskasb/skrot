import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {LatestAsset} from "../../../application/load/LatestAsset.js";
import {initBatchedShape} from "./BatchedShape.js";
import {bodyForObj3dByParams, bodyTransformToObj3d, getBodyPointer, registerBodyActivationCB} from "../../../application/utils/PhysicsUtils.js";
import {Box3, Vector3} from "three";
import {blastDamage, findStruck, hitpointsOf, impactShare} from "./ShapeDamage.js";
import {preloadDebris, showDebris} from "./ShapeDebris.js";
import {stopWatchingHits, watchHits} from "../../pieces/weapons/WeaponHits.js";
import {
    activatePhysicsProbe,
    physIndexForPos,
    registerPhysicsGridCallback,
    unregisterPhysicsGridCallback
} from "../../../application/physics/PhysicsLodGrid.js";
import {Vector2} from "../../../../../libs/three/math/Vector2.js";
import "../../../application/event/evt.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

// A shape of a structure: drawn, and with a body while something is near. It stands still until it is hit or loses what it
// rests on; then it alone is simulated, until it comes to rest. Hits, blasts and falls take hitpoints (ShapeDamage), a fall
// also those of what it ends on; with none left it breaks: it turns into dust and chunks (ShapeDebris) and is out of the simulation.

const MOVED = [0.05, 0.02];     // m, rad from where it was built: less is only its body settling
const OUT_OF_PLACE = [0.5, 0.1]; // the same: more shows from afar, so a simpler version does not fit (PropLod)
const GIVES_WAY = [0.05, 0.02]; // the same: what rests on it starts to move too
const TOUCHING = 0.2;           // m between shapes that rest on each other, at most
const FALL_SECONDS = 45;        // at most, for one that does not come to rest
const BLAST_SPEED = 0.015;      // m/s for each unit of a blast's impulse, where it starts
const BLAST_VOLUME = 1000;      // m3: bigger shapes get less of it
const BLAST_WAKES = 0.35;       // of a blast's strength at its middle: less than this moves nothing
const BLAST_LIFT = 0.35;        // of the push that goes up
const SEA_FLOOR = -30;          // m: where sunken ones stop

const TIPS_LATE = 5;            // one that falls with its building turns over near the ground: the higher, the nearer

const withBody = new Set();     // the shapes that have a body now and can come loose
const push = new Vector3();
const pushedAt = new Vector3();
const center = new Vector3();
const near = new Box3();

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
            startTime:0,        // when it last came loose
            broken:false,
            fall:null,          // {rest, breaks, from, turnedFrom} while the building collapses (BuildingCollapse)
            hitpoints:Infinity, // when whole
            carries:false,      // what rests on it has not been told that it moves
            speed:0             // m/s, last frame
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
            measureBox();
            physIndexForPos(obj3d.position, info.physIndexPos)
            info.hitpoints = Infinity;
            info.fall = null;
            info.broken = state.isBroken(key);
            if (info.broken) return parent.call.noteDisturbed(struct, true);
            parent.call.noteDisturbed(struct, pose !== null && (pose.falling || isPast(OUT_OF_PLACE)));
            shapeDocument.open(fileName);
        }

        function measureBox() {
            obj3d.updateMatrix();
            info.box.min.set(-0.5, -0.5, -0.5);
            info.box.max.set(0.5, 0.5, 0.5);
            info.box.applyMatrix4(obj3d.matrix);
        }

        function isPast([distance, angle]) {
            return obj3d.position.distanceTo(home.position) > distance || obj3d.quaternion.angleTo(home.quaternion) > angle;
        }

        /** Each frame while its body moves. */
        function update() {
            bodyTransformToObj3d(info.body, obj3d);
            const velocity = info.body.getLinearVelocity();
            const speed = Math.hypot(velocity.x(), velocity.y(), velocity.z());
            const impact = impactShare(info.speed - speed);
            info.speed = speed;
            if (impact > 0) {
                strike(impact * info.hitpoints);
                if (damage(impact * info.hitpoints)) return;
            }
            if (info.visual) info.visual.applyTransformObj3d(obj3d);
            info.state.store(info.key, obj3d, true);
            activatePhysicsProbe(obj3d.position); // the ground and what else it falls on

            if (info.carries && isPast(GIVES_WAY)) {
                info.carries = false;
                info.parent.info.building.call.loseSupport(info.box); // where it was
            }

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
            info.carries = true;
            info.speed = 0;
            info.parent.call.noteDisturbed(struct, true);
            AmmoAPI.requestBodyActivation(info.body);
            registerPrerenderCallback(update);
        }

        function deactivatePhysicsSimulation() {
            info.dynamicActive = false;
            unregisterPrerenderCallback(update);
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
            measureBox();
            info.parent.call.noteDisturbed(struct, isPast(OUT_OF_PLACE));

            unregisterPhysicsGridCallback(info.physIndexPos, physicsActivationCB)
            physIndexForPos(obj3d.position, info.physIndexPos)
            activatePhysics();
            if (info.deactivating) detachBody();
        }

        /** Something hit it, or is about to: it can move until it is at rest. */
        function wake() {
            if (info.broken || info.fall !== null || info.dynamicMass === 0) return;
            info.activationTime = getFrame().gameTime;
            if (info.body !== null) {
                activatePhysicsSimulation();
            } else { // as soon as it has a body
                info.state.store(info.key, obj3d, true);
                activatePhysicsProbe(obj3d.position);
            }
        }

        /** What was in box gave way. It matters to what touched it and is higher up. */
        function loseSupport(box) {
            if (info.broken || info.fall !== null || info.dynamicActive || info.dynamicMass === 0) return;
            if (!near.copy(box).expandByScalar(TOUCHING).intersectsBox(info.box)) return;
            if (info.box.getCenter(center).y > near.getCenter(pushedAt).y) wake();
        }

        /** Takes hitpoints; returns whether that broke it. */
        function damage(hitpoints) {
            if (info.broken || info.fall !== null || info.hitpoints === Infinity) return false;
            if (info.state.damage(info.key, hitpoints) < info.hitpoints) return false;
            breakUp();
            return true;
        }

        /** It fell on something: that takes as much as the shape itself, each its part if it is several. */
        function strike(hitpoints) {
            obj3d.updateMatrix();
            near.min.set(-0.5, -0.5, -0.5);
            near.max.set(0.5, 0.5, 0.5);
            near.applyMatrix4(obj3d.matrix).expandByScalar(TOUCHING);
            const struck = findStruck(near, struct, withBody);
            for (const shape of struck) shape.call.damage(hitpoints / struck.length);
        }

        function breakUp() {
            info.broken = true;
            deactivatePhysics();
            shapeDocument.close();
            physicalDocument.close();
            info.activating = false;
            info.deactivating = false;
            deactivateVisualStructure();
            info.state.breakShape(info.key);
            info.parent.call.noteDisturbed(struct, true);
            showDebris(obj3d);
            info.parent.info.building.call.noteBroken();
            info.parent.info.building.call.loseSupport(info.box);
        }

        /** The building collapses: the shape leaves the physics, and belongs where it will lie. */
        function startFall(fall) {
            deactivatePhysics();
            info.activating = false;
            info.deactivating = false;
            info.fall = fall;
            if (fall.breaks) info.state.breakShape(info.key);
            else info.state.store(info.key, fall.rest, false);
            info.parent.call.noteDisturbed(struct, true);
        }

        /** share: of its way down, 0 to 1. */
        function showFall(share) {
            const {rest, breaks, from, turnedFrom} = info.fall;
            obj3d.position.lerpVectors(from, rest.position, share);
            obj3d.quaternion.slerpQuaternions(turnedFrom, rest.quaternion, share ** TIPS_LATE);
            if (info.visual) info.visual.applyTransformObj3d(obj3d);
            if (share < 1) return;
            info.fall = null;
            if (breaks) {
                info.broken = true;
                shapeDocument.close();
                physicalDocument.close();
                deactivateVisualStructure();
                showDebris(obj3d);
                return;
            }
            measureBox();
            physIndexForPos(obj3d.position, info.physIndexPos);
            activatePhysics();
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
                withBody.add(struct);
                preloadDebris();
                AmmoAPI.requestBodyDeactivation(info.body);
                registerBodyActivationCB(getBodyPointer(info.body), wake)
                watchHits(getBodyPointer(info.body), damage);
                const pose = info.state.poseOf(info.key);
                if (pose && pose.falling) {
                    info.activationTime = getFrame().gameTime;
                    activatePhysicsSimulation();
                }
            }
        }

        /** An explosion (Weapon option blast): damages the shape, and throws it away if that does not break it. */
        function blast(burst, {radius, impulse}) {
            info.box.clampPoint(burst, pushedAt);
            const strength = 1 - pushedAt.distanceTo(burst) / radius;
            if (strength <= 0 || damage(blastDamage(strength, impulse)) || strength < BLAST_WAKES) return;
            wake();
            if (!info.dynamicActive) return;
            const size = obj3d.scale.x * obj3d.scale.y * obj3d.scale.z;
            const speed = impulse * BLAST_SPEED * strength * Math.min(1, Math.cbrt(BLAST_VOLUME / size));
            push.subVectors(obj3d.position, burst).normalize();
            push.y += BLAST_LIFT;
            push.multiplyScalar(speed * info.dynamicMass);
            pushedAt.sub(obj3d.position).multiplyScalar(0.5);
            AmmoAPI.applyForceAtPointToBody(push, pushedAt, info.body);
        }

        function detachBody() {

            if (info.dynamicActive === false) {
                withBody.delete(struct);
                info.deactivating = false;
                if (info.body !== null) {
                    stopWatchingHits(getBodyPointer(info.body));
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
                        bodyForObj3dByParams(obj3d, bodyParams, attachBody)
                    }
                }
            } else {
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
            if (info.broken) return;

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
            if (info.dynamicMass > 0) info.hitpoints = hitpointsOf(obj3d.scale, info.json['hitpoints']);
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
            blast:blast,
            activateVisualStructure:activateVisualStructure,
            deactivateVisualStructure:deactivateVisualStructure,
            loseSupport:loseSupport,
            damage:damage,
            startFall:startFall,
            showFall:showFall,
            init:init
        }

    }

    removeShape() {
        this.call.close();
        this.info.activating = false;
        this.info.deactivating = false;
        this.info.parent = null;
        this.info.state = null;
        this.info.fall = null;
        this.info.activationTime = 0;
        this.info.dynamicMass = 0;
        this.info.json = null; // a reused shape must not show the previous shape before its own data arrives
        poolReturn(this);
    }

    getPos() {
        return this.info.pos;
    }

}



/** An explosion near buildings; those it breaks leave the set meanwhile. Only where their bodies are in the physics: what explodes has probed there. */
function blastBuildings(burst, blast) {
    for (const struct of withBody) struct.call.blast(burst, blast);
}

/** A shape of a structure; key: its own in the building's state. */
function createStructureShape(fileName, trxObj, parent, state, key) {
    const struct = poolFetch('StructureShape')
    struct.call.init(fileName, trxObj, parent, state, key);
    return struct;
}

export {
    StructureShape,
    blastBuildings,
    createStructureShape
}