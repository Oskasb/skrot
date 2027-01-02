import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {getCameraControls} from "../../application/utils/GameUtils.js";
import {addPrerenderCallback} from "../../application/utils/FrameCallbacks.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {isHigherThan} from "../pieces/PieceHeight.js";
import {getSelectedTarget} from "./TargetSelection.js";
import {flightAssist} from "./FlightAssist.js";
import {speedBehind} from "./HuntSpeed.js";

// Helps the player fly at the selected target. What it does goes through the player's own controls (PieceInput asks
// piece.assist for each input), so the stick and the levers on the screen show it. Its numbers: flight_assist.json.
//   - Hunt: flies the aircraft to a point behind a flying target and keeps it there, at the target's speed. The stick
//     takes over at once while the player moves it, the throttle and brake for a few seconds after they move those.
//   - Hunt and Dogfight: the nearer the target is to the nose, the less the player's stick and pedals do.

const WEIGHT = 0.005;           // of the roll answer it starts with

const DEGREES = 180 / Math.PI;
const UP = new Vector3(0, 1, 0);
const G = 9.8;
const STICK = ['INPUT_ROLL', 'INPUT_PITCH', 'INPUT_YAW'];
const LEVERS = ['INPUT_POWER', 'INPUT_BRAKE'];

const velocity = new Vector3();
const targetVelocity = new Vector3();
const course = new Vector3();
const offset = new Vector3();
const aim = new Vector3();
const path = new Vector3();
const point = new Vector3();
const nose = new Vector3();
const spin = new Vector3();
const level = new Quaternion();

let hunt = null, fine = null; // of flight_assist

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function readVelocity(body, out) {
    const v = body.getLinearVelocity();
    return out.set(v.x(), v.y(), v.z());
}

/** What PieceInput asks for each input of the piece: what the player gives in, what the piece gets out. */
class Assist {
    constructor() {
        this.fine = 1;          // share of the player's stick that gets through
        this.flies = false;
        this.part = 0;          // 0 to 1: how much of the stick the pilot has
        this.stick = {INPUT_ROLL: 0, INPUT_PITCH: 0};
        this.pitchHeld = 0;     // stick it takes to keep the nose where it is
        this.rollAnswer = hunt.roll_answer.start;
        this.rolled = 0;
        this.rolledBy = 0;
        this.moved = false;     // the stick, by the player
        this.throttle = null;
        this.braking = false;
        this.levers = {INPUT_POWER: {at: null, set: null, wait: 0}, INPUT_BRAKE: {at: null, set: null, wait: 0}};
    }

    adjust(id, value) {
        if (STICK.includes(id)) {
            if (Math.abs(value) > hunt.stick_moved) this.moved = true;
            const own = id in this.stick ? this.stick[id] * this.part : 0;
            const held = id === 'INPUT_PITCH' && this.flies ? this.pitchHeld * (1 - this.part) : 0;
            return value * this.fine + own + held;
        }
        if (this.levers[id]) this.levers[id].at = value;
        return value;
    }
}

/** Metres ahead along the target's course from the piece to the point behind it; offset: from the piece to the point. */
function findPoint(piece, target) {
    course.copy(targetVelocity).setY(0).normalize();
    offset.copy(target.getPos()).addScaledVector(course, -hunt.behind).sub(piece.getPos());
    return offset.dot(course);
}

function speedFor(piece, ahead) {
    return speedBehind(hunt, ahead, offset.length(), targetVelocity.length(), !!piece.inputs['INPUT_BRAKE']);
}

/** Where to fly, from the piece: to aim. */
function findAim(piece, ahead, speed) {
    aim.copy(offset);
    if (ahead < -hunt.beside.from && ahead > -3000) {
        // In front of its place: it slows down beside the target's way, and goes on straight meanwhile.
        const side = clamp((-ahead - hunt.beside.from) / hunt.beside.over, 0, 1) * hunt.beside.metres;
        point.crossVectors(UP, course); // to the left
        const left = -offset.dot(point);
        aim.addScaledVector(point, (left < 0 ? -1 : 1) * side);
        aim.addScaledVector(course, -ahead);
    }
    aim.addScaledVector(targetVelocity, hunt.look_ahead);

    let lowest = -Infinity;
    for (const seconds of [0, 4, 8]) {
        point.copy(piece.getPos()).addScaledVector(velocity, seconds);
        lowest = Math.max(lowest, Math.max(0, terrainAt(point)) + hunt.clear);
    }
    aim.y = Math.max(aim.y, lowest - piece.getPos().y);
    aim.normalize();
    const steep = clamp(aim.y, -hunt.steepest, hunt.steepest);
    if (steep !== aim.y) aim.setY(0).setLength(Math.sqrt(1 - steep * steep)).setY(steep);
}

/** The stick for turning the path to aim. */
function flyTo(assist, piece, speed, seconds) {
    path.copy(velocity).divideScalar(speed);
    const angle = path.angleTo(aim);
    // The push across the path: towards the aim; for one behind it, level to the side it is on.
    offset.copy(aim).addScaledVector(path, -aim.dot(path));
    if (angle > 2) offset.y = 0;
    if (offset.lengthSq() < 1e-8) offset.set(0, 0, 0);
    else offset.setLength(Math.min(hunt.most_turn, hunt.turn * speed * Math.min(1, angle)));
    offset.y = Math.max(offset.y, -hunt.most_push);

    const body = piece.getAmmoBody();
    const q = body.getWorldTransform().getRotation();
    level.set(q.x(), q.y(), q.z(), q.w()).invert();
    const w = body.getAngularVelocity();
    spin.set(w.x(), w.y(), w.z()).applyQuaternion(level);
    const rollRate = spin.z;    // right wing down
    const pitchRate = -spin.x;  // nose up

    point.copy(offset).applyQuaternion(level);
    const wantedPitch = clamp(point.y / speed, -hunt.pitch.rate / 3, hunt.pitch.rate);
    point.copy(offset);
    point.y += G;
    point.applyQuaternion(level);
    const off = Math.atan2(-point.x, point.y);

    // It pulls once its wings are about right.
    const pull = clamp(Math.cos(off), 0, 1);
    const pitchOff = wantedPitch * pull - pitchRate;
    if (assist.part > 0.5) assist.pitchHeld = clamp(assist.pitchHeld + pitchOff * hunt.pitch.sum * seconds, -hunt.pitch.most, hunt.pitch.most);
    assist.stick.INPUT_PITCH = clamp(assist.pitchHeld + pitchOff * hunt.pitch.now, -1, 1);

    const given = piece.getInputState('INPUT_ROLL');
    const old = Math.min(1, hunt.roll_answer.known / (assist.rolledBy || 1));
    assist.rolled = assist.rolled * old + rollRate * given * seconds;
    assist.rolledBy = assist.rolledBy * old + given * given * seconds;
    assist.rollAnswer = clamp((assist.rolled + hunt.roll_answer.start * WEIGHT) / (assist.rolledBy + WEIGHT), hunt.roll_answer.min, hunt.roll_answer.max);
    const now = Math.max(hunt.roll.least, hunt.roll.now / assist.rollAnswer);
    const wantedRoll = clamp(off * hunt.roll.turn, -hunt.roll.rate, hunt.roll.rate);
    assist.stick.INPUT_ROLL = clamp((wantedRoll + (wantedRoll - rollRate) * now) / assist.rollAnswer, -1, 1);
}

/** Sets a lever, unless the player has moved it lately. */
function setLever(assist, piece, id, value, seconds) {
    const lever = assist.levers[id];
    if (!piece.inputs[id] || lever.at === null) return false;
    if (lever.set !== null && Math.abs(lever.at - lever.set) > 0.001) lever.wait = hunt.lever_back;
    lever.wait -= seconds;
    lever.set = lever.at;
    if (lever.wait > 0) return false;
    if (Math.abs(lever.at - value) > 0.002) {
        piece.restInput(id, value);
        lever.set = value;
    }
    return true;
}

function flySpeed(assist, piece, speed, wanted, seconds) {
    const off = wanted - speed;
    if (assist.throttle === null) assist.throttle = piece.getInputState('INPUT_POWER');
    const value = clamp(assist.throttle + off * hunt.speed.now, 0, 1);
    if (!setLever(assist, piece, 'INPUT_POWER', value, seconds)) assist.throttle = assist.levers.INPUT_POWER.at ?? assist.throttle;
    // At an end of the lever there is nothing to add up.
    else if (value > 0 && value < 1 || off * (value - 0.5) < 0) assist.throttle = clamp(assist.throttle + off * hunt.speed.sum * seconds, 0, 1);

    if (-off > hunt.brake.on) assist.braking = true;
    else if (-off < hunt.brake.off) assist.braking = false;
    setLever(assist, piece, 'INPUT_BRAKE', assist.braking ? 1 : 0, seconds);
}

/** Share of the player's stick that gets through. */
function fineShare(piece, target) {
    point.subVectors(target.getPos(), piece.getPos());
    if (point.length() > fine.range) return 1;
    nose.set(0, 0, 1).applyQuaternion(piece.getObj3d().quaternion);
    const off = clamp((nose.angleTo(point) * DEGREES - fine.within) / (fine.until - fine.within), 0, 1);
    return fine.share + (1 - fine.share) * off * off * (3 - 2 * off);
}

class HuntPilot {
    constructor(player) {
        let helped = null; // the piece with the assist

        function release() {
            const piece = helped;
            helped = null;
            const {flies} = piece.assist;
            const {braking} = piece.assist;
            piece.assist = null;
            if (!flies || piece.closed) return;
            // Its controls may be put away by now, with what was set last.
            for (const id of STICK) piece.setInputTargetState(id, 0);
            if (braking && piece.inputs['INPUT_BRAKE']) piece.restInput('INPUT_BRAKE', 0);
        }

        function canFly(piece, target) {
            const body = target.getAmmoBody();
            return !!body && readVelocity(body, targetVelocity).length() > hunt.target_flies
                && velocity.length() > hunt.start_speed && isHigherThan(piece, piece.assist.flies ? hunt.start_height / 3 : hunt.start_height);
        }

        function update() {
            if (!flightAssist()) return; // not loaded yet
            ({hunt, fine} = flightAssist());
            const seconds = Math.min(getFrame().tpf, 0.1);
            const piece = player.call.getPlayerControllable();
            const mode = piece && !piece.closed && piece.getAmmoBody() ? piece.flightMode : null;
            const target = mode === 'MODE_HUNT' || mode === 'MODE_DOGFIGHT' ? getSelectedTarget() : null;
            const helps = !!target && !getCameraControls().isScripted();
            if (helped && (!helps || helped !== piece)) release();
            if (!helps || seconds <= 0) return;
            if (!helped) {
                helped = piece;
                piece.assist = new Assist();
            }
            const {assist} = piece;
            assist.fine += (fineShare(piece, target) - assist.fine) * Math.min(1, seconds * fine.speed);

            readVelocity(piece.getAmmoBody(), velocity);
            const flies = mode === 'MODE_HUNT' && canFly(piece, target);
            if (!flies) {
                if (assist.braking) piece.restInput('INPUT_BRAKE', 0);
                if (assist.flies) piece.assist = new Assist();
                return;
            }
            assist.flies = true;
            assist.part = assist.moved ? 0 : Math.min(1, assist.part + seconds / hunt.stick_back);
            assist.moved = false;
            const speed = velocity.length();
            const ahead = findPoint(piece, target);
            flySpeed(assist, piece, speed, speedFor(piece, ahead), seconds);
            findAim(piece, ahead, speed);
            flyTo(assist, piece, speed, seconds);
        }

        addPrerenderCallback(update);
    }
}

export {HuntPilot};
