import {Euler, Object3D} from "three";
import {jsonAsset, loadAssetModel} from "../../../application/utils/AssetUtils.js";
import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {setBodyVelocity, transformBody} from "../../../application/utils/PhysicsUtils.js";

// A missile on a hardpoint (Weapon attachment "WeaponMissile"). While loaded the missile is only its model, following
// the hardpoint: no physics body, no flight model. On release the missile piece (options.piece, e.g.
// controllable_aim54) is spawned at the hardpoint with the hardpoint's orientation and velocity and flies on its own,
// motor lit for options.burn seconds; it collides with nothing for options.release seconds, clear of the carrier. The
// model on the hardpoint goes once the spawned missile is there.
//
// The hardpoints of a piece form its missile rack: a trigger press goes to every missile hardpoint in the same frame,
// and only the first one still loaded (in the order the trigger lists them) releases its missile. One press, one
// missile.

const CF_NO_CONTACT_RESPONSE = 4;
const euler = new Euler();
const tempObj = new Object3D();

function rackOf(piece) {
    if (!piece.missileRack) piece.missileRack = { pressFrame: -1, released: false };
    return piece.missileRack;
}

function setContactResponse(body, on) {
    if (!body) return;
    const flags = body.getCollisionFlags();
    body.setCollisionFlags(on ? (flags & ~CF_NO_CONTACT_RESPONSE) : (flags | CF_NO_CONTACT_RESPONSE));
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
            release: 0.5,
            burn: 30
        };

        /** The carried missile's model follows the hardpoint. */
        function followPoint() {
            if (info.visual) info.point.getTransformWS(info.visual);
        }

        function removeVisual(visual) {
            ThreeAPI.unregisterPrerenderCallback(followPoint);
            ThreeAPI.removeFromScene(visual);
        }

        /** Shows the missile's model on the hardpoint (the model named by the missile piece's vehicle). */
        function load() {
            jsonAsset(info.piece, function(piece) {
                jsonAsset(piece.controllable, function(vehicle) {
                    const visual = new Object3D();
                    loadAssetModel(vehicle.model, function(modelObj3d) {
                        info.visual = modelObj3d;
                        followPoint();
                        ThreeAPI.addToScene(modelObj3d);
                        ThreeAPI.registerPrerenderCallback(followPoint);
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
                    const body = flying.getAmmoBody();
                    if (!body) { requestAnimationFrame(placed); return; }
                    point.getTransformWS(tempObj);
                    transformBody(tempObj, body);
                    setBodyVelocity(body, point.getVel());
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
                setTimeout(function() { setContactResponse(flying.getAmmoBody(), true); }, info.release * 1000);
                setTimeout(function() { flying.setInputTargetState('INPUT_POWER', 0); }, info.burn * 1000);
            }
        }

        function applyHardpointOptions(dynPoint, opts, carrier) {
            info.point = dynPoint;
            info.carrier = carrier;
            info.piece = opts.piece;
            info.release = opts.release ?? 0.5;
            info.burn = opts.burn ?? 30;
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
