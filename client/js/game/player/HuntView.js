import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {getCameraControls} from "../../application/utils/GameUtils.js";
import {addPrerenderCallback} from "../../application/utils/FrameCallbacks.js";
import {getCamera} from "../../3d/three/ThreeContext.js";
import {cameraConfig} from "../../3d/three/RenderConfig.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {getSelectedTarget} from "./TargetSelection.js";
import {flightAssist} from "./FlightAssist.js";

// The view in the hunt mode (FlightModes): narrower once the gun sight can see the selected target, that is when it is
// near enough, ahead of the nose, and no ground is in between. The view turns towards the target as far as it has to for
// the target to stay in it. A player who looks another way keeps the whole view. Its numbers: view in flight_assist.json.

const LOOK_EVERY = 0.2;         // s
const GROUND_STEP = 100;        // m between the points looked at for ground in between
const DEGREES = 180 / Math.PI;

let view = null; // of flight_assist
const nose = new Vector3();
const toTarget = new Vector3();
const point = new Vector3();
const turn = new Quaternion();
const still = new Quaternion();
const FORWARD = new Vector3(0, 0, -1);

function groundBetween(from, distance) {
    for (let at = GROUND_STEP; at < distance; at += GROUND_STEP) {
        point.copy(from).addScaledVector(toTarget, at / distance);
        if (terrainAt(point) > point.y) return true;
    }
    return false;
}

function sightSees(piece, target, seenBefore) {
    const from = piece.getPos();
    toTarget.subVectors(target.getPos(), from);
    const distance = toTarget.length();
    if (distance > view.range) return false;
    nose.set(0, 0, 1).applyQuaternion(piece.getObj3d().quaternion);
    return nose.angleTo(toTarget) < (seenBefore ? view.lost : view.seen) / DEGREES && !groundBetween(from, distance);
}

/** How the target lies in the view the player has chosen: its place in the camera's own axes goes to toTarget. */
function placeInView(camera, target) {
    turn.copy(camera.quaternion).invert();
    toTarget.subVectors(target.getPos(), camera.position).applyQuaternion(turn);
    const height = Math.tan(cameraConfig.lens.fov / 2 / DEGREES);
    return toTarget.z < 0 && Math.abs(toTarget.y / toTarget.z) < height && Math.abs(toTarget.x / toTarget.z) < height * camera.aspect;
}

/** Turns the camera towards what is at toTarget, as far as the narrower view needs for it, and only part of that (0 to 1). */
function turnTo(camera, part) {
    const height = Math.tan(camera.fov / 2 / DEGREES);
    const limit = (value, most) => Math.max(-most, Math.min(most, value));
    // The direction in the present view that has to come to the middle.
    const x = toTarget.x / -toTarget.z;
    const y = toTarget.y / -toTarget.z;
    point.set(x - limit(x, height * camera.aspect * view.keep_in.x), y - limit(y, height * view.keep_in.y), -1).normalize();
    turn.setFromUnitVectors(FORWARD, point);
    camera.quaternion.multiply(still.identity().slerp(turn, part));
}

class HuntView {
    constructor(player) {
        let sees = false;
        let lookAt = 0;
        let closedIn = 0; // 0: the whole view, 1: the narrow one
        let last = null;  // the target it closed in on

        function update() {
            if (!flightAssist()) return; // not loaded yet
            view = flightAssist().view;
            const {tpf, systemTime} = getFrame();
            const camera = getCamera();
            const whole = cameraConfig.lens.fov;
            const piece = player.call.getPlayerControllable();
            const target = piece && !piece.closed && piece.assetInstance && piece.flightMode === 'MODE_HUNT' ? getSelectedTarget() : null;
            const scripted = getCameraControls().isScripted();
            if (!target) {
                sees = false;
                lookAt = 0;
            } else if (systemTime >= lookAt) {
                lookAt = systemTime + LOOK_EVERY;
                sees = sightSees(piece, target, sees);
            }
            if (target) last = target;
            const inView = !!last && !last.closed && placeInView(camera, last);
            const wanted = sees && inView && !scripted ? 1 : 0;
            closedIn += (wanted - closedIn) * Math.min(1, tpf * view.speed);
            if (scripted || Math.abs(wanted - closedIn) < 0.001) closedIn = wanted;
            if (closedIn === 0) last = null;

            const fov = whole + (view.fov - whole) * closedIn;
            if (camera.fov !== fov) {
                camera.fov = fov;
                camera.updateProjectionMatrix();
            }
            // The camera's controls set its direction anew every frame: this starts from that each time.
            if (closedIn > 0 && inView) turnTo(camera, closedIn);
        }

        addPrerenderCallback(update);
    }
}

export {HuntView};
