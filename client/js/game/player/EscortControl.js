import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {MATH} from "../../application/MATH.js";
import {bodyTransformToObj3d, getBodyVelocity} from "../../application/utils/PhysicsUtils.js";
import {waterDrag} from "../pieces/ShipHelm.js";

// A ship that keeps its station on the carrier: a place in the carrier's own axes (+X to port, +Z ahead), given by the
// escort entry of its game:ScenarioControllable. It has the ship's helm (ShipHelm), steers and sets its speed for it, as a ship would.

const GET_UNDER_WAY = 8;    // s after it is put on station in which it has the carrier's speed: both start together
const CLOSE_IN = 0.03;      // m/s faster or slower for every metre behind or ahead of the station
const SIDE_RANGE = 300;     // m to the side of the station where the course is a radian off the carrier's
const MAX_COURSE = 0.35;    // rad off the carrier's course
const TURN_GAIN = 0.15;     // 1/s
const MAX_TURN = 0.03;      // rad/s

const flat = (vec) => vec.setY(0).normalize();

class EscortControl {
    constructor(ship, carrier, station) {
        const helm = ship.helm, {forward, left, velocity, pose} = helm;
        const carrierForward = new Vector3(), carrierLeft = new Vector3();
        const target = new Vector3(), course = new Vector3(), carrierVelocity = new Vector3();
        const at = new Vector3();
        const carrierPose = new Object3D();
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

        function step() {
            if (ship.closed) return close();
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
                helm.call.setEngineLoad(speed * waterDrag(speed));
                return sailWithCarrier(body, body.getLinearVelocity().y());
            }

            helm.call.sample(body);
            target.sub(pose.position).setY(0); // from the ship to its station

            const wanted = MATH.clamp(carrierVelocity.dot(forward) + target.dot(forward) * CLOSE_IN, 0, helm.maxSpeed);

            const side = MATH.clamp(target.dot(carrierLeft) / SIDE_RANGE, -MAX_COURSE, MAX_COURSE);
            course.copy(carrierForward).addScaledVector(carrierLeft, side).normalize();
            const offCourse = Math.atan2(course.dot(left), course.dot(forward));
            const turn = MATH.clamp(offCourse * TURN_GAIN, -MAX_TURN, MAX_TURN);
            helm.call.steer(body, wanted, turn);
        }

        function close() {
            AmmoAPI.unregisterPhysicsStepCallback(step);
        }

        AmmoAPI.registerPhysicsStepCallback(step);
    }
}

export { EscortControl };
