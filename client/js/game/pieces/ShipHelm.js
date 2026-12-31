import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {ENUMS} from "../../application/ENUMS.js";
import {MATH} from "../../application/MATH.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {bodyTransformToObj3d, getBodyVelocity} from "../../application/utils/PhysicsUtils.js";
import {activatePhysicsProbe} from "../../application/physics/PhysicsLodGrid.js";

// What moves a ship (a Piece doc with "ship"): engines that push it to a speed and a rudder that turns it. The helm is
// the player's (INPUT_POWER, INPUT_ROLL), or EscortControl's for a ship that sails with the carrier.

const SPEED_GAIN = 0.2;     // 1/s
const MAX_ACCELERATION = 0.4;
const RUDDER_GAIN = 2;      // 1/s
const KEEL_GAIN = 0.5;      // 1/s, how fast the keel stops sideways motion
const RUDDER_ARM = 60;      // m before and behind the middle
const YAW_INERTIA = 2900;   // m2, of a hull 185 m long: length2 / 12
const STEERAGE_WAY = 5;     // m/s from which on the rudder has its full effect
const ASTERN = 0.4;         // of the speed ahead

const SMOKE = 'DYNAMIC_SMOKE'; // the ship's funnels, if it has them: they follow the load of its engines

// The deceleration, per m/s, of a body in water: the damping ControllableForceProcessor gives it, which Bullet applies as
// (1 - damping) ^ seconds. The engines make up for it.
const waterDrag = (speed) => -Math.log(1 - Math.min(0.1 + 0.04 * speed, 0.95));

const flat = (vec) => vec.setY(0).normalize();

class ShipHelm {
    constructor(ship, {maxSpeed, maxTurn}) {
        const forward = new Vector3(), left = new Vector3(), velocity = new Vector3();
        const impulse = new Vector3(), at = new Vector3();
        const pose = new Object3D();
        const fullLoad = maxSpeed * waterDrag(maxSpeed);
        this.maxSpeed = maxSpeed;
        this.pose = pose;           // of the body, with forward, left and velocity: as of the last sample()
        this.forward = forward;
        this.left = left;
        this.velocity = velocity;

        function push(body, direction, amount, arm) {
            impulse.copy(direction).multiplyScalar(amount);
            AmmoAPI.applyForceAtPointToBody(impulse, at.copy(forward).multiplyScalar(arm), body);
        }

        function setEngineLoad(acceleration) {
            const smoke = ship.assetInstance.getControlDynamic(SMOKE);
            if (smoke) smoke.setTargetState(MATH.clamp(Math.abs(acceleration) / fullLoad, 0.05, 1));
        }

        function sample(body) {
            bodyTransformToObj3d(body, pose);
            flat(forward.set(0, 0, 1).applyQuaternion(pose.quaternion));
            left.set(forward.z, 0, -forward.x);
            velocity.copy(getBodyVelocity(body));
        }

        /** One physics step towards a speed (m/s ahead) and a turn (rad/s to port); after sample(). */
        function steer(body, wanted, turn) {
            const impulsePerMetre = ship.getMass() * AmmoAPI.getStepTime(); // impulse of one step at 1 m/s2
            const speed = velocity.dot(forward);
            const acceleration = MATH.clamp((wanted - speed) * SPEED_GAIN, -MAX_ACCELERATION, MAX_ACCELERATION);
            const thrust = acceleration + speed * waterDrag(velocity.length()); // m/s2
            setEngineLoad(thrust);
            push(body, forward, thrust * impulsePerMetre, 0);
            push(body, left, -velocity.dot(left) * KEEL_GAIN * impulsePerMetre, 0);
            const rudder = (turn - body.getAngularVelocity().y()) * RUDDER_GAIN * YAW_INERTIA * impulsePerMetre / (2 * RUDDER_ARM);
            push(body, left, rudder, RUDDER_ARM);
            push(body, left, -rudder, -RUDDER_ARM);
        }

        function step() {
            if (ship.closed) return AmmoAPI.unregisterPhysicsStepCallback(step);
            ship.assetInstance.status.setStatusKey(ENUMS.InstanceStatus.RADAR_SPIN, getFrame().gameTime);
            const body = ship.getAmmoBody();
            if (!body || ship.isEscort) return;
            sample(body);
            activatePhysicsProbe(pose.position); // the ground it can run onto
            const order = ship.inputs['INPUT_POWER'] ? ship.getInputState('INPUT_POWER') : 0;
            const helm = ship.inputs['INPUT_ROLL'] ? ship.getInputState('INPUT_ROLL') : 0;
            const way = MATH.clamp(velocity.dot(forward) / STEERAGE_WAY, -1, 1);
            steer(body, order * maxSpeed * (order < 0 ? ASTERN : 1), -helm * maxTurn * way);
        }

        this.call = {sample, steer, setEngineLoad};
        AmmoAPI.registerPhysicsStepCallback(step);
    }
}

export {ShipHelm, waterDrag};
