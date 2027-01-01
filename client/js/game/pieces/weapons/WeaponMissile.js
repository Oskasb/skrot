import {Euler, Matrix4, Object3D, Quaternion, Vector3} from "three";
import {jsonAsset, loadAssetModel} from "../../../application/utils/AssetUtils.js";
import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {transformBody} from "../../../application/utils/PhysicsUtils.js";
import {rackFor} from "./MissileRack.js";
import {missileImpact} from "./MissileImpact.js";
import {preloadWorldEffects} from "../../../3d/three/assets/WorldEffect.js";
import {activePieces} from "../ActivePieces.js";
import {predictImpact} from "./Ballistics.js";
import {getPhysicsWorldConfig} from "../../../application/physics/PhysicsConfig.js";
import {MATH} from "../../../application/MATH.js";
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
const predictedPos = new Vector3();
const predictedVel = new Vector3();
const nose = new Vector3();
const world = getPhysicsWorldConfig();
const BASE_DRAG = 0.1;          // of a surface without its own (ControllableForceProcessor)
const PRESSED = 0.1;            // of the trigger, which comes up over a few frames: a short tap may not get to 1
// Measured on the flying rocket: its motor comes on a little after the release, and while it burns the nose hangs below
// the path, so thrust and fins press it down more than its weight does.
const IGNITION = 0.07;          // s
const BURN_DROP = 2;            // m/s2
const PREDICTION_STEP = 0.02;   // s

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

function motorReady(missile) {
    const control = missile.controlStates['INPUT_POWER'];
    return !!control && control.call.getControlStateDynamicTargets().every((target) => !target.dynamic || !!missile.assetInstance.controlDynamics[target.dynamic]);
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
            blast: null,
            noseLength: 0,
            triggerActive: false,
            mass: 1,
            dragArea: 0,
            thrust: 0,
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

        /** The missile's thrust and drag, for the prediction. */
        function readFlight(piece) {
            info.dragArea = 0;
            info.thrust = 0;
            for (const entry of piece.surfaces || []) {
                jsonAsset(entry.file, function(surface) {
                    if (surface.size[0] > 0) info.dragArea += surface.size[0] * surface.size[1] * (surface.baseDrag ?? BASE_DRAG);
                });
            }
            for (const entry of piece.propulsion || []) jsonAsset(entry.file, function(engine) { info.thrust += engine.force; });
        }

        /** Shows the missile's model on the hardpoint (the model named by the missile piece's vehicle). */
        function load() {
            if (info.state !== 'empty') return;
            info.state = 'loading';
            jsonAsset(info.piece, function(piece) {
                readFlight(piece);
                jsonAsset(piece.controllable, function(vehicle) {
                    jsonAsset(vehicle.physical, function(physical) {
                        info.noseLength = physical.shapes[0].scale[2] / 2 + 0.05;
                        info.mass = physical.shapes[0].mass;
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
                const release = info.release;
                const burn = info.burn;
                const lifetime = info.lifetime;
                const hitFx = info.hitFx;
                const blast = info.blast;
                const noseLength = info.noseLength;
                let age = 0;
                let colliding = false;
                let burning = motor;
                let lit = false;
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
                    // The first of its kind may still be loading its controls: the motor waits for them.
                    if (burning && !lit && motorReady(flying)) {
                        lit = true;
                        flying.setInputTargetState('INPUT_POWER', 1);
                    }
                    if (burning && age >= burn) {
                        burning = false;
                        flying.setInputTargetState('INPUT_POWER', 0);
                    }
                    const hit = colliding && hitFx !== null && missileImpact(flying, noseLength, hitFx, blast, stepTime);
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
            info.blast = opts.blast || null;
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
            const pressed = value > PRESSED;
            if (pressed && !info.triggerActive && info.rack) info.rack.press(getFrame().frame);
            info.triggerActive = pressed;
        }

        /** Where the rack's next missile would hit if it was released now (WeaponSight); null: nowhere, or not this one. */
        function predict(impact) {
            if (!info.rack || !info.hitFx || (info.rack.nextSlot() || {}).id !== info.point.id) return null;
            info.point.getTransformWS(tempObj);
            predictedPos.copy(tempObj.position);
            predictedVel.copy(info.point.getVel());
            const flight = {stepTime: PREDICTION_STEP, lifetime: info.lifetime, armed: info.release};
            nose.set(0, 0, 1).applyQuaternion(tempObj.quaternion);
            return predictImpact(predictedPos, predictedVel, flight, fly, impact) ? (info.thrust > 0 ? 'rocket' : 'bomb') : null;
        }

        /** Its fins keep it pointing the way it flies: weight, drag, and thrust along its path. */
        function fly(position, velocity, age, out) {
            const speed = velocity.length();
            const density = MATH.valueFromCurve(position.y, MATH.curves["densityByAlt"]);
            const burning = info.thrust > 0 && age >= IGNITION && age < info.burn;
            const along = (burning ? info.thrust : 0) - info.dragArea * density * speed * speed;
            if (speed > 1) velocity.addScaledVector(velocity, along / info.mass * PREDICTION_STEP / speed);
            else velocity.addScaledVector(nose, along / info.mass * PREDICTION_STEP);
            velocity.y += (world.gravity - (burning ? BURN_DROP : 0)) * PREDICTION_STEP;
            out.copy(position).addScaledVector(velocity, PREDICTION_STEP);
        }

        this.call = {
            predict: predict,
            applyHardpointOptions: applyHardpointOptions,
            onAttachmentStateChange: onAttachmentStateChange
        };
    }
}

export { WeaponMissile };
