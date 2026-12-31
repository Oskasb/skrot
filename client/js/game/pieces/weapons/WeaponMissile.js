import {Euler, Matrix4, Object3D, Quaternion, Vector3} from "three";
import {jsonAsset, loadAssetModel} from "../../../application/utils/AssetUtils.js";
import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {transformBody} from "../../../application/utils/PhysicsUtils.js";
import {rackFor} from "./MissileRack.js";
import {missileImpact} from "./MissileImpact.js";
import {preloadWorldEffects} from "../../../3d/three/assets/WorldEffect.js";
import {activePieces} from "../ActivePieces.js";
import {COLLISION_FLAGS} from "../../../application/physics/AmmoConstants.js";

// A missile on a hardpoint (Weapon attachment "WeaponMissile"). While loaded the missile is only its model, a child of
// the carrier's visual at the hardpoint's place (so the scene graph moves it with the carrier, in step with it in
// every frame): no physics body, no flight model. On release the missile piece (options.piece, e.g.
// controllable_aim54) is spawned at the hardpoint with the hardpoint's orientation and velocity and flies on its own,
// motor lit for options.burn seconds; it collides with nothing for options.release seconds, clear of the carrier, and
// is removed from the world options.lifetime seconds after release. These times are physics time (summed in a physics
// step callback), so a paused or slowed simulation holds them too. The model on the hardpoint goes once the spawned
// missile is there.
//
// The hardpoints of a piece with the same missile form a rack (MissileRack): one press, one missile, in the order of
// the piece's hardpoints; or all of them in a stream (options.salvo), and loaded again once empty (options.rearm).
//
// With options.hit_fx the missile explodes on what it hits (MissileImpact), armed after options.release seconds.
// options.carried false: in a bay, not drawn on the hardpoint.

const CF_NO_CONTACT_RESPONSE = COLLISION_FLAGS.CF_NO_CONTACT_RESPONSE;
const euler = new Euler();
const tempObj = new Object3D();
const pointMatrix = new Matrix4();
const localMatrix = new Matrix4();
const unitScale = new Vector3(1, 1, 1);
const turn = new Quaternion();
const bodyQuat = new Quaternion();
const bodyPos = new Vector3();

function setContactResponse(body, on) {
    if (!body) return;
    const flags = body.getCollisionFlags();
    body.setCollisionFlags(on ? (flags & ~CF_NO_CONTACT_RESPONSE) : (flags | CF_NO_CONTACT_RESPONSE));
}

/**
 * Moves a transform given on the carrier's drawn model to the same place on its physics body. The body is up to a frame
 * ahead (metres, at speed), and a missile placed on the drawn model would jump back by that.
 */
function toLiveBody(carrier, obj3d) {
    const drawn = carrier.getObj3d();
    const transform = carrier.getAmmoBody().getWorldTransform();
    const origin = transform.getOrigin();
    const rotation = transform.getRotation();
    turn.copy(drawn.quaternion).invert().premultiply(bodyQuat.set(rotation.x(), rotation.y(), rotation.z(), rotation.w()));
    obj3d.position.sub(drawn.position).applyQuaternion(turn);
    obj3d.position.add(bodyPos.set(origin.x(), origin.y(), origin.z()));
    obj3d.quaternion.premultiply(turn);
}

/** The hardpoint's velocity as it is (PhysicsUtils' setBodyVelocity doubles it, for the catapult). */
function setVelocity(body, vel) {
    const linear = body.getLinearVelocity();
    linear.setValue(vel.x, vel.y, vel.z);
    body.activate();
    body.setLinearVelocity(linear);
}

class WeaponMissile {
    constructor() {

        const info = {
            point: null,
            carrier: null,
            piece: null,
            visual: null,
            state: 'empty', // empty, loading, loaded
            carried: true,
            hitFx: null,
            noseLength: 0,
            triggerActive: false,
            release: 0.6,
            burn: 30,
            lifetime: 60
        };

        /**
         * Places the carried model at the hardpoint, in the carrier visual's local space: the inverse of the carrier's
         * world matrix (which carries the model's scale) times the hardpoint's world transform.
         */
        function mountVisual(visual) {
            const carrierObj3d = info.carrier.getObj3d();
            info.point.getTransformWS(tempObj);
            carrierObj3d.updateWorldMatrix(true, false);
            pointMatrix.compose(tempObj.position, tempObj.quaternion, unitScale);
            localMatrix.copy(carrierObj3d.matrixWorld).invert().multiply(pointMatrix);
            localMatrix.decompose(visual.position, visual.quaternion, visual.scale);
            carrierObj3d.add(visual);
        }

        function removeVisual(visual) {
            visual.removeFromParent();
        }

        /** Shows the missile's model on the hardpoint (the model named by the missile piece's vehicle). */
        function load() {
            if (info.state !== 'empty') return;
            info.state = 'loading';
            jsonAsset(info.piece, function(piece) {
                jsonAsset(piece.controllable, function(vehicle) {
                    jsonAsset(vehicle.physical, function(physical) {
                        info.noseLength = physical.shapes[0].scale[2] / 2 + 0.05;
                    });
                    if (!info.carried) {
                        if (info.state === 'loading') info.state = 'loaded';
                        return;
                    }
                    const visual = new Object3D();
                    loadAssetModel(vehicle.model, function(modelObj3d) {
                        if (info.state !== 'loading') return; // set up again meanwhile
                        info.visual = modelObj3d;
                        mountVisual(modelObj3d);
                        info.state = 'loaded';
                    }, visual);
                });
            });
        }

        /** The hardpoint is set up again: takes the carried model off. */
        function unload() {
            info.state = 'empty';
            if (info.visual) removeVisual(info.visual);
            info.visual = null;
        }

        function launch() {
            info.state = 'empty';
            const visual = info.visual;
            const point = info.point;
            point.getTransformWS(tempObj);
            euler.setFromQuaternion(tempObj.quaternion, 'XYZ');
            const missile = poolFetch('ControllablePiece');
            missile.initControllable(info.piece, function(flying) {
                // The physics body comes after the piece: wait for it, then place it and move it with the hardpoint
                // as it is now (it moved on while the missile loaded).
                const placed = function() {
                    if (!activePieces.includes(info.carrier)) { flying.closeControllablePiece(); return; }
                    const body = flying.getAmmoBody();
                    if (!body) { requestAnimationFrame(placed); return; }
                    point.getTransformWS(tempObj);
                    const drawnPos = tempObj.position.clone();
                    const drawnQuat = tempObj.quaternion.clone();
                    toLiveBody(info.carrier, tempObj);
                    transformBody(tempObj, body);
                    // The drawn model too: it follows the body only from the next step on.
                    const flyingObj3d = flying.getObj3d();
                    flyingObj3d.position.copy(drawnPos);
                    flyingObj3d.quaternion.copy(drawnQuat);
                    setVelocity(body, point.getVel());
                    setContactResponse(body, false);
                    released(flying);
                };
                placed();
            }, [tempObj.position.x, tempObj.position.y, tempObj.position.z], [euler.x, euler.y, euler.z]);

            function released(flying) {
                flying.addToScene();
                if (visual) removeVisual(visual);
                if (info.visual === visual) info.visual = null;
                const motor = !!flying.inputs['INPUT_POWER']; // a bomb has none
                if (motor) flying.setInputTargetState('INPUT_POWER', 1);
                const release = info.release;
                const burn = info.burn;
                const lifetime = info.lifetime;
                const hitFx = info.hitFx;
                const noseLength = info.noseLength;
                let age = 0;
                let colliding = false;
                let burning = true;
                function flightStep(stepTime) {
                    if (flying.closed) {
                        AmmoAPI.unregisterPhysicsStepCallback(flightStep);
                        return;
                    }
                    age += stepTime;
                    if (!colliding && age >= release) {
                        colliding = true;
                        setContactResponse(flying.getAmmoBody(), true);
                    }
                    if (burning && age >= burn) {
                        burning = false;
                        if (motor) flying.setInputTargetState('INPUT_POWER', 0);
                    }
                    const hit = colliding && hitFx !== null && missileImpact(flying, noseLength, hitFx, stepTime);
                    if (hit || age >= lifetime) {
                        AmmoAPI.unregisterPhysicsStepCallback(flightStep);
                        flying.closeControllablePiece();
                    }
                }
                AmmoAPI.registerPhysicsStepCallback(flightStep);
            }
        }

        function applyHardpointOptions(dynPoint, opts, carrier) {
            info.point = dynPoint;
            info.carrier = carrier;
            info.piece = opts.piece;
            info.release = opts.release ?? 0.6;
            info.burn = opts.burn ?? 30;
            info.lifetime = opts.lifetime ?? 60;
            info.carried = opts.carried !== false;
            info.hitFx = opts.hit_fx || null;
            preloadWorldEffects(info.hitFx);
            info.rack = rackFor(carrier, opts);
            info.rack.addSlot({
                id: dynPoint.id,
                isLoaded: () => info.state === 'loaded',
                isEmpty: () => info.state === 'empty',
                load: load,
                unload: unload,
                launch: launch
            });
            load();
        }

        function onAttachmentStateChange(value) {
            const pressed = value >= 1;
            if (pressed && !info.triggerActive && info.rack) info.rack.press(getFrame().frame);
            info.triggerActive = pressed;
        }

        this.call = {
            applyHardpointOptions: applyHardpointOptions,
            onAttachmentStateChange: onAttachmentStateChange
        };
    }
}

export { WeaponMissile };
