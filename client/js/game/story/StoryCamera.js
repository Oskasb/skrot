import {Vector3} from "../../../../libs/three/Three.Core.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {getCameraControls} from "../../application/utils/GameUtils.js";

// The camera of a story: the shots of a CAMERA action (story:Narrative) one after the other. It has the view while it
// plays (PlayerCamera setScriptedView); the player's own camera carries on after release().

const target = new Vector3();

class StoryCamera {
    /** @param {object[]} shots  @param {function(string)} getActor  (id): {getMarkerPos(), course} */
    constructor(shots, getActor) {
        this.shots = shots;
        this.getActor = getActor;
        this.index = 0;
        this.time = 0;
        this.position = new Vector3();
        this.playing = true;
        this.view = this.view.bind(this);
        getCameraControls().setScriptedView(this.view);
    }

    view(camera, lookAt) {
        this.time += getFrame().tpf;
        let shot = this.shots[this.index];
        if (this.time > shot.seconds && this.index < this.shots.length - 1) {
            this.index++;
            this.time = 0;
            shot = this.shots[this.index];
        }
        const actor = shot.look_at ? this.getActor(shot.look_at) : null;
        if (actor) target.copy(actor.getMarkerPos());
        else if (shot.point) target.fromArray(shot.point);

        if (shot.from) {
            this.position.fromArray(shot.from);
        } else if (actor && shot.offset) {
            const [left, up, ahead] = shot.offset;
            this.position.copy(target).addScaledVector(actor.course.left, left).addScaledVector(actor.course.ahead, ahead);
            this.position.y += up;
        }
        if (shot.drift) {
            const seconds = Math.min(this.time, shot.seconds);
            this.position.x += shot.drift[0] * seconds;
            this.position.y += shot.drift[1] * seconds;
            this.position.z += shot.drift[2] * seconds;
        }
        camera.position.copy(this.position);
        lookAt.copy(target);
    }

    release() {
        if (!this.playing) return;
        this.playing = false;
        getCameraControls().setScriptedView(null);
    }
}

export {StoryCamera};
