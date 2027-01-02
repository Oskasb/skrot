import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {createBoxModel} from "../../3d/three/assets/BoxModel.js";

// Something a character holds in front of it with both hands: a crate, a gun. It has its place from the character's feet
// (models:BoxModel held), and the arms reach for it after every frame of the animation, whatever clip plays.

const ELBOW = new Vector3(0, -1, -0.35); // where elbows point: down, a little back
const from = new Vector3();
const middle = new Vector3();
const to = new Vector3();
const target = new Vector3();
const elbow = new Vector3();
const way = new Vector3();
const aside = new Vector3();
const turn = new Quaternion();
const turned = new Quaternion();
const above = new Quaternion();

/** Turns a bone so that what was along one direction in the world is along another. */
function turnBone(bone, was, wanted) {
    turn.setFromUnitVectors(was.normalize(), wanted.normalize());
    bone.getWorldQuaternion(turned).premultiply(turn);
    bone.parent.getWorldQuaternion(above).invert();
    bone.quaternion.copy(above.multiply(turned));
    bone.updateWorldMatrix(false, true);
}

/** Bends an arm so that its hand is at a place in the world, or as near as it gets. */
function reach(hand, place, pole) {
    const lower = hand.parent, upper = lower.parent;
    upper.getWorldPosition(from);
    lower.getWorldPosition(middle);
    hand.getWorldPosition(to);
    const a = from.distanceTo(middle), b = middle.distanceTo(to);
    way.subVectors(place, from);
    const distance = Math.min(way.length(), (a + b) * 0.999);
    way.normalize();
    const along = (a * a - b * b + distance * distance) / (2 * distance);
    aside.copy(pole).addScaledVector(way, -pole.dot(way)).normalize();
    elbow.copy(from).addScaledVector(way, along).addScaledVector(aside, Math.sqrt(Math.max(0, a * a - along * along)));
    turnBone(upper, middle.sub(from), elbow.sub(from));
    lower.getWorldPosition(middle);
    hand.getWorldPosition(to);
    turnBone(lower, to.sub(middle), target.copy(place).sub(middle));
}

class HeldObject {
    /** @param {AnimatedCharacter} character  @param {object} model  the data of a models:BoxModel with "held" */
    constructor(character, model) {
        this.character = character;
        this.held = model.held;
        this.object = createBoxModel(model);
        this.object.position.fromArray(model.held.pos);
        this.object.rotation.order = 'YXZ';
        character.getObj3d().add(this.object);
        this.place = new Vector3();
        this.pole = new Vector3();
    }

    /** rad it points up; after the character's animation of the frame. */
    update(pitch = 0) {
        const obj3d = this.character.getObj3d();
        this.object.rotation.x = -pitch;
        obj3d.updateWorldMatrix(true, true);
        this.pole.copy(ELBOW).applyQuaternion(obj3d.quaternion);
        for (const [joint, grip] of [['GRIP_R', this.held.right], ['GRIP_L', this.held.left]]) {
            const hand = this.character.getJoint(joint).parent;
            reach(hand, this.object.localToWorld(this.place.fromArray(grip)), this.pole);
        }
    }

    setVisible(visible) {
        this.object.visible = visible;
    }

    close() {
        this.object.removeFromParent();
    }
}

export {HeldObject};
