import {ENUMS} from "../../application/ENUMS.js";
import {MATH} from "../../application/MATH.js";
import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {machAtAltitude} from "../../application/physics/Atmosphere.js";
import {addPrerenderCallback, unregisterPrerenderCallback} from "../../application/utils/FrameCallbacks.js";

let tempQuat = new Quaternion();
let tempVec = new Vector3();

// A piece's flight schedule (game:FlightSchedule, its Piece doc's flightSchedule): instance statuses set from the
// Mach number and the stick, read by the piece's dynamics. A piece without one (or before it loads) skips it.
function applyFlightSchedule(controllable, assetStatus, mach) {
    const schedule = controllable.flightSchedule;
    if (!schedule) return;

    // A piece with a brake control (INPUT_BRAKE) sets STATUS_BRAKE from it; the auto-brake is for the others.
    const autoBrake = schedule['autoBrake'];
    if (autoBrake && !controllable.controlStates['INPUT_BRAKE']) {
        // bothWays: a throttle that also reverses (below 0) releases the brake either way.
        const rawThrottle = assetStatus.getStatus(ENUMS.InstanceStatus.STATUS_THROTTLE);
        const throttle = autoBrake.bothWays ? Math.abs(rawThrottle) : rawThrottle;
        if (throttle < autoBrake.throttleBelow) {
            assetStatus.setStatusKey(ENUMS.InstanceStatus.STATUS_BRAKE, (autoBrake.throttleBelow - throttle)*autoBrake.gain);
        } else {
            assetStatus.setStatusKey(ENUMS.InstanceStatus.STATUS_BRAKE, 0);
        }
    }
    const pitchInput = assetStatus.getStatus(ENUMS.InstanceStatus.STATUS_PITCH_INPUT);

    const slats = schedule['slats'];
    if (slats) {
        if (pitchInput > slats.pitchInputAbove && mach < slats.machBelow) {
            assetStatus.setStatusKey(ENUMS.InstanceStatus.SLAT_ENGAGE, 1);
        } else {
            assetStatus.setStatusKey(ENUMS.InstanceStatus.SLAT_ENGAGE, 0);
        }
    }

    // Set only inside the Mach range (it holds its last value outside it), and not clamped: the game called
    // MATH.clamp without bounds here, which returns the value unchanged.
    const canards = schedule['canards'];
    if (canards && MATH.valueIsBetween(mach, canards.machMin, canards.machMax)) {
        assetStatus.setStatusKey(ENUMS.InstanceStatus.CANARD_ENGAGE, Math.abs(pitchInput)*canards.pitchGain);
    }

    const sweep = schedule['sweep'];
    if (sweep) {
        if (mach > sweep.machStart) {
            assetStatus.setStatusKey(ENUMS.InstanceStatus.SWEEP_ENGAGE, MATH.clamp(MATH.calcFraction(sweep.machStart, sweep.machFull, mach), 0, 1));
        } else {
            assetStatus.setStatusKey(ENUMS.InstanceStatus.SWEEP_ENGAGE, 0);
        }
    }

    // The first step whose machBelow is above the Mach number gives the flap setting; past the last, otherwise.
    const flaps = schedule['flaps'];
    if (flaps) {
        let value = flaps.otherwise;
        for (let i = 0; i < flaps.steps.length; i++) {
            if (mach < flaps.steps[i].machBelow) {
                value = flaps.steps[i].value;
                break;
            }
        }
        assetStatus.setStatusKey(ENUMS.InstanceStatus.FLAP_ENGAGE, value);
    }
}

function sampleSpatialState(controllable) {
    let rootNode = controllable.getObj3d();
    tempQuat.copy(rootNode.quaternion)

    let pitch = MATH.horizonAttitudeFromQuaternion(rootNode.quaternion) //  + MATH.HALF_PI // MATH.pitchFromQuaternion(rootNode.quaternion);
    let roll = MATH.rollAttitudeFromQuaternion(rootNode.quaternion);
    let yaw = MATH.compassAttitudeFromQuaternion(rootNode.quaternion);

 //   roll = rootNode.rotation.z;

    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_PITCH, pitch);
    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_ROLL, roll);
    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_YAW, yaw);
    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_ELEVATION, Math.round(rootNode.position.y));
    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_ANGLE_NORTH, yaw);
    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_ANGLE_EAST, MATH.angleInsideCircle(yaw+MATH.HALF_PI));
    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_ANGLE_SOUTH, MATH.angleInsideCircle(yaw+MATH.HALF_PI*2));
    controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_ANGLE_WEST, MATH.angleInsideCircle(yaw-MATH.HALF_PI));

    // The physics body arrives after the asset instance (its model can already be loaded): wait for it.
    if (controllable.assetInstance && controllable.assetInstance.getObj3d().userData.body) {
        const ammoVel = controllable.assetInstance.getObj3d().userData.body.getLinearVelocity();
        const assetStatus = controllable.assetInstance.status;
        tempVec.set(ammoVel.x(), ammoVel.y(), ammoVel.z());
        const mach = machAtAltitude(assetStatus.getStatus(ENUMS.InstanceStatus.SPEED_AIR), rootNode.position.y)
        controllable.setStatusKey(ENUMS.ControllableStatus.SPEED_MACH, MATH.numberToDigits(mach, 2, 2));
        controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_SPEED, MATH.numberToDigits(MATH.mpsToKmph(assetStatus.getStatus(ENUMS.InstanceStatus.SPEED_AIR)), 0));
        controllable.setStatusKey(ENUMS.ControllableStatus.STATUS_CLIMB_RATE, MATH.numberToDigits(ammoVel.y(), 1, 1));

        applyFlightSchedule(controllable, assetStatus, mach);

    }

}

function processControllableStatus(controllable) {
    sampleSpatialState(controllable)
}


class ControllableStatusProcessor {

    constructor(controllable) {


        for (let key in ENUMS.ControllableStatus) {
            controllable.setStatusKey(ENUMS.ControllableStatus[key], 0);
        }

        function updateControllableStatus() {
            processControllableStatus(controllable)
            if (controllable.instruments) controllable.instruments.update();
        }

        addPrerenderCallback(updateControllableStatus)

        this.close = function() {
            unregisterPrerenderCallback(updateControllableStatus);
        };
    }
}

export { ControllableStatusProcessor }