// The engine, brakes and steering of a car ("drive" of a physics:PhysicalBody), through the wheels of Bullet's raycast
// vehicle: the tyres push the car, so it turns where its front wheels point, and spins or slides when they ask for more
// than their grip. Vehicles without it only roll: aircraft are pushed by their engines.

const DEGREES = Math.PI / 180;
const TURNING = 1;          // m/s: slower than this the gear is changed at once, faster the other way brakes first
const LIMITER = 0.1;        // of the top speed: over it the engine lets go

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** N at the wheels. throttle: -1 to 1, speed: m/s ahead (the throttle does not go against it). */
function engineForce(drive, throttle, speed) {
    const top = throttle < 0 ? drive.reverse_speed : drive.top_speed;
    const going = Math.abs(speed);
    return throttle * Math.min(drive.force, drive.power / Math.max(going, 1)) * clamp((top - going) / (top * LIMITER), 0, 1);
}

/** rad at full lock: less the faster it goes, as nobody turns the wheel all the way at speed. */
function steeringLock(drive, speed) {
    const part = clamp(Math.abs(speed) / drive.top_speed, 0, 1);
    return (drive.steer_slow + (drive.steer_fast - drive.steer_slow) * Math.sqrt(part)) * DEGREES;
}

class WheelDrive {
    /**
     * @param {btRaycastVehicle} vehicle  @param {btRigidBody} body  its chassis
     * @param {object} config  of the physics:PhysicalBody: drive and wheels
     */
    constructor(vehicle, body, {drive, wheels}) {
        const driven = wheels.map((wheel) => wheel.driven === true);
        const share = 1 / Math.max(1, driven.filter(Boolean).length);

        function forwardSpeed() {
            const v = body.getLinearVelocity(), q = body.getWorldTransform().getRotation();
            const x = q.x(), y = q.y(), z = q.z(), w = q.w();
            return 2 * (x * z + w * y) * v.x() + 2 * (y * z - w * x) * v.y() + (1 - 2 * (x * x + y * y)) * v.z();
        }

        /**
         * Every physics step, before Bullet's.
         * @param {number} groundSpeed  m/s of the ground below it, along the car (a deck)
         * @returns {{brake: number, push: number[]}}  impulse of the brake and engine of each wheel in this step
         */
        this.update = function(stepTime, mass, {throttle, brake, steering}, groundSpeed = 0) {
            const speed = forwardSpeed() - groundSpeed;
            let asked = clamp(throttle, -1, 1), braked = clamp(brake, 0, 1);
            if (asked * speed < 0 && Math.abs(speed) > TURNING) {
                braked = Math.max(braked, Math.abs(asked));
                asked = 0;
            }
            const force = engineForce(drive, asked, speed) * share;
            const impulse = braked * drive.brake * mass / wheels.length * stepTime;
            const lock = steeringLock(drive, speed) * clamp(steering, -1, 1);
            const push = [];
            for (let i = 0; i < wheels.length; i++) {
                const engine = driven[i] && braked === 0 ? force : 0;
                vehicle.applyEngineForce(-engine, i); // Bullet's forward is the other way with these axles
                vehicle.setBrake(impulse, i);
                if (wheels[i].front) vehicle.setSteeringValue(lock, i);
                push.push(engine * stepTime);
            }
            return {brake: impulse, push};
        };
    }
}

export {WheelDrive, engineForce, steeringLock};
