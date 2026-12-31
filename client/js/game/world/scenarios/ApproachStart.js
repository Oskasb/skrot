import {Object3D, Quaternion, Vector3} from "../../../../../libs/three/Three.Core.js";
import {getBodyAngularVelocity, getBodyVelocity, transformBody} from "../../../application/utils/PhysicsUtils.js";
import {MATH} from "../../../application/MATH.js";
import {getCameraControls} from "../../../Client.js";

// Starts an aircraft on the landing approach to the carrier (the "approach" of a game:ScenarioControllable).
//
// It is held on the glideslope at its distance, moving along with the ship, until it can be flown:
//   1. its controls load and take their places: engines spooled up, gear down
//   2. it is balanced, so that it flies on down the glideslope with the stick let go: the nose angle for which the lift
//      carries it, and the pitch trim for which nothing turns the nose. Both are found from what the forces of each
//      physics step would have done to it, so they fit the aircraft as it is, whatever its surfaces and engines are
//   3. the player gets it, and it is let go when its controls are on the screen

const TRIM = 'INPUT_TRIM_PITCH';
const SETTLED = 0.01;           // of an input or dynamic to where it was put
const BALANCED_LIFT = 0.1;      // m/s2 left across the flight path
const BALANCED_PITCH = 0.004;   // rad/s2 left on the nose
const BALANCED_STEPS = 100;     // physics steps (1 s) all that holds. Gear legs start when their doors have opened
const NOSE_GAIN = 0.02;         // degrees per step for 1 m/s2
const NOSE_RANGE = [-5, 15];    // degrees above the flight path
const TRIM_GAIN = 0.02;         // per step for 1 rad/s2
const MAX_STEPS = 1500;         // for the balance and for the screen each (15 s): then it flies as it is
const VIEW_DISTANCE = 1;        // m; the camera modes set their own

const ahead = new Vector3();
const slope = new Vector3();
const shipVelocity = new Vector3();
const velocity = new Vector3();
const across = new Vector3();
const turn = new Vector3();
const inverse = new Quaternion();

/** Velocity of the given speed that closes in on the ship along the glideslope. */
function approachVelocity(aid, ship, speed) {
    const angle = aid.config.glideslope / 180 * Math.PI;
    aid.landingDirection(ship.getObj3d(), slope).multiplyScalar(Math.cos(angle)).setY(-Math.sin(angle));
    shipVelocity.copy(getBodyVelocity(ship.getAmmoBody())).setY(0);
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

function controlsSettled(piece, inputs) {
    return Object.keys(inputs).every((id) => Math.abs(piece.getInputState(id) - inputs[id]) < SETTLED &&
        piece.getControlStateTargets(id).every((target) => {
            if (!target.dynamic) return true;
            const state = piece.assetInstance.getControlDynamic(target.dynamic).state;
            return Math.abs(state.value - state.targetValue) < SETTLED;
        }));
}

/**
 * @param {ControllablePiece} piece  in the scene
 * @param {ControllablePiece} ship  a carrier whose lights (and landing aid) are ready
 * @param {object} approach  {distance, speedKnots, inputs, dynamics, camera}
 * @param {function} givePiece  called once, when the player gets the piece
 * @param {function} onReleased  called once, when it flies
 * @param {function} onClosed  called instead when the piece or the ship is closed before that
 */
function startOnApproach(piece, ship, approach, givePiece, onReleased, onClosed) {
    const aid = ship.lights.landingAid;
    const speed = approach.speedKnots / MATH.mpsToKnots(1);
    const inputs = Object.assign({}, approach.inputs);
    const held = new Object3D();
    const heldVelocity = new Vector3();
    let noseAngle = 0;      // degrees above the flight path
    let trim = 0;
    let phase = 'load';
    let steps = 0;
    let balancedSteps = 0;

    piece.controlsParked = true; // it flies: no parking brake although nobody sits in it yet (VehicleBoarding)

    function place(body) {
        aid.approachPoint(ship.getObj3d(), approach.distance, 0, 0, held.position);
        heldVelocity.copy(approachVelocity(aid, ship, speed));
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

    /** Moves nose and trim against what the last step did to the body since place(). True when it did about nothing. */
    function balance(body) {
        const stepTime = AmmoAPI.getStepTime();
        across.set(0, 1, 0).addScaledVector(heldVelocity, -heldVelocity.y / heldVelocity.lengthSq()).normalize();
        const lift = getBodyVelocity(body).sub(heldVelocity).dot(across) / stepTime;
        turn.copy(getBodyAngularVelocity(body)).applyQuaternion(inverse.copy(held.quaternion).invert());
        const pitch = -turn.x / stepTime; // nose up
        noseAngle = MATH.clamp(noseAngle - lift * NOSE_GAIN, NOSE_RANGE[0], NOSE_RANGE[1]);
        if (piece.inputs[TRIM]) {
            trim = MATH.clamp(trim - pitch * TRIM_GAIN, -1, 1);
            piece.restInput(TRIM, trim);
        }
        return Math.abs(lift) < BALANCED_LIFT && Math.abs(pitch) < BALANCED_PITCH;
    }

    function setControls() {
        for (const id in inputs) piece.restInput(id, inputs[id]);
        for (const id in approach.dynamics) {
            const dynamic = piece.assetInstance.getControlDynamic(id);
            if (dynamic) dynamic.setTargetState(approach.dynamics[id]);
        }
    }

    function give() {
        if (approach.camera) {
            for (const id in piece.ui) piece.ui[id].call.preselect(approach.camera);
        }
        givePiece();
        // The camera modes keep the direction it looks in: ahead, to the ship.
        const controls = getCameraControls();
        controls.target.copy(held.position);
        controls.camera.position.copy(held.position).addScaledVector(slope, -VIEW_DISTANCE);
    }

    function hold() {
        if (piece.closed || ship.closed) {
            AmmoAPI.unregisterPhysicsStepCallback(hold);
            onClosed();
            return;
        }
        const body = piece.getAmmoBody();
        if (!body) return;

        if (phase === 'load') {
            if (controlsLoaded(piece, inputs)) {
                setControls();
                phase = 'balance';
            }
        } else if (phase === 'balance') {
            const done = balance(body) && controlsSettled(piece, inputs);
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
