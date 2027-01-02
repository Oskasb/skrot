import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {getGameWorld} from "../../application/utils/GameUtils.js";
import {getBodyPointer, transformBody} from "../../application/utils/PhysicsUtils.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {activateWorldEffects, preloadWorldEffects} from "../../3d/three/assets/WorldEffect.js";
import {createImpact} from "../pieces/weapons/Ballistics.js";
import {explode} from "../pieces/weapons/MissileImpact.js";
import {stopWatchingHits, watchHits} from "../pieces/weapons/WeaponHits.js";
import {FlightRoute} from "./FlightRoute.js";

// An aircraft of a story that the game flies (the "aircraft" of a story:Narrative), from its first point on:
//   - it keeps exactly to its route (FlightRoute), whatever pushes it
//   - over its target it drops its bombs, as its own bomb sight says
//   - what hits it takes of its strength; with none left it is let go, and falls burning by the physics alone

const SETTING_SECONDS = 3;  // its inputs are set for this long once its controls are there: they load one by one
const AIM_EVERY = 0.2;      // s between two looks through the bomb sight
const AIM_WITHIN = 8000;    // m from the target
const SMOKE_EVERY = 0.15;   // s
const FALL_SPIN = [0.25, 0.05, 0.5]; // rad/s in its own axes: nose down, over to the side
const FALL_INPUTS = {INPUT_POWER: 0, INPUT_PITCH: -0.6, INPUT_ROLL: 0.5};
const CRASH_BLAST = {radius: 60, impulse: 1200};
const CRASH_SPREAD = 22;    // m between its explosions on the ground
const HIT_GROUND = 4;       // m from its middle to the ground
const WRECK_FALL = 60;      // s: whatever became of it, it is gone then

const point = new Vector3();
const smoke = new Object3D();

class StoryAircraft {
    constructor(config) {
        this.config = config;
        this.label = config.label;
        this.route = new FlightRoute(config.route.points, config.route.speed);
        this.pose = new Object3D();
        this.pose.rotation.order = 'YXZ';
        this.course = {left: new Vector3(), ahead: new Vector3()};
        this.velocity = new Vector3();
        this.strength = config.armour.strength;
        this.piece = null;
        this.pointer = null;    // of its body
        this.bombsDropped = false;
        this.destroyed = false;
        this.crashed = false;
        this.closed = false;
        this.impact = createImpact();
        this.time = 0;
        this.aimAt = 0;
        this.triggerUntil = null;
        this.smokeAt = 0;
        this.fellAt = 0;
        this.ready = false;     // its inputs are set
        this.setUntil = null;
        this.step = this.step.bind(this);
        this.place();
        preloadWorldEffects(config.effects.damaged);
        preloadWorldEffects(config.effects.crash);
        AmmoAPI.registerPhysicsStepCallback(this.step);
        getGameWorld().call.loadGamePiece(config.piece, (piece) => {
            if (this.closed) return piece.closeControllablePiece();
            this.piece = piece;
            piece.controlsParked = true; // nobody sits in it, but it flies (VehicleBoarding)
            piece.isStoryPiece = true;   // not one to choose (StoryRunner)
            piece.addToScene();
        }, this.pose.position.toArray(), [0, this.route.heading, 0]);
    }

    inputs() {
        return Object.assign({}, this.config.inputs, this.config.bombs && this.config.bombs.arm);
    }

    /** Where it is, also before it has loaded. */
    getMarkerPos() {
        return this.piece && !this.piece.closed ? this.piece.getPos() : this.pose.position;
    }

    /** 0 to 1. */
    getStrength() {
        return Math.max(0, this.strength / this.config.armour.strength);
    }

    /** Seconds until it is over its target; null without one, or past it. */
    secondsToTarget() {
        if (!this.config.bombs || this.bombsDropped || this.destroyed) return null;
        return Math.max(0, this.metresBefore(this.pose.position) / this.config.route.speed);
    }

    /** Metres from a position to the target, along the course. */
    metresBefore(position) {
        const [x, z] = this.config.bombs.target;
        return (x - position.x) * this.course.ahead.x + (z - position.z) * this.course.ahead.z;
    }

    place() {
        const {route, pose, course} = this;
        pose.position.set(route.x, route.y, route.z);
        pose.rotation.set(-Math.atan(route.climb), route.heading, -route.bank);
        course.ahead.set(Math.sin(route.heading), 0, Math.cos(route.heading));
        course.left.set(course.ahead.z, 0, -course.ahead.x);
        this.velocity.copy(course.ahead).setY(route.climb).multiplyScalar(route.speed);
    }

    setInputs() {
        const {piece} = this;
        const values = this.inputs();
        if (Object.keys(piece.ui).length < piece.json['ui'].length || !Object.keys(values).every((id) => piece.inputs[id])) return;
        if (this.setUntil === null) this.setUntil = this.time + SETTING_SECONDS;
        for (const id in values) piece.restInput(id, values[id]);
        this.ready = this.time > this.setUntil;
    }

    step(seconds) {
        this.time += seconds;
        if (this.destroyed) return this.fall(seconds);
        this.route.step(seconds);
        this.place();
        const body = this.piece && !this.piece.closed && this.piece.getAmmoBody();
        if (!body) return;
        if (this.pointer === null) {
            this.pointer = getBodyPointer(body);
            watchHits(this.pointer, (momentum) => this.hit(momentum));
        }
        transformBody(this.pose, body);
        const aux = AmmoAPI.getAuxVector3();
        aux.setValue(this.velocity.x, this.velocity.y, this.velocity.z);
        body.activate();
        body.setLinearVelocity(aux);
        aux.setValue(0, 0, 0);
        body.setAngularVelocity(aux);

        if (!this.ready) this.setInputs();
        else if (this.config.bombs) this.bomb();
        if (this.getStrength() < 0.5) this.burn();
    }

    bomb() {
        const {bombs} = this.config;
        if (this.bombsDropped) {
            if (this.triggerUntil !== null && this.time > this.triggerUntil) {
                this.triggerUntil = null;
                this.piece.restInput(bombs.release, 0);
                for (const id in bombs.arm) this.piece.restInput(id, 0);
            }
            return;
        }
        if (this.time < this.aimAt) return;
        this.aimAt = this.time + AIM_EVERY;
        if (Math.abs(this.metresBefore(this.pose.position)) > AIM_WITHIN || !this.findImpact()) return;
        if (this.metresBefore(this.impact.position) > bombs.early) return;
        this.bombsDropped = true;
        this.triggerUntil = this.time + bombs.seconds;
        this.piece.restInput(bombs.release, 1);
    }

    /** Where the next bomb would hit. */
    findImpact() {
        for (const id in this.piece.hardpoints) {
            for (const weapon of this.piece.hardpoints[id].call.getAttachments()) {
                if (weapon.call.predict(this.impact)) return true;
            }
        }
        return false;
    }

    hit(momentum) {
        if (this.destroyed) return;
        this.strength -= Math.min(momentum, this.config.armour.max_hit);
        if (this.strength <= 0) this.letGo();
    }

    letGo() {
        this.destroyed = true;
        this.piece.isWreck = true;  // not a target any more (TargetSelection)
        this.fellAt = this.time;
        const inputs = Object.assign({}, FALL_INPUTS);
        if (this.config.bombs) inputs[this.config.bombs.release] = 0;
        for (const id in this.config.bombs && this.config.bombs.arm) inputs[id] = 0;
        for (const id in inputs) {
            if (this.piece.inputs[id]) this.piece.restInput(id, inputs[id]);
        }
        const body = this.piece.getAmmoBody();
        point.fromArray(FALL_SPIN).applyQuaternion(this.pose.quaternion);
        const aux = AmmoAPI.getAuxVector3();
        aux.setValue(point.x, point.y, point.z);
        body.setAngularVelocity(aux);
        explode(this.pose.position, this.config.effects.crash, null);
    }

    fall() {
        if (this.crashed) return;
        const {piece} = this;
        if (!piece || piece.closed) return;
        this.burn();
        const origin = piece.getAmmoBody().getWorldTransform().getOrigin();
        point.set(origin.x(), origin.y(), origin.z());
        const ground = Math.max(0, terrainAt(point));
        if (point.y - ground > HIT_GROUND && this.time - this.fellAt < WRECK_FALL) return;
        this.crashed = true;
        this.pose.position.copy(point).setY(Math.max(ground, point.y));
        for (let i = -1; i <= 1; i++) {
            smoke.position.copy(this.pose.position).addScaledVector(this.course.ahead, i * CRASH_SPREAD);
            explode(smoke.position, this.config.effects.crash, i === 0 ? CRASH_BLAST : null);
        }
        stopWatchingHits(this.pointer);
        setTimeout(() => piece.closeControllablePiece(), 0); // not within the physics step
    }

    burn() {
        if (this.time < this.smokeAt) return;
        this.smokeAt = this.time + SMOKE_EVERY;
        smoke.position.copy(this.piece.getPos());
        smoke.quaternion.identity();
        smoke.up.set(2, 2, 2);
        activateWorldEffects(smoke, this.config.effects.damaged);
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        AmmoAPI.unregisterPhysicsStepCallback(this.step);
        if (this.pointer !== null) stopWatchingHits(this.pointer);
        if (this.piece) this.piece.closeControllablePiece();
    }
}

export {StoryAircraft};
