import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {ENUMS} from "../../application/ENUMS.js";
import {MATH} from "../../application/MATH.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {bodyTransformToObj3d, getBodyVelocity} from "../../application/utils/PhysicsUtils.js";

// A ship that keeps its station on the carrier: a place in the carrier's own axes (+X to port, +Z ahead), given by the
// escort entry of its game:ScenarioControllable. It steers and sets its speed for it, as a ship would.

const GET_UNDER_WAY = 8;    // s after it is put on station in which it has the carrier's speed: both start together
const MAX_SPEED = 17;       // m/s, 33 knots
const CLOSE_IN = 0.03;      // m/s faster or slower for every metre behind or ahead of the station
const SPEED_GAIN = 0.2;     // 1/s
const MAX_ACCELERATION = 0.4;
const SIDE_RANGE = 300;     // m to the side of the station where the course is a radian off the carrier's
const MAX_COURSE = 0.35;    // rad off the carrier's course
const TURN_GAIN = 0.15;     // 1/s
const MAX_TURN = 0.03;      // rad/s
const RUDDER_GAIN = 2;      // 1/s
const KEEL_GAIN = 0.5;      // 1/s, how fast the keel stops sideways motion
const RUDDER_ARM = 60;      // m before and behind the middle
const YAW_INERTIA = 2900;   // m2, of a hull 185 m long: length2 / 12

// The deceleration, per m/s, of a body in water: the damping ControllableForceProcessor gives it, which Bullet applies as
// (1 - damping) ^ seconds. The engines make up for it.
const waterDrag = (speed) => -Math.log(1 - Math.min(0.1 + 0.04 * speed, 0.95));

const SMOKE = 'DYNAMIC_SMOKE'; // the ship's funnels, if it has them: they follow the load of its engines
const FULL_LOAD = MAX_SPEED * waterDrag(MAX_SPEED);

const flat = (vec) => vec.setY(0).normalize();

class EscortControl {
    constructor(ship, carrier, station) {
        const forward = new Vector3(), left = new Vector3(), carrierForward = new Vector3(), carrierLeft = new Vector3();
        const target = new Vector3(), course = new Vector3(), velocity = new Vector3(), carrierVelocity = new Vector3();
        const impulse = new Vector3(), at = new Vector3();
        const pose = new Object3D(), carrierPose = new Object3D();
        let onStation = false;
        let sailed = 0;             // s

        function sailWithCarrier(body, y) {
            const vec = AmmoAPI.getAuxVector3();
            vec.setValue(carrierVelocity.x, y, carrierVelocity.z);
            body.setLinearVelocity(vec);
        }

        function placeOnStation(body) {
            pose.position.copy(target);
            pose.quaternion.setFromAxisAngle(at.set(0, 1, 0), Math.atan2(carrierForward.x, carrierForward.z));
            AmmoAPI.setBodyTransform(body, pose.position, pose.quaternion);
            sailWithCarrier(body, 0);
            onStation = true;
        }

        function push(body, direction, amount, arm) {
            impulse.copy(direction).multiplyScalar(amount);
            AmmoAPI.applyForceAtPointToBody(impulse, at.copy(forward).multiplyScalar(arm), body);
        }

        function setEngineLoad(acceleration) {
            const smoke = ship.assetInstance.getControlDynamic(SMOKE);
            if (smoke) smoke.setTargetState(MATH.clamp(acceleration / FULL_LOAD, 0.05, 1));
        }

        function step() {
            if (ship.closed) return close();
            ship.assetInstance.status.setStatusKey(ENUMS.InstanceStatus.RADAR_SPIN, getFrame().gameTime);
            const body = ship.getAmmoBody();
            const carrierBody = carrier.getAmmoBody();
            if (!body || !carrierBody || carrier.closed) return;

            bodyTransformToObj3d(carrierBody, carrierPose);
            flat(carrierForward.set(0, 0, 1).applyQuaternion(carrierPose.quaternion));
            carrierLeft.set(carrierForward.z, 0, -carrierForward.x);
            carrierVelocity.copy(getBodyVelocity(carrierBody)).setY(0);
            target.copy(carrierPose.position).addScaledVector(carrierLeft, station[0]).addScaledVector(carrierForward, station[2]).setY(station[1]);
            if (!onStation) return placeOnStation(body);

            sailed += AmmoAPI.getStepTime();
            if (sailed < GET_UNDER_WAY) {
                const speed = carrierVelocity.length();
                setEngineLoad(speed * waterDrag(speed));
                return sailWithCarrier(body, body.getLinearVelocity().y());
            }

            bodyTransformToObj3d(body, pose);
            flat(forward.set(0, 0, 1).applyQuaternion(pose.quaternion));
            left.set(forward.z, 0, -forward.x);
            velocity.copy(getBodyVelocity(body));
            target.sub(pose.position).setY(0); // from the ship to its station

            const impulsePerMetre = ship.getMass() * AmmoAPI.getStepTime(); // impulse of one step at 1 m/s2

            const speed = velocity.dot(forward);
            const wanted = MATH.clamp(carrierVelocity.dot(forward) + target.dot(forward) * CLOSE_IN, 0, MAX_SPEED);
            const acceleration = MATH.clamp((wanted - speed) * SPEED_GAIN, -MAX_ACCELERATION, MAX_ACCELERATION);
            const thrust = acceleration + speed * waterDrag(velocity.length()); // m/s2
            setEngineLoad(thrust);
            push(body, forward, thrust * impulsePerMetre, 0);
            push(body, left, -velocity.dot(left) * KEEL_GAIN * impulsePerMetre, 0);

            const side = MATH.clamp(target.dot(carrierLeft) / SIDE_RANGE, -MAX_COURSE, MAX_COURSE);
            course.copy(carrierForward).addScaledVector(carrierLeft, side).normalize();
            const offCourse = Math.atan2(course.dot(left), course.dot(forward));
            const turn = MATH.clamp(offCourse * TURN_GAIN, -MAX_TURN, MAX_TURN);
            const rudder = (turn - body.getAngularVelocity().y()) * RUDDER_GAIN * YAW_INERTIA * impulsePerMetre / (2 * RUDDER_ARM);
            push(body, left, rudder, RUDDER_ARM);
            push(body, left, -rudder, -RUDDER_ARM);
        }

        function close() {
            AmmoAPI.unregisterPhysicsStepCallback(step);
        }

        AmmoAPI.registerPhysicsStepCallback(step);
    }
}

export { EscortControl };
