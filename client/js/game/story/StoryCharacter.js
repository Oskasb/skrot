import {Vector3} from "../../../../libs/three/Three.Core.js";
import {AnimatedCharacter} from "../characters/AnimatedCharacter.js";
import {addToScene} from "../../3d/three/ThreeContext.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {findPiece} from "../pieces/ActivePieces.js";
import {MATH} from "../../application/MATH.js";

// Someone of a story (the "characters" of a story:Narrative): stands in the world and turns to the player nearby, or is
// aboard a vehicle, at one of its points. A PLACE action moves them.

const NOTICE = 3;           // times the talk distance: where they turn to the player
const TURN_SPEED = 2.5;     // rad/s
const MARKER_HEIGHT = 2.4;  // m, without marker_height
const HIPS = 'PELVIS';      // the joint that is at a seat's point

const hips = new Vector3();

class StoryCharacter {
    constructor(config) {
        this.config = config;
        this.label = config.label;
        this.position = new Vector3();
        this.markerPosition = new Vector3();
        this.heading = 0;
        this.closed = false;
        this.shown = false;
        this.vehicle = null;    // the piece they are aboard of
        this.figure = new AnimatedCharacter();
        this.place(config);
        this.figure.initCharacter(config.character, () => {
            if (this.closed) return;
            this.shown = true;
            this.place(this.spot);
        });
    }

    /** spot: {pos, heading, on_floor, clip}, or {aboard: {piece, point, seated}, clip}. */
    place(spot) {
        this.spot = spot;
        this.vehicle = null;
        if (spot.pos) this.position.fromArray(spot.pos);
        this.heading = (spot.heading || 0) / 180 * Math.PI;
        if (!this.shown) return;
        const obj3d = this.figure.getObj3d();
        obj3d.removeFromParent();
        obj3d.scale.setScalar(1);
        this.figure.play(spot.clip || this.config.clip, 0);
        if (!spot.aboard) addToScene(obj3d);
    }

    /** Puts them on their point once the vehicle is there, as a part of it. */
    board() {
        const {piece: pieceId, point: pointId, seated} = this.spot.aboard;
        if (this.vehicle && !this.vehicle.closed) return;
        this.vehicle = findPiece(pieceId);
        const point = this.vehicle && this.vehicle.getDynamicPoint(pointId);
        if (!point) return;
        const obj3d = this.figure.getObj3d();
        obj3d.removeFromParent();
        obj3d.position.set(0, 0, 0);
        obj3d.quaternion.identity();
        obj3d.scale.setScalar(1);
        this.figure.update(0);
        obj3d.updateMatrixWorld(true);
        if (seated) this.figure.getJoint(HIPS).getWorldPosition(hips);
        else hips.set(0, 0, 0);
        point.updateDynamicPoint();
        point.call.getLocalTransform(obj3d);
        obj3d.position.sub(hips.applyQuaternion(obj3d.quaternion));
        // Some vehicle models are scaled: the character keeps its size (as in CharacterInstance sit).
        const scale = this.vehicle.getObj3d().scale.x;
        obj3d.position.divideScalar(scale);
        obj3d.scale.setScalar(1 / scale);
        this.vehicle.getObj3d().add(obj3d);
    }

    getMarkerPos() {
        const vehicle = this.spot.aboard && findPiece(this.spot.aboard.piece);
        if (vehicle && vehicle === this.vehicle) this.figure.getObj3d().getWorldPosition(this.position);
        else if (vehicle) this.position.copy(vehicle.getPos()); // not on its point yet
        return this.markerPosition.copy(this.position).setY(this.position.y + (this.config.marker_height || MARKER_HEIGHT));
    }

    canTalk(playerPos) {
        this.getMarkerPos();
        return this.position.distanceTo(playerPos) < this.config.talk_distance;
    }

    update(tpf, playerPos) {
        if (this.spot.aboard) {
            if (!this.shown) return;
            this.board();
            this.figure.update(tpf);
            return;
        }
        if (!this.spot.on_floor) this.position.y = terrainAt(this.position); // finer once its detail has loaded
        if (!this.shown) return;
        let wanted = (this.spot.heading || 0) / 180 * Math.PI;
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
        this.figure.getObj3d().removeFromParent();
    }
}

export {StoryCharacter};
