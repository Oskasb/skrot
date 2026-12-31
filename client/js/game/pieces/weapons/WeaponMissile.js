import {Euler, Matrix4, Object3D, Quaternion, Vector3} from "three";
import {jsonAsset, loadAssetModel} from "../../../application/utils/AssetUtils.js";
import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {transformBody} from "../../../application/utils/PhysicsUtils.js";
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
// The hardpoints of a piece form its missile rack: a trigger press goes to every missile hardpoint in the same frame,
// and only the first one still loaded (in the order the trigger lists them) releases its missile. One press, one
// missile.

const CF_NO_CONTACT_RESPONSE = COLLISION_FLAGS.CF_NO_CONTACT_RESPONSE;
const euler = new Euler();
const tempObj = new Object3D();
const pointMatrix = new Matrix4();
const localMatrix = new Matrix4();
const unitScale = new Vector3(1, 1, 1);
const turn = new Quaternion();
const bodyQuat = new Quaternion();
const bodyPos = new Vector3();

function rackOf(piece) {
    if (!piece.missileRack) piece.missileRack = { pressFrame: -1, released: false };
    return piece.missileRack;
}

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
            loaded: false,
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
            jsonAsset(info.piece, function(piece) {
                jsonAsset(piece.controllable, function(vehicle) {
                    const visual = new Object3D();
                    loadAssetModel(vehicle.model, function(modelObj3d) {
                        info.visual = modelObj3d;
                        mountVisual(modelObj3d);
                        info.loaded = true;
                    }, visual);
                });
            });
        }

        function launch() {
            info.loaded = false;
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
                removeVisual(visual);
                if (info.visual === visual) info.visual = null;
                flying.setInputTargetState('INPUT_POWER', 1);
                const release = info.release;
                const burn = info.burn;
                const lifetime = info.lifetime;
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
                        flying.setInputTargetState('INPUT_POWER', 0);
                    }
                    if (age >= lifetime) {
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
            load();
        }

        function onAttachmentStateChange(value) {
            const pressed = value >= 1;
            if (pressed && !info.triggerActive && info.carrier) {
                const rack = rackOf(info.carrier);
                const frame = getFrame().frame;
                if (rack.pressFrame !== frame) {
                    rack.pressFrame = frame;
                    rack.released = false;
                }
                if (!rack.released && info.loaded) {
                    rack.released = true;
                    launch();
                }
            }
            info.triggerActive = pressed;
        }

        this.call = {
            applyHardpointOptions: applyHardpointOptions,
            onAttachmentStateChange: onAttachmentStateChange
        };
    }
}

export { WeaponMissile };
