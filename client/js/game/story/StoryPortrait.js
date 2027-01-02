import {
    Color, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Vector3
} from "../../../../libs/three/Three.Core.js";
import {CanvasTarget} from "../../../../libs/three/Three.WebGPU.js";
import {addPostrenderCallback, unregisterPostrenderCallback} from "../../application/utils/FrameCallbacks.js";
import {getRenderer, getSetup} from "../../3d/three/ThreeContext.js";
import {AnimatedCharacter} from "../characters/AnimatedCharacter.js";

// The head of a character, alive, for what they say over the radio (DomStory): a small scene of its own that the game's
// renderer draws to the canvas while it is shown.

const SIZE = 256;           // pixels
const BACKGROUND = 0x12291f;
const VIEW = {fov: 24, left: 0.3, up: 0.1, ahead: 1.3, lift: 0.05}; // m from the head, and how far over it the middle is
const NOD = 0.07;           // rad the head moves while they speak

const head = new Vector3();

class StoryPortrait {
    /** @param {string} character  id of a characters:Character */
    constructor(character) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = this.canvas.height = SIZE;
        this.target = new CanvasTarget(this.canvas);
        this.target.setSize(SIZE, SIZE, false);
        this.camera = new PerspectiveCamera(VIEW.fov, 1, 0.05, 20);
        this.scene = new Scene();
        this.scene.background = new Color(BACKGROUND);
        const key = new DirectionalLight(0xfff0dd, 1.6);
        key.position.set(1, 1.5, 2);
        this.scene.add(new HemisphereLight(0xdfefff, 0x2a4a3a, 0.9), key);
        this.time = 0;
        this.ready = false;
        this.closed = false;
        this.playing = false;
        this.draw = this.draw.bind(this);
        this.first = this.first.bind(this);
        this.figure = new AnimatedCharacter(); // calls back at once when it is loaded already
        this.figure.initCharacter(character, () => {
            if (this.closed) return;
            this.scene.add(this.figure.getObj3d());
            this.figure.getObj3d().updateMatrixWorld(true);
            this.figure.getJoint('HEAD').getWorldPosition(head);
            this.camera.position.set(head.x + VIEW.left, head.y + VIEW.up, head.z + VIEW.ahead);
            this.camera.lookAt(head.x, head.y + VIEW.lift, head.z);
            this.ready = true;
            if (!this.playing) addPostrenderCallback(this.first); // so nothing has to be built when they first speak
        });
    }

    first() {
        unregisterPostrenderCallback(this.first);
        this.draw(0);
    }

    setPlaying(playing) {
        if (playing === this.playing) return;
        this.playing = playing;
        if (playing) addPostrenderCallback(this.draw);
        else unregisterPostrenderCallback(this.draw);
    }

    draw(tpf) {
        if (!this.ready || this.closed) return;
        this.time += tpf;
        this.figure.update(tpf);
        const bone = this.figure.getJoint('HEAD').parent;
        if (bone) {
            bone.rotateZ(NOD * Math.sin(this.time * 7.1) * Math.sin(this.time * 1.9));
            bone.rotateX(NOD * 0.6 * Math.sin(this.time * 2.3));
        }
        this.scene.environment = getSetup().scene.environment;
        const renderer = getRenderer();
        const before = renderer.getCanvasTarget();
        renderer.setCanvasTarget(this.target);
        renderer.render(this.scene, this.camera);
        renderer.setCanvasTarget(before);
    }

    close() {
        this.closed = true;
        this.setPlaying(false);
        unregisterPostrenderCallback(this.first);
        this.target.dispose();
    }
}

export {StoryPortrait};
