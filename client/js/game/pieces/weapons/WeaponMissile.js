import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {getFrame} from "../../../application/utils/DataUtils.js";

// A missile on a hardpoint (Weapon attachment "WeaponMissile"). The missile is a piece of its own (options.piece, e.g.
// controllable_aim54): it is spawned at the hardpoint, rides it (attached to the point, without contact response so it
// does not push the carrier), and on release flies on its own with the carrier's velocity, its motor lit for
// options.burn seconds; contact response comes back after options.release seconds, clear of the carrier.
//
// The hardpoints of a piece form its missile rack: a trigger press goes to every missile hardpoint in the same frame,
// and only the first one still loaded (in the order the trigger lists them) releases its missile. One press, one
// missile.

const CF_NO_CONTACT_RESPONSE = 4;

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
            missile: null,
            loaded: false,
            triggerActive: false,
            release: 0.5,
            burn: 30
        };

        function load(opts) {
            const missile = poolFetch('ControllablePiece');
            const pos = info.point.getObj3d().position;
            missile.initControllable(opts.piece, function(loadedMissile) {
                loadedMissile.addToScene();
                loadedMissile.attachPieceToDynamicPoint(info.point);
                setContactResponse(loadedMissile.getAmmoBody(), false);
                info.missile = loadedMissile;
                info.loaded = true;
            }, [pos.x, pos.y, pos.z], [0, 0, 0]);
        }

        function launch() {
            const missile = info.missile;
            info.loaded = false;
            info.missile = null;
            missile.assetInstance.call.detachFromPoint();
            missile.setInputTargetState('INPUT_POWER', 1);
            setTimeout(function() { setContactResponse(missile.getAmmoBody(), true); }, info.release * 1000);
            setTimeout(function() { missile.setInputTargetState('INPUT_POWER', 0); }, info.burn * 1000);
        }

        function applyHardpointOptions(dynPoint, opts, carrier) {
            info.point = dynPoint;
            info.carrier = carrier;
            info.release = opts.release ?? 0.5;
            info.burn = opts.burn ?? 30;
            load(opts);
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
