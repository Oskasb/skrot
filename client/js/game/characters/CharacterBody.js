import {Vector3} from "../../../../libs/three/Three.Core.js";
import {DEG2RAD} from "../../../../libs/three/math/MathUtils.js";
import {evt} from "../../application/event/evt.js";
import {ENUMS} from "../../application/ENUMS.js";
import {ACTIVATION_STATE, COLLISION_GROUPS, TERRAIN_DROP} from "../../application/physics/AmmoConstants.js";
import {getPhysicalWorld} from "../../application/utils/PhysicsUtils.js";

// The physics body of a walking character: an upright dynamic capsule that is steered with impulses, so it pushes and
// is pushed by other bodies through Bullet's own contacts. Numbers come from a characters:CharacterMovement document
// and are read at use (the capsule's own dimensions after rebuildShape()).
//
//   - The capsule starts step_height above the feet and rides there on a damped spring, held up by a ball swept down
//     onto the ground. Steps, kerbs and seams between triangles pass under it instead of stopping it.
//   - Movement is relative to what it stands on (a moving deck) and limited by an acceleration; what it stands on gets
//     the opposite impulse.
//   - Ground steeper than max_slope only pushes it away along its normal, so it slides off. At the foot of such a
//     slope, or against a step that is too high, a narrow second ball finds the ground under its centre.
//
//   - Terrain has a wide collision margin around its heightfield, which contacts and sweeps would stand on. It is left out
//     of both and followed with rays, which hit the surface itself.
//
// step() runs once per fixed physics step, before the world steps. Positions given and returned are the feet.

const PROBE_FRACTION = 0.9;     // probe ball radius / capsule radius: it does not catch on walls the capsule touches
const NARROW_FRACTION = 0.2;    // the second ball's
const TAKEOFF_SECONDS = 0.2;    // after a jump the ground does not catch it again this long, or until it falls
const MAX_LANDING_G = 5;        // hardest push down on what it stands on, in its own weights
const FACE_RAY = 0.3;           // m; below the contact

const feet = new Vector3();
const change = new Vector3();
const relative = new Vector3();
const target = new Vector3();
const from = new Vector3();
const to = new Vector3();

class CharacterBody {
    constructor(movement) {
        const Ammo = AmmoAPI.getAmmo();
        this.movement = movement;
        this.position = new Vector3();       // body centre
        this.previous = new Vector3();       // body centre one step ago
        this.velocity = new Vector3();
        this.ground = {
            contact:false,                   // it stands on something
            steep:false,                     // something is below, too steep to stand on
            blocked:false,                   // a fixed slope or step it cannot walk up is in the way, towards -block
            block:new Vector3(),
            distance:0,                      // feet above the ground, m
            point:new Vector3(),
            normal:new Vector3(0, 1, 0),
            velocity:new Vector3(),          // of the ground at the contact; kept in the air, where a jump goes on with it
            spin:0                           // rad/s about the vertical
        };
        this.airTime = 0;
        this.jumps = 0;            // made so far
        this.takeoff = 0;
        this.jumpWanted = 0;
        this.active = false;

        this.bt = {
            vec:new Ammo.btVector3(0, 0, 0),
            vec2:new Ammo.btVector3(0, 0, 0),
            from:new Ammo.btTransform(),
            to:new Ammo.btTransform(),
            transform:new Ammo.btTransform()
        };
        this.bt.from.setIdentity();
        this.bt.to.setIdentity();
        this.sweep = new Ammo.ClosestConvexResultCallback(this.bt.vec, this.bt.vec2);
        this.ray = new Ammo.ClosestRayResultCallback(this.bt.vec, this.bt.vec2);
        for (const callback of [this.sweep, this.ray]) {
            callback.set_m_collisionFilterGroup(COLLISION_GROUPS.DEFAULT);
            callback.set_m_collisionFilterMask(COLLISION_GROUPS.ALL ^ COLLISION_GROUPS.CHARACTER ^ COLLISION_GROUPS.TERRAIN);
        }
        this.terrainRay = new Ammo.ClosestRayResultCallback(this.bt.vec, this.bt.vec2);
        this.terrainRay.set_m_collisionFilterGroup(COLLISION_GROUPS.DEFAULT);
        this.terrainRay.set_m_collisionFilterMask(COLLISION_GROUPS.TERRAIN);

        this.shape = null;
        this.probe = null;
        this.narrowProbe = null;
        this.makeShapes();
        this.bt.transform.setIdentity();
        this.motionState = new Ammo.btDefaultMotionState(this.bt.transform);
        this.bt.vec.setValue(0, 0, 0);
        const info = new Ammo.btRigidBodyConstructionInfo(movement.body.mass, this.motionState, this.shape, this.bt.vec);
        this.body = new Ammo.btRigidBody(info);
        Ammo.destroy(info);
        this.bt.vec.setValue(0, 0, 0);
        this.body.setAngularFactor(this.bt.vec); // stays upright; the heading belongs to the model
        // Grip comes from step(). Friction on the capsule would hang it on walls.
        this.body.setFriction(0);
        this.body.setRestitution(0);
        this.body.setDamping(0, 0);
        this.applyCcd();
    }

    // ------------------------------------------------------------------------------------------ shape

    /** Height of the body centre above the feet. */
    centerHeight() {
        const {height, step_height} = this.movement.body;
        return step_height + (height - step_height) * 0.5;
    }

    makeShapes() {
        const Ammo = AmmoAPI.getAmmo();
        const {height, radius, step_height} = this.movement.body;
        this.shape = new Ammo.btCapsuleShape(radius, Math.max(0.01, height - step_height - radius * 2));
        this.probe = new Ammo.btSphereShape(radius * PROBE_FRACTION);
        this.narrowProbe = new Ammo.btSphereShape(radius * NARROW_FRACTION);
        this.shapeCenter = this.centerHeight();
    }

    applyCcd() {
        // A fall can cover more than the capsule's radius in one step.
        this.body.setCcdMotionThreshold(this.movement.body.radius * 0.5);
        this.body.setCcdSweptSphereRadius(this.movement.body.radius * 0.5);
    }

    /** Takes over changed dimensions or mass; the feet stay where they are. */
    rebuildShape() {
        const Ammo = AmmoAPI.getAmmo();
        const wasActive = this.active;
        this.getFeet(feet);
        const old = [this.shape, this.probe, this.narrowProbe];
        this.setActive(false);
        this.makeShapes();
        this.body.setCollisionShape(this.shape);
        this.bt.vec.setValue(0, 0, 0);
        this.body.setMassProps(this.movement.body.mass, this.bt.vec);
        this.applyCcd();
        for (const shape of old) Ammo.destroy(shape);
        this.setFeet(feet);
        this.setActive(wasActive);
    }

    // ------------------------------------------------------------------------------------------ world

    setActive(on) {
        if (on === this.active) return;
        this.active = on;
        const world = getPhysicalWorld();
        if (on) {
            world.addRigidBody(this.body, COLLISION_GROUPS.CHARACTER, COLLISION_GROUPS.ALL ^ COLLISION_GROUPS.TERRAIN);
            this.body.forceActivationState(ACTIVATION_STATE.DISABLE_DEACTIVATION);
        } else {
            world.removeRigidBody(this.body);
        }
    }

    close() {
        const Ammo = AmmoAPI.getAmmo();
        this.setActive(false);
        for (const object of [this.body, this.motionState, this.shape, this.probe, this.narrowProbe, this.sweep, this.ray, this.terrainRay]) Ammo.destroy(object);
        for (const key in this.bt) Ammo.destroy(this.bt[key]);
        this.body = null;
    }

    /** Puts the feet at a position, at rest. */
    setFeet(position) {
        const {transform, vec} = this.bt;
        this.position.copy(position);
        this.position.y += this.shapeCenter;
        this.previous.copy(this.position);
        transform.setIdentity();
        transform.getOrigin().setValue(this.position.x, this.position.y, this.position.z);
        this.body.setWorldTransform(transform);
        this.motionState.setWorldTransform(transform);
        this.body.setInterpolationWorldTransform?.(transform);
        vec.setValue(0, 0, 0);
        this.body.setLinearVelocity(vec);
        this.body.clearForces();
        this.velocity.set(0, 0, 0);
        this.ground.contact = false;
        this.ground.velocity.set(0, 0, 0);
        this.takeoff = 0;
        this.jumpWanted = 0;
        this.airTime = 0;
    }

    readBody() {
        const origin = this.body.getWorldTransform().getOrigin();
        this.position.set(origin.x(), origin.y(), origin.z());
        const v = this.body.getLinearVelocity();
        this.velocity.set(v.x(), v.y(), v.z());
    }

    getFeet(out) {
        this.readBody();
        out.copy(this.position);
        out.y -= this.shapeCenter;
        return out;
    }

    /**
     * The feet as they are drawn: between the last two steps, as frames and steps do not line up. What it stands on is
     * drawn at the last step, so only the movement relative to it is smoothed.
     */
    getRenderFeet(out, stepFraction, stepTime) {
        this.getFeet(out);
        change.subVectors(this.position, this.previous);
        if (this.ground.contact) change.addScaledVector(this.ground.velocity, -stepTime);
        return out.addScaledVector(change, stepFraction - 1);
    }

    /** Horizontal speed over the ground, m/s. */
    getGroundSpeed() {
        return Math.hypot(this.velocity.x - this.ground.velocity.x, this.velocity.z - this.ground.velocity.z);
    }

    // ------------------------------------------------------------------------------------------ step

    /**
     * @param {number} dt      physics step, s
     * @param {Vector3} move   wanted horizontal velocity over the ground, m/s (world axes)
     * @param {boolean} jump   the jump was pressed since the last step
     */
    step(dt, move, jump) {
        const {ground:groundCfg, air, body:bodyCfg} = this.movement;
        const {ground, velocity} = this;
        const gravity = AmmoAPI.getYGravity();
        this.readBody();
        this.previous.copy(this.position);

        this.jumpWanted = jump ? air.jump_buffer : this.jumpWanted - dt;
        this.takeoff = velocity.y <= ground.velocity.y ? 0 : Math.max(0, this.takeoff - dt);

        const groundBody = this.findGround(dt, move);
        this.airTime = ground.contact ? 0 : this.airTime + dt;
        relative.subVectors(velocity, ground.velocity);
        change.set(0, 0, 0);
        // What it stands on gives way when it is light: smaller corrections keep the two from pumping each other up.
        const share = groundBody === null ? 1 : 1 / (1 + bodyCfg.mass / (groundBody.mass || bodyCfg.mass));
        const omega = Math.min(2 * Math.PI * groundCfg.ride_frequency, share * 0.5 / dt);

        // Along the ground: towards the wanted velocity, as fast as the acceleration allows. In the air only when steered.
        const steered = move.lengthSq() > 0.0001;
        if (ground.contact || steered) {
            target.copy(move);
            if (ground.blocked) {
                const into = target.dot(ground.block);
                if (into < 0) target.addScaledVector(ground.block, -into);
            }
            change.set(target.x - relative.x, 0, target.z - relative.z).multiplyScalar(share);
            const limit = (!ground.contact ? air.acceleration : steered ? groundCfg.acceleration : groundCfg.deceleration) * dt;
            if (change.length() > limit) change.setLength(limit);
        }
        if (ground.blocked) {
            // It stops there at once, as at a wall.
            const into = (relative.x + change.x) * ground.block.x + (relative.z + change.z) * ground.block.z;
            if (into < 0) change.addScaledVector(ground.block, -into);
        }

        const mayJump = this.takeoff === 0 && this.airTime <= air.coyote_time;
        if (this.jumpWanted > 0 && mayJump) {
            change.y = Math.sqrt(2 * -gravity * air.jump_height) - relative.y;
            this.jumpWanted = 0;
            this.takeoff = TAKEOFF_SECONDS;
            this.jumps++;
            this.airTime = air.coyote_time + dt; // one jump per contact
            ground.contact = false;
        } else if (ground.contact) {
            // A critically damped spring holds the feet on the ground, and follows its slope while walking.
            const climb = -(ground.normal.x * relative.x + ground.normal.z * relative.z) / ground.normal.y;
            change.y = (-omega * omega * ground.distance - 2 * omega * (relative.y - climb) - gravity) * dt;
        } else if (ground.steep && ground.distance <= 0 && this.takeoff === 0) {
            // The same spring, only away from the slope: along it gravity has its way.
            const {normal} = ground;
            const push = (-omega * omega * ground.distance * normal.y - 2 * omega * relative.dot(normal) - gravity * normal.y) * dt;
            if (push > 0) change.addScaledVector(normal, push);
        }

        this.body.activate(true);
        this.bt.vec.setValue(change.x * bodyCfg.mass, change.y * bodyCfg.mass, change.z * bodyCfg.mass);
        this.body.applyCentralImpulse(this.bt.vec);

        if (groundBody !== null && change.y > 0) {
            const push = Math.min(change.y, MAX_LANDING_G * -gravity * dt);
            this.pushGround(groundBody, -change.x * bodyCfg.mass, -push * bodyCfg.mass, -change.z * bodyCfg.mass);
        }
    }

    pushGround(groundBody, x, y, z) {
        const center = groundBody.getWorldTransform().getOrigin();
        const {point} = this.ground;
        this.bt.vec2.setValue(point.x - center.x(), point.y - center.y(), point.z - center.z());
        this.bt.vec.setValue(x, y, z);
        groundBody.activate(true);
        groundBody.applyImpulse(this.bt.vec, this.bt.vec2);
    }

    /** Renews this.ground. Returns the body it stands on when that can be pushed, else null. */
    findGround(dt, move) {
        const Ammo = AmmoAPI.getAmmo();
        const {ground, velocity} = this;
        const {radius, step_height} = this.movement.body;
        const wasOnGround = ground.contact;
        ground.contact = false;
        ground.steep = false;
        ground.blocked = false;

        const feetY = this.position.y - this.shapeCenter;
        let object = this.probeGround(this.probe, radius * PROBE_FRACTION);
        if (object !== null && (this.isSteep() || ground.point.y - feetY > step_height)) {
            ground.block.set(this.position.x - ground.point.x, 0, this.position.z - ground.point.z);
            // Loose things are pushed by the capsule instead.
            if (object.isStaticOrKinematicObject() && ground.block.lengthSq() > 0.000001) {
                ground.blocked = true;
                ground.block.normalize();
            }
            object = this.probeGround(this.narrowProbe, radius * NARROW_FRACTION);
        }
        object = this.probeTerrain(move, object);
        if (object === null) return null;
        ground.steep = this.isSteep();
        if (this.takeoff > 0) return null;

        // Parts of a building that nothing has knocked loose are not simulated, and stay inactive when woken: they would
        // only store up the pushes.
        object.activate(true);
        const movable = !object.isStaticObject() && object.isActive();
        const groundBody = movable ? Ammo.castObject(object, Ammo.btRigidBody) : null;
        const spin = this.velocityAt(groundBody, ground.point, target);

        // On the ground it is held down over small drops; from the air it has to reach the ground first.
        const reach = wasOnGround ? this.movement.ground.snap_distance : Math.max(0.01, (target.y - velocity.y) * dt);
        if (ground.distance > reach) return null;
        ground.velocity.copy(target);
        if (ground.steep) return null;
        ground.contact = true;
        ground.spin = spin;
        return movable && !object.isKinematicObject() ? groundBody : null;
    }

    /** Velocity of a body (null: static) at a world point, v + w x r, into out. Returns its spin about the vertical. */
    velocityAt(body, point, out) {
        out.set(0, 0, 0);
        if (body === null) return 0;
        const v = body.getLinearVelocity(), w = body.getAngularVelocity();
        const center = body.getWorldTransform().getOrigin();
        const rx = point.x - center.x(), ry = point.y - center.y(), rz = point.z - center.z();
        out.set(v.x() + w.y() * rz - w.z() * ry, v.y() + w.z() * rx - w.x() * rz, v.z() + w.x() * ry - w.y() * rx);
        return w.y();
    }

    /**
     * Ground to stand on below a point, with room for the character all the way down to it. Not on the body "except".
     * Sets the place for the feet and the velocity of the ground there. For a character that is not in the world.
     */
    findStand(below, depth, except, feetOut, velocityOut) {
        const Ammo = AmmoAPI.getAmmo();
        const {radius, height} = this.movement.body;
        const startY = below.y + height;
        const length = height + depth;
        this.bt.from.getOrigin().setValue(below.x, startY, below.z);
        this.bt.to.getOrigin().setValue(below.x, startY - length, below.z);
        this.sweep.set_m_closestHitFraction(1);
        getPhysicalWorld().convexSweepTest(this.probe, this.bt.from, this.bt.to, this.sweep, 0);
        const fraction = this.sweep.get_m_closestHitFraction();
        let y = -Infinity, body = null;
        to.set(0, 1, 0);
        if (fraction < 1) {
            const object = this.sweep.get_m_hitCollisionObject();
            const hit = Ammo.castObject(object, Ammo.btRigidBody);
            if (fraction <= 0 || Ammo.getPointer(hit) === Ammo.getPointer(except)) return false;
            y = startY - length * fraction - radius * PROBE_FRACTION;
            to.y = this.sweep.get_m_hitNormalWorld().y();
            if (!object.isStaticObject()) body = hit;
        }
        if (this.castRay(this.terrainRay, below.x, startY, below.z, length, from, relative) && from.y + TERRAIN_DROP > y) {
            y = from.y + TERRAIN_DROP;
            body = null;
            to.copy(relative);
        }
        if (y === -Infinity || to.y < this.slopeLimit()) return false;
        feetOut.set(below.x, y, below.z);
        this.velocityAt(body, feetOut, velocityOut);
        return true;
    }

    /** How far from a point of the character towards another one nothing is in the way, m: for a camera behind it. */
    clearDistance(point, towards) {
        const length = point.distanceTo(towards);
        if (length < 0.001) return length;
        this.bt.from.getOrigin().setValue(point.x, point.y, point.z);
        this.bt.to.getOrigin().setValue(towards.x, towards.y, towards.z);
        this.sweep.set_m_closestHitFraction(1);
        getPhysicalWorld().convexSweepTest(this.probe, this.bt.from, this.bt.to, this.sweep, 0);
        return length * this.sweep.get_m_closestHitFraction();
    }

    /** Sets it moving, with the ground it is put on. */
    setVelocity(velocity) {
        this.bt.vec.setValue(velocity.x, velocity.y, velocity.z);
        this.body.setLinearVelocity(this.bt.vec);
        this.velocity.copy(velocity);
        this.ground.velocity.copy(velocity);
    }

    /** Just jumped: going up and off the ground, or about to be. */
    get jumping() {
        return this.takeoff > 0;
    }

    isSteep() {
        return this.ground.normal.y < this.slopeLimit();
    }

    /** The upward part of the normal of the steepest ground that carries it. */
    slopeLimit() {
        return Math.cos(this.movement.ground.max_slope * DEG2RAD);
    }

    /**
     * Sweeps a ball from the capsule's lower end down to snap_distance below the feet. Sets the ground's point, normal
     * and distance and returns the collision object hit, or null.
     */
    probeGround(ball, ballRadius) {
        const {ground, position} = this;
        const {radius, step_height} = this.movement.body;
        const feetY = position.y - this.shapeCenter;
        const startY = feetY + step_height + radius;
        const length = step_height + radius - ballRadius + this.movement.ground.snap_distance;
        this.bt.from.getOrigin().setValue(position.x, startY, position.z);
        this.bt.to.getOrigin().setValue(position.x, startY - length, position.z);
        this.sweep.set_m_closestHitFraction(1);
        getPhysicalWorld().convexSweepTest(ball, this.bt.from, this.bt.to, this.sweep, 0);
        const fraction = this.sweep.get_m_closestHitFraction();
        if (fraction >= 1) return null;

        const point = this.sweep.get_m_hitPointWorld(), normal = this.sweep.get_m_hitNormalWorld();
        ground.point.set(point.x(), point.y(), point.z());
        ground.normal.set(normal.x(), normal.y(), normal.z());
        ground.distance = feetY - (startY - length * fraction - ballRadius);
        const object = this.sweep.get_m_hitCollisionObject();
        this.readFaceNormal(ballRadius);
        return object;
    }

    /** Terrain under the centre, where it is higher than what the sweep found (object). Returns what it stands on. */
    probeTerrain(move, object) {
        const {ground, position} = this;
        const {height, radius} = this.movement.body;
        const feetY = position.y - this.shapeCenter;
        const top = feetY + height;
        const length = height + this.movement.ground.snap_distance + TERRAIN_DROP;

        // A slope ahead that is too steep stops it like a wall.
        const speed = move.length();
        if (speed > 0) {
            const x = position.x + move.x / speed * radius, z = position.z + move.z / speed * radius;
            if (this.castRay(this.terrainRay, x, top, z, length, from, to) && to.y < this.slopeLimit()
                && to.x * move.x + to.z * move.z < 0) {
                ground.blocked = true;
                ground.block.set(to.x, 0, to.z).normalize();
            }
        }
        if (!this.castRay(this.terrainRay, position.x, top, position.z, length, from, to)) return object;
        from.y += TERRAIN_DROP;
        const distance = feetY - from.y;
        if (object !== null && distance >= ground.distance) return object;
        ground.distance = distance;
        ground.point.copy(from);
        ground.normal.copy(to);
        return this.terrainRay.get_m_collisionObject();
    }

    /**
     * The ball's contact normal on an edge points anywhere between the faces that meet there. Short rays just past the
     * contact and just before it give those faces; the flatter one is what it stands on: the top of a step, a crest.
     */
    readFaceNormal(ballRadius) {
        const {ground, position} = this;
        const sweepNormal = from.copy(ground.normal);
        const dx = ground.point.x - position.x, dz = ground.point.z - position.z;
        const outward = Math.hypot(dx, dz);
        const nudge = outward > 0.001 ? 0.02 / outward : 0;
        const found = this.rayNormal(ground.point.x + dx * nudge, ground.point.y, ground.point.z + dz * nudge, ground.normal);
        if ((!found || this.isSteep()) && nudge > 0
            && this.rayNormal(ground.point.x - dx * nudge, ground.point.y, ground.point.z - dz * nudge, to)
            && (!found || to.y > ground.normal.y)) {
            ground.normal.copy(to);
        }
        // On a slope the ball touches uphill of the centre: the ground under the centre is lower.
        if (ground.normal.y > 0.2 && sweepNormal.dot(ground.normal) > 0.99) {
            ground.distance += ballRadius * (1 / ground.normal.y - 1);
        }
    }

    /** Normal of the face under a point into out. False when there is none close below. */
    rayNormal(x, y, z, out) {
        return this.castRay(this.ray, x, y + 0.05, z, FACE_RAY, null, out);
    }

    /** Ray straight down. Sets the point hit and its normal (upwards); false when it hits nothing. */
    castRay(callback, x, y, z, length, point, normal) {
        this.bt.vec.setValue(x, y, z);
        this.bt.vec2.setValue(x, y - length, z);
        callback.get_m_rayFromWorld().setValue(x, y, z);
        callback.get_m_rayToWorld().setValue(x, y - length, z);
        callback.set_m_closestHitFraction(1);
        callback.set_m_collisionObject(null);
        getPhysicalWorld().rayTest(this.bt.vec, this.bt.vec2, callback);
        const fraction = callback.get_m_closestHitFraction();
        if (fraction >= 1) return false;
        if (point !== null) point.set(x, y - length * fraction, z);
        const n = callback.get_m_hitNormalWorld();
        normal.set(n.x(), n.y(), n.z());
        if (normal.y < 0) normal.negate(); // triangle meshes are hit from either side
        return true;
    }

    // ------------------------------------------------------------------------------------------ debug

    /** Capsule (green on the ground, yellow in the air, red on a steep slope), ground contact and velocity. */
    drawDebug() {
        const {position, ground, velocity} = this;
        const {height, radius, step_height} = this.movement.body;
        const color = ground.contact ? 'GREEN' : ground.steep ? 'RED' : 'YELLOW';
        const half = Math.max(0, (height - step_height) * 0.5 - radius);
        const line = (c) => evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from, to, color:c});
        const SEGMENTS = 16;
        for (let i = 0; i < SEGMENTS; i++) {
            const a = i / SEGMENTS * Math.PI * 2, b = (i + 1) / SEGMENTS * Math.PI * 2;
            const ca = Math.cos(a) * radius, sa = Math.sin(a) * radius, cb = Math.cos(b) * radius, sb = Math.sin(b) * radius;
            for (const y of [-half, half]) {
                from.set(ca, y, sa).add(position);
                to.set(cb, y, sb).add(position);
                line(color);
            }
            // The two upright outlines; the upper half of each circle belongs to the top cap.
            const y = i < SEGMENTS / 2 ? half : -half;
            from.set(ca, y + sa, 0).add(position);
            to.set(cb, y + sb, 0).add(position);
            line(color);
            from.set(0, y + sa, ca).add(position);
            to.set(0, y + sb, cb).add(position);
            line(color);
        }
        for (const [x, z] of [[radius, 0], [-radius, 0], [0, radius], [0, -radius]]) {
            from.set(x, -half, z).add(position);
            to.set(x, half, z).add(position);
            line(color);
        }
        if (ground.contact || ground.steep) {
            evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos:ground.point, size:0.1, color:'YELLOW'});
            from.copy(ground.point);
            to.copy(ground.point).addScaledVector(ground.normal, 0.5);
            line('CYAN');
        }
        from.copy(position);
        to.copy(position).addScaledVector(velocity, 0.25);
        line('WHITE');
    }
}

export {CharacterBody}
