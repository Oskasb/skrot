import {Vector3} from "../../../../libs/three/Three.Core.js";
import {AnimatedCharacter} from "../characters/AnimatedCharacter.js";
import {addToScene, removeFromScene} from "../../3d/three/ThreeContext.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {MATH} from "../../application/MATH.js";

// Someone of a story who stands in the world (the "characters" of a story:Narrative), and turns to the player nearby.

const NOTICE = 3;           // times the talk distance: where they turn to the player
const TURN_SPEED = 2.5;     // rad/s
const MARKER_HEIGHT = 2.4;  // m, without marker_height

class StoryCharacter {
    constructor(config) {
        this.config = config;
        this.label = config.label;
        this.position = new Vector3().fromArray(config.pos);
        this.markerPosition = new Vector3();
        this.heading = config.heading / 180 * Math.PI;
        this.closed = false;
        this.shown = false;
        this.figure = new AnimatedCharacter();
        this.figure.initCharacter(config.character, () => {
            if (this.closed) return;
            this.shown = true;
            addToScene(this.figure.getObj3d());
            this.figure.play(config.clip);
        });
    }

    getMarkerPos() {
        return this.markerPosition.copy(this.position).setY(this.position.y + (this.config.marker_height || MARKER_HEIGHT));
    }

    canTalk(playerPos) {
        return this.position.distanceTo(playerPos) < this.config.talk_distance;
    }

    update(tpf, playerPos) {
        if (!this.config.on_floor) this.position.y = terrainAt(this.position); // finer once its detail has loaded
        if (!this.shown) return;
        let wanted = this.config.heading / 180 * Math.PI;
        if (this.position.distanceTo(playerPos) < this.config.talk_distance * NOTICE) {
            wanted = Math.atan2(playerPos.x - this.position.x, playerPos.z - this.position.z);
        }
        const turn = Math.atan2(Math.sin(wanted - this.heading), Math.cos(wanted - this.heading));
        this.heading += MATH.clamp(turn, -TURN_SPEED * tpf, TURN_SPEED * tpf);
        const obj3d = this.figure.getObj3d();
        obj3d.position.copy(this.position);
        obj3d.rotation.set(0, this.heading, 0);
        this.figure.update(tpf);
    }

    close() {
        this.closed = true;
        if (this.shown) removeFromScene(this.figure.getObj3d());
    }
}

export {StoryCharacter};
