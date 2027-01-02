import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {getCameraControls} from "../../application/utils/GameUtils.js";
import {addPrerenderCallback} from "../../application/utils/FrameCallbacks.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {isHigherThan} from "../pieces/PieceHeight.js";
import {getSelectedTarget} from "./TargetSelection.js";

// Helps the player fly at the selected target. What it does goes through the player's own controls (PieceInput asks
// piece.assist for each input), so the stick and the levers on the screen show it.
//   - Hunt: flies the aircraft to a point behind a flying target and keeps it there, at the target's speed. The stick
//     takes over at once while the player moves it, the throttle and brake for a few seconds after they move those.
//   - Hunt and Dogfight: the nearer the target is to the nose, the less the player's stick and pedals do.

const BEHIND = 300;             // m behind the target
const TARGET_FLIES = 50;        // m/s: slower targets are not followed
const START_HEIGHT = 60;        // m over the ground, and ...
const START_SPEED = 60;         // m/s, for it to fly at all
const CLEAR = 120;              // m it keeps over the ground ahead

const LOOK_AHEAD = 4;           // s: it aims for where the point is then
const TURN = 0.8;               // 1/s: how fast its path turns to the aim
const MOST_TURN = 30;           // m/s2
const MOST_PUSH = 7;            // m/s2 downwards: its lift stays up, it does not roll on its back
const STEEPEST = 0.45;          // of its path, up or down
const PITCH = {now: 0.9, sum: 1.4, rate: 0.6, most: 0.8}; // stick for 1 rad/s off, and for as much over 1 s; rad/s; stick
const ROLL = {turn: 1.3, rate: 1.1, now: 3, least: 0.6}; // rad/s for 1 rad off; rad/s; for what the rate is off by: more for one slow to roll
const ROLL_ANSWER = {start: 3, min: 0.8, max: 8, known: 0.3}; // rad/s for full stick: measured as it flies, over this much stick² * s

const CLOSING = {most: 110, least: -40};    // m/s faster than the target
const SLOWING = {brake: {share: 0.11, by: 0.9}, none: {share: 0.06, by: 0.45}}; // m/s for 1 m; m/s2 it can count on
const SPEED = {now: 0.05, sum: 0.012, slowest: 80};
const BRAKE = {on: 14, off: 5}; // m/s too fast
const BESIDE = {from: 120, over: 120, metres: 130}; // ahead of the point by this much it goes to the side: the target passes

const STICK_MOVED = 0.05;
const STICK_BACK = 1.5;         // s until it has the stick again
const LEVER_BACK = 4;           // s the same for the throttle and brake

const FINE = {share: 0.3, within: 2, until: 12, range: 6000}; // of the stick; degrees off the nose; m
const FINE_SPEED = 5;           // 1/s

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
        this.rollAnswer = ROLL_ANSWER.start;
        this.rolled = 0;
        this.rolledBy = 0;
        this.moved = false;     // the stick, by the player
        this.throttle = null;
        this.braking = false;
        this.levers = {INPUT_POWER: {at: null, set: null, wait: 0}, INPUT_BRAKE: {at: null, set: null, wait: 0}};
    }

    adjust(id, value) {
        if (STICK.includes(id)) {
            if (Math.abs(value) > STICK_MOVED) this.moved = true;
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
    offset.copy(target.getPos()).addScaledVector(course, -BEHIND).sub(piece.getPos());
    return offset.dot(course);
}

function speedFor(piece, ahead) {
    const {share, by} = piece.inputs['INPUT_BRAKE'] ? SLOWING.brake : SLOWING.none;
    // Far off to the side or turned away "ahead" says little: then it is the distance that counts.
    const distance = offset.length();
    const metres = distance > 2000 ? distance : ahead;
    const closing = Math.min(Math.abs(metres) * share, Math.sqrt(2 * by * Math.abs(metres)));
    return Math.max(SPEED.slowest, targetVelocity.length() + clamp(Math.sign(metres) * closing, CLOSING.least, CLOSING.most));
}

/** Where to fly, from the piece: to aim. */
function findAim(piece, ahead, speed) {
    aim.copy(offset);
    if (ahead < -BESIDE.from && ahead > -3000) {
        // In front of its place: it slows down beside the target's way, and goes on straight meanwhile.
        const side = clamp((-ahead - BESIDE.from) / BESIDE.over, 0, 1) * BESIDE.metres;
        point.crossVectors(UP, course); // to the left
        const left = -offset.dot(point);
        aim.addScaledVector(point, (left < 0 ? -1 : 1) * side);
        aim.addScaledVector(course, -ahead);
    }
    aim.addScaledVector(targetVelocity, LOOK_AHEAD);

    let lowest = -Infinity;
    for (const seconds of [0, 4, 8]) {
        point.copy(piece.getPos()).addScaledVector(velocity, seconds);
        lowest = Math.max(lowest, Math.max(0, terrainAt(point)) + CLEAR);
    }
    aim.y = Math.max(aim.y, lowest - piece.getPos().y);
    aim.normalize();
    const steep = clamp(aim.y, -STEEPEST, STEEPEST);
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
    else offset.setLength(Math.min(MOST_TURN, TURN * speed * Math.min(1, angle)));
    offset.y = Math.max(offset.y, -MOST_PUSH);

    const body = piece.getAmmoBody();
    const q = body.getWorldTransform().getRotation();
    level.set(q.x(), q.y(), q.z(), q.w()).invert();
    const w = body.getAngularVelocity();
    spin.set(w.x(), w.y(), w.z()).applyQuaternion(level);
    const rollRate = spin.z;    // right wing down
    const pitchRate = -spin.x;  // nose up

    point.copy(offset).applyQuaternion(level);
    const wantedPitch = clamp(point.y / speed, -PITCH.rate / 3, PITCH.rate);
    point.copy(offset);
    point.y += G;
    point.applyQuaternion(level);
    const off = Math.atan2(-point.x, point.y);

    // It pulls once its wings are about right.
    const pull = clamp(Math.cos(off), 0, 1);
    const pitchOff = wantedPitch * pull - pitchRate;
    if (assist.part > 0.5) assist.pitchHeld = clamp(assist.pitchHeld + pitchOff * PITCH.sum * seconds, -PITCH.most, PITCH.most);
    assist.stick.INPUT_PITCH = clamp(assist.pitchHeld + pitchOff * PITCH.now, -1, 1);

    const given = piece.getInputState('INPUT_ROLL');
    const old = Math.min(1, ROLL_ANSWER.known / (assist.rolledBy || 1));
    assist.rolled = assist.rolled * old + rollRate * given * seconds;
    assist.rolledBy = assist.rolledBy * old + given * given * seconds;
    const WEIGHT = 0.005; // of the answer it starts with
    assist.rollAnswer = clamp((assist.rolled + ROLL_ANSWER.start * WEIGHT) / (assist.rolledBy + WEIGHT), ROLL_ANSWER.min, ROLL_ANSWER.max);
    const now = Math.max(ROLL.least, ROLL.now / assist.rollAnswer);
    const wantedRoll = clamp(off * ROLL.turn, -ROLL.rate, ROLL.rate);
    assist.stick.INPUT_ROLL = clamp((wantedRoll + (wantedRoll - rollRate) * now) / assist.rollAnswer, -1, 1);
}

/** Sets a lever, unless the player has moved it lately. */
function setLever(assist, piece, id, value, seconds) {
    const lever = assist.levers[id];
    if (!piece.inputs[id] || lever.at === null) return false;
    if (lever.set !== null && Math.abs(lever.at - lever.set) > 0.001) lever.wait = LEVER_BACK;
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
    const value = clamp(assist.throttle + off * SPEED.now, 0, 1);
    if (!setLever(assist, piece, 'INPUT_POWER', value, seconds)) assist.throttle = assist.levers.INPUT_POWER.at ?? assist.throttle;
    // At an end of the lever there is nothing to add up.
    else if (value > 0 && value < 1 || off * (value - 0.5) < 0) assist.throttle = clamp(assist.throttle + off * SPEED.sum * seconds, 0, 1);

    if (-off > BRAKE.on) assist.braking = true;
    else if (-off < BRAKE.off) assist.braking = false;
    setLever(assist, piece, 'INPUT_BRAKE', assist.braking ? 1 : 0, seconds);
}

/** Share of the player's stick that gets through. */
function fineShare(piece, target) {
    point.subVectors(target.getPos(), piece.getPos());
    if (point.length() > FINE.range) return 1;
    nose.set(0, 0, 1).applyQuaternion(piece.getObj3d().quaternion);
    const off = clamp((nose.angleTo(point) * DEGREES - FINE.within) / (FINE.until - FINE.within), 0, 1);
    return FINE.share + (1 - FINE.share) * off * off * (3 - 2 * off);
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
            return !!body && readVelocity(body, targetVelocity).length() > TARGET_FLIES
                && velocity.length() > START_SPEED && isHigherThan(piece, piece.assist.flies ? START_HEIGHT / 3 : START_HEIGHT);
        }

        function update() {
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
            assist.fine += (fineShare(piece, target) - assist.fine) * Math.min(1, seconds * FINE_SPEED);

            readVelocity(piece.getAmmoBody(), velocity);
            const flies = mode === 'MODE_HUNT' && canFly(piece, target);
            if (!flies) {
                if (assist.braking) piece.restInput('INPUT_BRAKE', 0);
                if (assist.flies) piece.assist = new Assist();
                return;
            }
            assist.flies = true;
            assist.part = assist.moved ? 0 : Math.min(1, assist.part + seconds / STICK_BACK);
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
