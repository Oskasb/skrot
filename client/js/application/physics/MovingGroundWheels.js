import {Vector3} from "../../../../libs/three/Three.Core.js";
import {MATH} from "../MATH.js";

// The wheels of a vehicle on ground that moves: the deck of a ship. Bullet's raycast vehicle takes the ground for
// standing still, so its brakes and tyres would hold on to the sea while the deck slides away below. On a moving body
// this takes over the grip of the tyres and the brakes, measured against the ground at each wheel; on standing ground
// Bullet does it as always.

const MOVING = 0.2;         // m/s of the ground at the wheel, from which it counts as moving
const LOOK = 0.4;           // m above and below the contact, where the ground body is looked for

const point = new Vector3();
const down = new Vector3(0, -2 * LOOK, 0);
const hitPos = new Vector3();
const hitNormal = new Vector3();
const groundVel = new Vector3();
const slip = new Vector3();
const forward = new Vector3();
const side = new Vector3();
const normal = new Vector3();
const impulse = new Vector3();
const arm = new Vector3();

/** Velocity of a body at a world point, into out. */
function velocityAt(body, at, out) {
    const v = body.getLinearVelocity(), w = body.getAngularVelocity(), c = body.getWorldTransform().getOrigin();
    const x = at.x - c.x(), y = at.y - c.y(), z = at.z - c.z();
    return out.set(v.x() + w.y() * z - w.z() * y, v.y() + w.z() * x - w.x() * z, v.z() + w.x() * y - w.y() * x);
}

class MovingGroundWheels {
    /**
     * @param {btRaycastVehicle} vehicle
     * @param {btRigidBody} body  its chassis
     */
    constructor(vehicle, body) {
        const Ammo = AmmoAPI.getAmmo();
        const count = vehicle.getNumWheels();
        const grips = [];
        for (let i = 0; i < count; i++) grips[i] = vehicle.getWheelInfo(i).get_m_frictionSlip();
        let taken = false;
        this.along = 0;         // m/s of the ground below it, along the vehicle; 0 on standing ground

        function setTaken(on) {
            if (on === taken) return;
            taken = on;
            for (let i = 0; i < count; i++) vehicle.getWheelInfo(i).set_m_frictionSlip(on ? 0 : grips[i]);
        }

        /** The moving body below the wheels, or null. */
        function findGround() {
            for (let i = 0; i < count; i++) {
                const ray = vehicle.getWheelInfo(i).get_m_raycastInfo();
                if (!ray.get_m_isInContact()) continue;
                const p = ray.get_m_contactPointWS();
                point.set(p.x(), p.y() + LOOK, p.z());
                const hit = AmmoAPI.raycastPhysicsWorld(point, down, hitPos, hitNormal);
                if (!hit || hit.body.isStaticObject()) return null;
                const ground = Ammo.castObject(hit.body, Ammo.btRigidBody);
                if (Ammo.getPointer(ground) === Ammo.getPointer(body)) return null;
                return velocityAt(ground, hitPos, groundVel).length() > MOVING ? ground : null;
            }
            return null;
        }

        /**
         * Every physics step.
         * @param {number} mass  of the vehicle
         * @param {number} brake  impulse a braked wheel can give in a step, as Bullet's setBrake
         * @param {number[]} [push]  impulse of the engine on each wheel in the step (WheelDrive)
         */
        this.update = function(stepTime, mass, brake, push) {
            const ground = findGround();
            setTaken(ground !== null);
            this.along = 0;
            if (ground === null) return;
            const center = body.getWorldTransform().getOrigin();
            const share = mass / count;
            for (let i = 0; i < count; i++) {
                const info = vehicle.getWheelInfo(i);
                const ray = info.get_m_raycastInfo();
                if (!ray.get_m_isInContact()) continue;
                const p = ray.get_m_contactPointWS(), n = ray.get_m_contactNormalWS(), a = ray.get_m_wheelAxleWS();
                point.set(p.x(), p.y(), p.z());
                normal.set(n.x(), n.y(), n.z());
                side.set(a.x(), a.y(), a.z()).addScaledVector(normal, -(a.x() * normal.x + a.y() * normal.y + a.z() * normal.z)).normalize();
                forward.crossVectors(side, normal);
                velocityAt(ground, point, groundVel);
                velocityAt(body, point, slip).sub(groundVel);
                const sideways = -slip.dot(side) * share * 0.5; // half of it each step: the wheels share the body
                const rolling = MATH.clamp(-slip.dot(forward) * share, -brake, brake) + (push ? push[i] : 0);
                this.along = groundVel.dot(forward);
                impulse.copy(side).multiplyScalar(sideways).addScaledVector(forward, rolling);
                impulse.clampLength(0, info.get_m_wheelsSuspensionForce() * grips[i] * stepTime);
                // Low on the body, as Bullet's roll influence does: the full lever would tip it over.
                arm.set(point.x - center.x(), (point.y - center.y()) * info.get_m_rollInfluence(), point.z - center.z());
                AmmoAPI.applyForceAtPointToBody(impulse, arm, body);
                // Bullet turned the wheel by the chassis' way over standing ground.
                info.set_m_rotation(info.get_m_rotation() - groundVel.dot(forward) * stepTime / info.get_m_wheelsRadius());
            }
        };
    }
}

export {MovingGroundWheels, velocityAt}
