import {Object3D, Quaternion, Vector3} from "../../../../../libs/three/Three.Core.js";
import {getBodyAngularVelocity, getBodyVelocity, transformBody} from "../../../application/utils/PhysicsUtils.js";
import {MATH} from "../../../application/MATH.js";
import {getCameraControls} from "../../../application/utils/GameUtils.js";

// Starts an aircraft on the landing approach to the carrier or a runway (the "approach" of a game:ScenarioControllable).
//
// It is held on the glideslope at its distance, moving along with the ship, until it can be flown:
//   1. its controls load and take their places: engines spooled up, gear down
//   2. it is balanced, so that it flies on down the glideslope with the stick let go: the nose angle for which the lift
//      carries it, and the pitch trim for which nothing turns the nose. Both are found from what the forces of each
//      physics step would have done to it, so they fit the aircraft as it is, whatever its surfaces and engines are.
//      With holdSpeed also the throttle for which it keeps its speed, starting from the one in its inputs
//   3. the player gets it, and it is let go when its controls are on the screen

const TRIM = 'INPUT_TRIM_PITCH';
const POWER = 'INPUT_POWER';
const SETTLED = 0.01;           // of an input or dynamic to where it was put
const BALANCED_LIFT = 0.1;      // m/s2 left across the flight path
const BALANCED_PITCH = 0.004;   // rad/s2 left on the nose
const BALANCED_STEPS = 100;     // physics steps (1 s) all that holds. Gear legs start when their doors have opened
const NOSE_GAIN = 0.02;         // degrees per step for 1 m/s2
const NOSE_RANGE = [-5, 15];    // degrees above the flight path
const TRIM_GAIN = 0.02;         // per step for 1 rad/s2
const BALANCED_SPEED = 0.15;    // m/s2 left along the flight path, with holdSpeed
const POWER_GAIN = 0.0015;      // throttle per step for 1 m/s2: slow, the engine follows late
const POWER_RANGE = [0, 1];
const MAX_STEPS = 1500;         // for the balance and for the screen each (15 s): then it flies as it is
const VIEW_DISTANCE = 1;        // m; the camera modes set their own

const ahead = new Vector3();
const slope = new Vector3();
const shipVelocity = new Vector3();
const velocity = new Vector3();
const across = new Vector3();
const turn = new Vector3();
const inverse = new Quaternion();

/** Velocity of the given speed that closes in on the target along the glideslope. */
function approachVelocity(target, speed) {
    const angle = target.glideslope / 180 * Math.PI;
    target.direction(slope).multiplyScalar(Math.cos(angle)).setY(-Math.sin(angle));
    target.velocity(shipVelocity);
    // |shipVelocity + slope * closing| = speed
    const along = shipVelocity.dot(slope);
    const closing = -along + Math.sqrt(Math.max(0, along * along - shipVelocity.lengthSq() + speed * speed));
    return velocity.copy(shipVelocity).addScaledVector(slope, closing);
}

/** Its inputs, their targets and its widgets have loaded, so that values put on them arrive. */
function controlsLoaded(piece, inputs) {
    if (Object.keys(piece.ui).length < piece.json['ui'].length) return false;
    return Object.keys(inputs).every((id) => piece.inputs[id] && piece.controlStates[id] &&
        piece.getControlStateTargets(id).every((target) => !target.dynamic || piece.assetInstance.getControlDynamic(target.dynamic)));
}

/** Everything the inputs move is where it was put, or has stopped short of it, as parts of a gear that is up do. last: a Map. */
function controlsSettled(piece, inputs, last) {
    let settled = true;
    for (const id in inputs) {
        if (Math.abs(piece.getInputState(id) - inputs[id]) >= SETTLED) settled = false;
        for (const {dynamic} of piece.getControlStateTargets(id)) {
            if (!dynamic) continue;
            const {value, targetValue} = piece.assetInstance.getControlDynamic(dynamic).state;
            if (Math.abs(value - targetValue) >= SETTLED && value !== last.get(dynamic)) settled = false;
            last.set(dynamic, value);
        }
    }
    return settled;
}

/**
 * @param {ControllablePiece} piece  in the scene
 * @param {object} target  where to land (ApproachTarget.js)
 * @param {object} approach  {distance, speedKnots, holdSpeed, inputs, camera}
 * @param {function} givePiece  called once, when the player gets the piece
 * @param {function} onReleased  called once, when it flies
 * @param {function} onClosed  called instead when the piece or the target is closed before that
 */
function startOnApproach(piece, target, approach, givePiece, onReleased, onClosed) {
    const speed = approach.speedKnots / MATH.mpsToKnots(1);
    const inputs = Object.assign({}, approach.inputs);
    const held = new Object3D();
    const heldVelocity = new Vector3();
    const lastValues = new Map(); // dynamic -> its value a step ago
    let noseAngle = 0;      // degrees above the flight path
    let trim = 0;
    let phase = 'load';
    let steps = 0;
    let balancedSteps = 0;

    piece.controlsParked = true; // it flies: no parking brake although nobody sits in it yet (VehicleBoarding)

    function place(body) {
        target.point(approach.distance, held.position);
        heldVelocity.copy(approachVelocity(target, speed));
        held.lookAt(ahead.copy(held.position).add(heldVelocity)); // an object's +Z, the nose
        held.rotateX(-noseAngle / 180 * Math.PI);
        transformBody(held, body);
        const aux = AmmoAPI.getAuxVector3();
        aux.setValue(heldVelocity.x, heldVelocity.y, heldVelocity.z);
        body.activate();
        body.setLinearVelocity(aux);
        aux.setValue(0, 0, 0);
        body.setAngularVelocity(aux);
    }

    /** Moves nose, trim and throttle against what the last step did to the body since place(). True when it did about nothing. */
    function balance(body) {
        const stepTime = AmmoAPI.getStepTime();
        across.set(0, 1, 0).addScaledVector(heldVelocity, -heldVelocity.y / heldVelocity.lengthSq()).normalize();
        const change = getBodyVelocity(body).sub(heldVelocity);
        const lift = change.dot(across) / stepTime;
        const thrust = approach.holdSpeed ? change.dot(heldVelocity) / heldVelocity.length() / stepTime : 0;
        turn.copy(getBodyAngularVelocity(body)).applyQuaternion(inverse.copy(held.quaternion).invert());
        const pitch = -turn.x / stepTime; // nose up
        noseAngle = MATH.clamp(noseAngle - lift * NOSE_GAIN, NOSE_RANGE[0], NOSE_RANGE[1]);
        if (piece.inputs[TRIM]) {
            trim = MATH.clamp(trim - pitch * TRIM_GAIN, -1, 1);
            piece.restInput(TRIM, trim);
        }
        if (approach.holdSpeed) {
            inputs[POWER] = MATH.clamp(inputs[POWER] - thrust * POWER_GAIN, POWER_RANGE[0], POWER_RANGE[1]);
            piece.restInput(POWER, inputs[POWER]);
        }
        return Math.abs(thrust) < BALANCED_SPEED && Math.abs(lift) < BALANCED_LIFT && Math.abs(pitch) < BALANCED_PITCH;
    }

    function give() {
        if (approach.camera) {
            for (const id in piece.ui) piece.ui[id].call.preselect(approach.camera);
        }
        givePiece();
        // The camera modes keep the direction it looks in: ahead, to the target.
        const controls = getCameraControls();
        controls.target.copy(held.position);
        controls.camera.position.copy(held.position).addScaledVector(slope, -VIEW_DISTANCE);
    }

    function hold() {
        if (piece.closed || target.isClosed()) {
            AmmoAPI.unregisterPhysicsStepCallback(hold);
            onClosed();
            return;
        }
        const body = piece.getAmmoBody();
        if (!body) return;

        if (phase === 'load') {
            if (controlsLoaded(piece, inputs)) {
                for (const id in inputs) piece.restInput(id, inputs[id]);
                phase = 'balance';
            }
        } else if (phase === 'balance') {
            const settled = controlsSettled(piece, inputs, lastValues);
            const done = balance(body) && settled;
            balancedSteps = done ? balancedSteps + 1 : 0;
            if (balancedSteps >= BALANCED_STEPS || ++steps > MAX_STEPS) {
                if (balancedSteps < BALANCED_STEPS) console.warn('Approach of ' + piece.getLabel() + ': not in balance at this speed and throttle');
                steps = 0;
                phase = 'screen';
                give();
            }
        } else if (Object.values(piece.ui).every((ui) => ui.call.isReady()) || ++steps > MAX_STEPS) {
            AmmoAPI.unregisterPhysicsStepCallback(hold);
            onReleased();
            return;
        }
        place(body);
    }

    AmmoAPI.registerPhysicsStepCallback(hold);
}

export {startOnApproach}
