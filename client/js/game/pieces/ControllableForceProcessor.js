import {Object3D, Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {applyActivationProbe, getBodyVelocity} from "../../application/utils/PhysicsUtils.js";
import {ENUMS} from "../../application/ENUMS.js";
import {evt} from "../../application/event/evt.js";
import {MATH} from "../../application/MATH.js";
import {getSetting} from "../../application/utils/StatusUtils.js";
import {radToDeg} from "../../../../libs/three/math/MathUtils.js";
import {activatePhysicsProbe} from "../../application/physics/PhysicsLodGrid.js";

let frameTransform = new Object3D();
let pointTransform = new Object3D();
let rootTransform = new Object3D();
let tempObj = new Object3D();
let tempObj2 = new Object3D();
let tempVec = new Vector3();
let tempVec1 = new Vector3();
let tempVec2 = new Vector3();
let surfaceUp = new Vector3();

let tempQuat = new Quaternion();

let forceSum = new Vector3();
let torqueSum = new Vector3();
let dragTorqueSum = new Vector3();
let boostTorque = new Vector3();

let surfaceForwardVec3 = new Vector3();
let tempForwardVec3 = new Vector3();

let localLift = new Vector3();
let localDrag = new Vector3();
let localSlip = new Vector3();
let localUp = new Vector3();

// Aerodynamic constants of a surface (vehicles:Surface); a surface doc can set each. The torque boost is read from
// the root surface (the one with root: true, which also gives the frame the other surfaces are measured in).
const SURFACE_AERO_DEFAULTS = {
    liftFactor: 1.2,    // lift = liftFactor * curveLift(aoa) * v² * area * density
    inducedDrag: 4.5,   // induced drag = lift² / (inducedDrag * density * v² * span * 3.14)
    baseDrag: 0.1,      // base drag = span * height * v² * density * baseDrag
    torqueBoost: {input: 1000, speed: 200} // TORQUE_BOOST setting: mass * (input * boost + speed * |v|/√2)
};

/**
 * The body as physics has it now. Its motion state (bodyTransformToObj3d, for drawing) is a step behind, and forces from
 * an attitude that old feed a swing instead of damping it.
 */
function bodyNow(body, obj3d) {
    const transform = body.getWorldTransform();
    const p = transform.getOrigin();
    const q = transform.getRotation();
    obj3d.position.set(p.x(), p.y(), p.z());
    obj3d.quaternion.set(q.x(), q.y(), q.z(), q.w());
}

function surfaceAero(surface, key) {
    const value = surface.json[key];
    return typeof value === 'number' ? value : SURFACE_AERO_DEFAULTS[key];
}

function torqueBoostOf(surface, key) {
    const boost = surface && surface.json['torqueBoost'];
    return boost && typeof boost[key] === 'number' ? boost[key] : SURFACE_AERO_DEFAULTS.torqueBoost[key];
}

class ControllableForceProcessor {
    constructor(controllablePiece) {

        let stepTime = 0;
        let speedSq = 0;

        function applyEngineForce(point, prop, stateValue, body) {

            // Thrust from the engine state (envelope: dry power and afterburner stages); its exhaust follows the state.
            let force = prop.updateState(stateValue).thrust * stepTime
            prop.updateExhaust(controllablePiece);
            tempVec1.set(0, 0, -force);

            point.updateDynamicPoint();
            // Against the drawn model the point follows, not the body, which is ahead of it (see PieceSurface).
            MATH.transformToLocalSpace(point.getObj3d(), controllablePiece.getObj3d(), pointTransform)
            tempVec1.applyQuaternion(pointTransform.quaternion)
            MATH.addToTorqueVec(tempVec1, pointTransform.position, torqueSum)

            tempVec1.applyQuaternion(frameTransform.quaternion)
            forceSum.add(tempVec1);

        //    tempVec2.copy(pointTransform.position).multiplyScalar(force*0.0);
        //    torqueSum.add(tempVec2)

            if (getSetting(ENUMS.Settings.SHOW_FLIGHT_FORCES) !== 0) {
                pointTransform.position.applyQuaternion(frameTransform.quaternion);
                pointTransform.position.add(frameTransform.position);
                evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos:pointTransform.position, size:0.4, color:'YELLOW'});
                tempVec1.multiplyScalar(0.01);

                tempVec1.add(pointTransform.position);
                evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:pointTransform.position, to:tempVec1, color:'YELLOW'});
            }

        }

        function updatePropulsion(body) {

            forceSum.set(0, 0, 0);
            torqueSum.set(0, 0, 0)

            let propulsion = controllablePiece.propulsion;
            for (let key in propulsion) {
                let prop = propulsion[key];
                let point = controllablePiece.getDynamicPoint(key);
                if (point) {
                    let ctrlDyn = controllablePiece.getControlByName(key)
                    if (ctrlDyn) {
                        let stateValue = ctrlDyn.state.value;
                        if (typeof stateValue === 'number') {
                            applyEngineForce(point, prop, ctrlDyn.state.value, body)
                        } else {
                            console.log("Bad state value applyEngineForce");
                        }
                    }
                }
            }

            // The engine torque is summed in the body frame (point offsets x local thrust); applyTorque takes world space.
            // It is also built from the thrust impulse (force * stepTime), while applyTorque takes a torque that Bullet
            // integrates over the step, so divide the step time back out.
            torqueSum.applyQuaternion(frameTransform.quaternion);
            if (stepTime > 0) torqueSum.divideScalar(stepTime);
            AmmoAPI.applyForceAndTorqueToBody(forceSum, torqueSum, body);

        }

        function applySurfaceForces() {

        }

        function update() {

            let body = controllablePiece.getAmmoBody();
            if (!body) {
                return;
            }
            controllablePiece.resolveMirroredSurfaces();
            stepTime = AmmoAPI.getStepTime();
            let airDensity = MATH.valueFromCurve(controllablePiece.getStatus(ENUMS.ControllableStatus.STATUS_ELEVATION), MATH.curves["densityByAlt"]);
            let liftCoeff = 1;

            let mass = controllablePiece.getMass();
            let surfaces = controllablePiece.surfaces;
            let velocity = getBodyVelocity(body);

            bodyNow(body, frameTransform);
            updatePropulsion(body);

            tempForwardVec3.copy(velocity).normalize();

            localUp.set(0, 1, 0);
            localUp.applyQuaternion(frameTransform.quaternion)

            speedSq = velocity.lengthSq();
            let speed = MATH.curveSqrt(speedSq)

            let frameSpeed = speed;

            let inputYaw = controllablePiece.getControlStateValue('INPUT_YAW');
            let inputRoll = controllablePiece.getControlStateValue('INPUT_ROLL');
            let inputPitch = controllablePiece.getControlStateValue('INPUT_PITCH');

            forceSum.set(0, 0, 0);
            torqueSum.set(0, 0, 0)
            tempVec1.set(0, 0, 0);
            dragTorqueSum.set(0, 0, 0)

            let addUpForce = mass*MATH.curveQuad(getSetting(ENUMS.Settings.ADD_SURFACE_UP_FORCE) * 0.01);


            let rootSurface = null;

            for (let key in surfaces) {
                let surface = surfaces[key];
                let point = controllablePiece.getDynamicPoint(key);
                if (point) {
                    if (surface.json['root'] === true) {
                        rootSurface = surface;
                        point.updateDynamicPoint();
                        surface.updateSurfacePointStatus(point, frameTransform);
                        rootTransform.quaternion.copy(frameTransform.quaternion)
                        rootTransform.position.copy(frameTransform.position);
                        activatePhysicsProbe(frameTransform.position)
                        let aoaX = surface.getStatus(ENUMS.SurfaceStatus.AOA_X)
                        let aoaY = surface.getStatus(ENUMS.SurfaceStatus.AOA_Y)

                        controllablePiece.setStatusKey(ENUMS.ControllableStatus.STATUS_AOA_X, MATH.numberToDigits(radToDeg(aoaX), 1, 1));
                        controllablePiece.setStatusKey(ENUMS.ControllableStatus.STATUS_AOA_Y, MATH.numberToDigits(radToDeg(aoaY), 1, 1));
                        controllablePiece.setStatusKey(ENUMS.ControllableStatus.STATUS_FORCE_G, MATH.numberToDigits(surface.acc.length()  + 1, 1, 1));
                    }
                }
            }


            for (let key in surfaces) {

                let surface = surfaces[key];
                let point = controllablePiece.getDynamicPoint(key);
                if (point) {

                    if (surface.json['root'] !== true) {
                        point.updateDynamicPoint();
                        let surface = surfaces[key];
                        surface.updateSurfacePointStatus(point, rootTransform);
                    }

                    let globalPoint = point.getObj3d();

                    localLift.set(0, 0, 0);
                    localSlip.set(0, 0, 0);
                    tempVec1.copy(surface.velocity);
                    speedSq = tempVec1.lengthSq();
                    localDrag.copy(tempVec1).normalize();

                    applyActivationProbe(globalPoint.position, tempVec1, controllablePiece.getMass())

                    let liftX = 0;
                    let liftY = 0;
                    let inducedDrag = 0;

                    let baseDrag = 0;

                    if (surface.scale.x > 0) {

                        let aoaX = surface.getStatus(ENUMS.SurfaceStatus.AOA_X)
                        let surfaceArea = surface.scale.x * surface.scale.z;
                        const aeroLift = surfaceAero(surface, 'liftFactor') * MATH.curveLift(aoaX) * speedSq * surfaceArea * airDensity;
                        // This step's lift as it is. Averaged with the last step's, as it was, it lags the motion it
                        // answers, and at speed that feeds a pitch swing (a light missile tumbled).
                        liftY = aeroLift + addUpForce * 5 //*  surfaceArea * 0.1 // * surfaceArea // *0.5;

                        let inducedForcesSQ = aeroLift*aeroLift;
                        if (speedSq > 0.0001) { // 0/0 at standstill would turn every force into NaN
                            inducedDrag += inducedForcesSQ / (surfaceAero(surface, 'inducedDrag') * airDensity * speedSq * surface.scale.x * 3.14)
                        }
                        baseDrag += surface.scale.x*surface.scale.y * speedSq * airDensity * surfaceAero(surface, 'baseDrag');
                    }

                    if (surface.scale.y > 0) {
                        let aoaY = surface.getStatus(ENUMS.SurfaceStatus.AOA_Y)
                        let surfaceArea = surface.scale.y * surface.scale.z;
                        liftX = MATH.curveYaw(aoaY) * speedSq * surfaceArea * airDensity // *0.5;
                        let inducedForcesSQ = liftX*liftX;
                    //    inducedDrag += inducedForcesSQ / (5.5 * airDensity * speedSq * surface.scale.y * 3.14)
                    //    baseDrag += surface.scale.x*surface.scale.y * speedSq * airDensity * 0.05;
                    }

                    localLift.set(liftX, liftY, 0);
                    localDrag.multiplyScalar(-(inducedDrag + baseDrag));

                    surface.setStatusKey(ENUMS.SurfaceStatus.LIFT_X, liftX);
                    surface.setStatusKey(ENUMS.SurfaceStatus.LIFT_Y, localLift.y);
                    surface.setStatusKey(ENUMS.SurfaceStatus.DRAG_N, inducedDrag);
                    // 60 is not 1/step (the step is 0.01 s, 1/step = 100): a fixed scale of FORCE_Y, kept as it is.
                    point.status.setStatusKey(ENUMS.PointStatus.FORCE_Y, localLift.y / (mass*60))

                    tempVec2.set(surface.trxLocalObj.position.x, surface.trxLocalObj.position.y, surface.trxLocalObj.position.z);

                    MATH.addToTorqueVec(localLift, tempVec2, torqueSum)
                //    MATH.addToTorqueVec(localDrag, tempVec2, torqueSum)
                    localDrag.multiplyScalar(stepTime);
                    localLift.multiplyScalar(stepTime);

                    localLift.applyQuaternion(rootTransform.quaternion)

                    localLift.add(localDrag);

                    forceSum.add(localLift);

                    if (getSetting(ENUMS.Settings.SHOW_FLIGHT_FORCES) === 1) {

                        tempVec.copy(surface.trxLocalObj.position);
                        tempVec.applyQuaternion(rootTransform.quaternion)
                        tempVec.add(rootTransform.position)
                        evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos:tempVec, size:0.1, color:'RED'});
                   //
                        tempVec2.set(0, liftY, 0);
                        tempVec2.multiplyScalar(0.00002)
                        tempVec2.applyQuaternion(rootTransform.quaternion)
                        tempVec2.add(tempVec)
                        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:tempVec, to:tempVec2, color:'YELLOW'});

                        tempVec2.set(liftX,0,  0);
                        tempVec2.multiplyScalar(0.00005)
                        tempVec2.applyQuaternion(rootTransform.quaternion)
                        tempVec2.add(tempVec)
                        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:tempVec, to:tempVec2, color:'GREEN'});

                        tempVec2.copy(localDrag);
                        tempVec2.multiplyScalar(0.01)
                    //    tempVec2.applyQuaternion(frameTransform.quaternion)
                        tempVec2.add(tempVec)
                        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:tempVec, to:tempVec2, color:'RED'});

                        tempVec2.copy(point.getVel())
                        const spd = tempVec2.length()
                        tempVec2.normalize();
                        tempVec2.multiplyScalar(MATH.curvePow(spd, 0.2)*2);
                        tempVec2.add(tempVec)
                        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:tempVec, to:tempVec2, color:'CYAN'});

                    }
                }
            }

            // TORQUE_BOOST: arcade torque from the stick inputs, in world space, added to the surface torque below.
            boostTorque.set(0, 0, 0);
            let torqueBoost = MATH.curveQuad(getSetting(ENUMS.Settings.TORQUE_BOOST));
            if (torqueBoost !== 0) {
                boostTorque.set(inputPitch, -inputYaw, -inputRoll)
                const inputAmount = boostTorque.lengthSq();
                let cheatTorque = mass * torqueBoostOf(rootSurface, 'input') * torqueBoost * stepTime;
                let speedTorque = mass * torqueBoostOf(rootSurface, 'speed') * MATH.curveSqrt(speedSq*0.5) * stepTime
                boostTorque.multiplyScalar(cheatTorque + speedTorque)
                boostTorque.applyQuaternion(frameTransform.quaternion)
                if (cheatTorque !== 0 && inputAmount > 0.01) {
                    //    AmmoAPI.applyForceAndTorqueToBody(tempVec1, tempVec2, body)
                    //    tempVec1.set(1, 1, 1);
                    //    MATH.addToTorqueVec(tempVec2, tempVec1, torqueSum)
                    if (getSetting(ENUMS.Settings.SHOW_FLIGHT_FORCES) === 1) {
                        //   tempVec2.copy(torqueSum);
                    //    tempVec2.multiplyScalar(0.0001)
                        //    tempVec2.applyQuaternion(frameTransform.quaternion)
                        tempVec2.copy(boostTorque).add(frameTransform.position)
                        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:frameTransform.position, to:tempVec2, color:'GREEN'});
                    }
                }
            }

            let waterContact = controllablePiece.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WATER) || 0;

            AmmoAPI.setBodyDamping(body,   waterContact*0.1+waterContact*speed*0.04, 0.0001 + speed*0.0002 + waterContact*0.3);

            // Aerodynamic torque about the body axes (N·m; the surface torque is summed from forces, before they are
            // scaled to impulses), nose up / nose right positive: auto trim seeks zero.
            controllablePiece.setStatusKey(ENUMS.ControllableStatus.STATUS_TORQUE_PITCH, -torqueSum.x);
            controllablePiece.setStatusKey(ENUMS.ControllableStatus.STATUS_TORQUE_YAW, -torqueSum.y);

            // Pitch rate about the body axis (rad/s, nose up positive): auto trim can hold the nose with it.
            const angularVelocity = body.getAngularVelocity();
            tempVec.set(angularVelocity.x(), angularVelocity.y(), angularVelocity.z());
            tempVec.applyQuaternion(tempQuat.copy(frameTransform.quaternion).conjugate());
            controllablePiece.setStatusKey(ENUMS.ControllableStatus.STATUS_PITCH_RATE, -tempVec.x);

            torqueSum.applyQuaternion(frameTransform.quaternion)
            torqueSum.add(boostTorque);

            dragTorqueSum.applyQuaternion(frameTransform.quaternion)
            dragTorqueSum.multiplyScalar(10)
            //    torqueSum.add(dragTorqueSum);

            // Apply the surface torque (plus any TORQUE_BOOST) itself. It used to be added onto tempVec2, a scratch vector
            // that held the boost torque when TORQUE_BOOST was set, but otherwise the last surface position, and the
            // aircraft's world position on top when SHOW_FLIGHT_FORCES was on. All of that leaked into the torque.
            AmmoAPI.applyForceAndTorqueToBody(forceSum, torqueSum, body)


        }

        AmmoAPI.registerPhysicsStepCallback(update);

        this.close = function() {
            AmmoAPI.unregisterPhysicsStepCallback(update);
        };

    }
}

export { ControllableForceProcessor };