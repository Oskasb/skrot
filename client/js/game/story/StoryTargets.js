import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {addToScene} from "../../3d/three/ThreeContext.js";
import {createBoxModel} from "../../3d/three/assets/BoxModel.js";
import {preloadWorldEffects} from "../../3d/three/assets/WorldEffect.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {getBodyPointer, transformBody} from "../../application/utils/PhysicsUtils.js";
import {explode} from "../pieces/weapons/MissileImpact.js";
import {stopWatchingBlasts, stopWatchingHits, watchBlasts, watchHits} from "../pieces/weapons/WeaponHits.js";

// Practice targets of a story (the "targets" of a story:Narrative): a group of boards that stand up with a RAISE action,
// some going to and fro, and fall over backwards when they have been hit hard enough.

const FALL_SECONDS = 0.35;
const LYING = -1.5;         // rad

const middle = new Vector3();
const along = new Vector3();

class Target {
    constructor(model, config, place) {
        this.config = config;
        this.place = place;
        this.from = new Vector3().fromArray(place.pos);
        this.to = place.to ? new Vector3().fromArray(place.to) : null;
        this.strength = config.strength;
        this.time = 0;
        this.fallen = 0;        // s since it was hit down
        this.down = false;
        this.figure = createBoxModel(model);
        this.figure.position.copy(this.from);
        this.figure.rotation.order = 'YXZ';
        this.figure.rotation.y = place.heading / 180 * Math.PI;
        const {min, max} = this.figure.userData.bounds;
        this.centre = new Vector3().addVectors(min, max).multiplyScalar(0.5);
        this.size = new Vector3().subVectors(max, min);
        this.pose = new Object3D();
        this.body = null;
        this.follow();
        AmmoAPI.setupRigidBody(this.pose, 'box', 0, 1, [0, 0, 0], [0, 0, 0], this.size.toArray(), null, null, null, (body) => { this.body = body; });
        this.pointer = getBodyPointer(this.body);
        watchHits(this.pointer, (momentum) => this.hit(momentum));
        addToScene(this.figure);
    }

    /** The body goes where the board is. */
    follow() {
        this.figure.position.y = Math.max(0, terrainAt(this.figure.position)); // finer once its detail has loaded
        this.pose.quaternion.copy(this.figure.quaternion);
        this.pose.position.copy(this.centre).applyQuaternion(this.figure.quaternion).add(this.figure.position);
        if (this.body) transformBody(this.pose, this.body);
    }

    getCentre(out) {
        return out.copy(this.pose.position);
    }

    hit(momentum) {
        if (this.down) return;
        this.strength -= momentum;
        if (this.strength > 0) return;
        this.down = true;
        if (this.config.effects) explode(this.pose.position, this.config.effects, null);
    }

    update(tpf) {
        if (!this.down) {
            if (this.to) {
                this.time += tpf;
                const length = this.from.distanceTo(this.to), way = this.time * this.config.speed % (2 * length);
                along.copy(this.from).lerp(this.to, (way < length ? way : 2 * length - way) / length);
                this.figure.position.copy(along);
            }
            this.follow();
        } else if (this.fallen < FALL_SECONDS) {
            this.fallen += tpf;
            this.figure.rotation.x = LYING * Math.min(1, this.fallen / FALL_SECONDS) ** 2;
            if (this.fallen >= FALL_SECONDS) this.removeBody(); // shots go over it
        }
    }

    removeBody() {
        if (!this.body) return;
        stopWatchingHits(this.pointer);
        AmmoAPI.excludeBody(this.body);
        this.body = null;
    }

    close() {
        this.removeBody();
        this.figure.removeFromParent();
    }
}

class StoryTargets {
    constructor(config) {
        this.config = config;
        this.label = config.label;
        this.targets = [];
        this.model = null;
        this.raised = false;
        this.closed = false;
        if (config.effects) preloadWorldEffects(config.effects);
        this.blast = this.blast.bind(this);
        jsonAsset(config.model, (model) => {
            if (this.closed || this.model) return;
            this.model = model;
            if (this.raised) this.stand();
        });
    }

    raise() {
        this.lower();
        this.raised = true;
        if (this.model) this.stand();
        watchBlasts(this.blast);
    }

    stand() {
        this.targets = this.config.places.map((place) => new Target(this.model, this.config, place));
    }

    lower() {
        this.raised = false;
        stopWatchingBlasts(this.blast);
        for (const target of this.targets) target.close();
        this.targets = [];
    }

    blast(position, {radius}) {
        for (const target of this.targets) {
            if (target.getCentre(middle).distanceTo(position) < radius) target.hit(Infinity);
        }
    }

    get count() {
        return this.config.places.length;
    }

    get hits() {
        return this.targets.filter(({down}) => down).length;
    }

    standing() {
        return this.targets.filter(({down}) => !down);
    }

    update(tpf) {
        for (const target of this.targets) target.update(tpf);
    }

    close() {
        this.closed = true;
        this.lower();
    }
}

export {StoryTargets};
