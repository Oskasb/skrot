import {AnimationMixer} from "../../../../libs/three/animation/AnimationMixer.js";
import {LoopOnce, LoopPingPong, LoopRepeat} from "../../../../libs/three/constants.js";
import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {jsonAsset, loadAssetModel} from "../../application/utils/AssetUtils.js";
import {loadModelAsset} from "../../application/utils/DataUtils.js";

// A skinned character that plays the clips of its animation set, one at a time with a cross fade.
//
//   const pilot = new AnimatedCharacter();
//   pilot.initCharacter('character_pilot', () => { scene.add(pilot.getObj3d()); pilot.play('RUN'); });
//   pilot.update(tpf);                     // every frame
//   pilot.getJoint('GRIP_R').add(weapon);  // follows the bone; the weapon keeps its own size
//
// Documents: urn:skrot:characters:Character / AnimationSet / AnimationClip (data/json/assets/characters).
// The set's glb is built by tools/import/build-animations.mjs, where every clip holds its complete pose.

const LOOPS = {repeat: LoopRepeat, pingpong: LoopPingPong, once: LoopOnce};
const tempScale = new Vector3();

class AnimatedCharacter {
    constructor() {
        this.obj3d = new Object3D();
        this.json = null;      // character document
        this.clips = {};       // clip entries of the animation set by id
        this.actions = {};     // AnimationAction by clip id
        this.joints = {};      // Object3D on its bone, by joint name
        this.bones = {};       // Bone by name
        this.current = null;   // id of the clip playing
        this.mixer = null;
    }

    initCharacter(characterId, onReady) {
        jsonAsset(characterId, (json) => {
            if (this.json !== null) return; // a later update of the document
            this.json = json;
            jsonAsset(json['animations'], (set) => {
                if (this.mixer !== null) return;
                this.mixer = new AnimationMixer(this.obj3d);
                loadModelAsset(set['file'], (glb) => {
                    loadAssetModel(json['model'], () => {
                        this.setupClips(set['clips'], glb.animations);
                        this.setupJoints();
                        this.play(json['default_clip'], 0);
                        this.update(0);
                        onReady(this);
                    }, this.obj3d);
                });
            });
        });
    }

    setupClips(entries, animations) {
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const animation = animations.find((a) => a.name === entry.id);
            if (!animation) {
                console.warn("No animation in the glb for clip, run tools/import/build-animations.mjs", entry.id);
                continue;
            }
            this.clips[entry.id] = entry;
            this.actions[entry.id] = this.mixer.clipAction(animation);
            this.applyClipSettings(entry.id);
        }
        this.mixer.addEventListener('finished', (e) => {
            const id = this.current;
            if (this.actions[id] === e.action && this.clips[id].hold !== true && id !== this.json['default_clip']) {
                this.play(this.json['default_clip']);
            }
        });
    }

    /** Take over a clip's loop, hold and time_scale; call after changing its entry. */
    applyClipSettings(id) {
        const entry = this.clips[id];
        const action = this.actions[id];
        action.setLoop(LOOPS[entry.loop], entry.loop === 'once' ? 1 : Infinity);
        // Also without hold: the last frame stays under the fade back to the default clip.
        action.clampWhenFinished = true;
        action.setEffectiveTimeScale(entry['time_scale']);
    }

    setupJoints() {
        this.obj3d.updateMatrixWorld(true);
        this.obj3d.traverse((node) => {
            if (node.isBone) this.bones[node.name] = node;
        });
        for (const name in this.json['joints']) {
            this.joints[name] = new Object3D();
            this.joints[name].name = 'joint_' + name;
            this.applyJointSettings(name);
        }
    }

    /** Take over a joint's bone and transform; call after changing its entry. */
    applyJointSettings(name) {
        const entry = this.json['joints'][name];
        const joint = this.joints[name];
        const bone = this.bones[entry['bone']];
        if (!bone) {
            console.warn("No such bone for joint", name, entry['bone']);
            return;
        }
        bone.add(joint);
        // The skeleton is modelled at its own scale (the pilot's at 1:100): undo it, up to the character's own scale.
        tempScale.set(1, 1, 1);
        for (let node = bone; node && node !== this.obj3d; node = node.parent) tempScale.multiply(node.scale);
        joint.position.fromArray(entry['offset']).divide(tempScale);
        joint.rotation.fromArray(entry['rot']);
        joint.scale.fromArray(entry['scale']).divide(tempScale);
    }

    /**
     * Cross fade to a clip, over its own fade time or the given one. A clip that plays once starts over when it is
     * played again; a looping one just carries on. In step: starts as far into the clip as the one before was, for two
     * gaits that have the same foot down at the same part of the clip.
     */
    play(id, fade, inStep) {
        const action = this.actions[id];
        if (!action) {
            console.warn("No such clip", id);
            return;
        }
        if (id === this.current && this.clips[id].loop !== 'once') return;
        const previous = this.actions[this.current];
        const seconds = fade === undefined ? this.clips[id].fade : fade;
        this.current = id;

        action.reset();
        this.applyClipSettings(id);
        action.setEffectiveWeight(1);
        action.play();
        if (inStep && previous) action.time = previous.time / previous.getClip().duration * action.getClip().duration;
        if (previous && previous !== action) {
            if (seconds > 0) {
                previous.fadeOut(seconds);
                action.fadeIn(seconds);
            } else {
                previous.stop();
            }
        }
    }

    /** Speed of the clip playing, on top of its own time_scale; play() of another clip starts at 1. */
    setRate(rate) {
        if (this.current !== null) {
            this.actions[this.current].setEffectiveTimeScale(this.clips[this.current]['time_scale'] * rate);
        }
    }

    update(tpf) {
        if (this.mixer !== null) this.mixer.update(tpf);
    }

    getObj3d() {
        return this.obj3d;
    }

    getJoint(name) {
        return this.joints[name];
    }

    /** Time in the current clip and its length, in the clip's own seconds. */
    getTime() {
        return this.current === null ? 0 : this.actions[this.current].time;
    }

    getDuration() {
        return this.current === null ? 0 : this.actions[this.current].getClip().duration;
    }

    /** Show the current clip alone at a time, e.g. for scrubbing. */
    setTime(time) {
        for (const id in this.actions) if (id !== this.current) this.actions[id].stop();
        const action = this.actions[this.current];
        action.stopFading();
        action.enabled = true;
        action.paused = false;
        action.setEffectiveWeight(1);
        action.play();
        action.time = time;
        this.mixer.update(0);
    }
}

export {AnimatedCharacter}
