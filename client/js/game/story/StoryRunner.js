import {Vector3} from "../../../../libs/three/Three.Core.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {getGamePlayer, getGameWorld, resetGame} from "../../application/utils/GameUtils.js";
import {ENUMS} from "../../application/ENUMS.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../application/utils/FrameCallbacks.js";
import {isPressed} from "../../application/ui/input/KeyboardState.js";
import {DomStory} from "../../application/ui/dom/DomStory.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {preloadWorldEffects} from "../../3d/three/assets/WorldEffect.js";
import {pieceCentre} from "../pieces/PieceExtent.js";
import {isAircraft} from "../pieces/PieceKind.js";
import {activePieces} from "../pieces/ActivePieces.js";
import {explode} from "../pieces/weapons/MissileImpact.js";
import {getSelectedTarget} from "../player/TargetSelection.js";
import {StoryMachine} from "./StoryMachine.js";
import {StoryCharacter} from "./StoryCharacter.js";
import {StoryAircraft} from "./StoryAircraft.js";
import {StoryPlace} from "./StoryPlace.js";
import {StoryPortrait} from "./StoryPortrait.js";
import {StoryCamera} from "./StoryCamera.js";
import {CrashWatch} from "./CrashWatch.js";

// Plays a story:Narrative in its scenario, which GameWorld has started: the states (StoryMachine), the actors, what is
// true in the game for the triggers, and what the player is shown (DomStory).

const TALK_KEY = 'x';       // the key for getting into vehicles too
const CRASH_FX = ['particles_explosion_bomb'];
const VEHICLES = 'VEHICLES';
const TARGET_SIZE = 56;     // m across: the wings of a B-52
const EARSHOT = 20;         // m: someone farther away speaks over the radio, with their portrait

const nose = new Vector3();
const toActor = new Vector3();

function onWheels(piece) {
    return piece.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WHEELS) === 1;
}

class StoryRunner {
    /** @param {string} id  @param {object} narrative */
    constructor(id, narrative) {
        this.id = id;
        this.narrative = narrative;
        this.actors = new Map();
        this.events = new Set();    // of this frame: what the player did in the UI
        this.camera = null;
        this.watching = null;       // the player's piece while the story has the camera: its controls are put away
        this.endingTimer = null;
        this.crashShown = false;
        this.keyDown = true;        // has to be let go first
        this.portraits = new Map(); // by actor id
        for (const config of narrative.characters || []) {
            this.actors.set(config.id, new StoryCharacter(config));
            this.portraits.set(config.id, new StoryPortrait(config.character));
        }
        this.places = new Map((narrative.places || []).map((config) => [config.id, new StoryPlace(config)]));
        preloadWorldEffects(CRASH_FX);
        this.crash = new CrashWatch();
        this.dom = new DomStory();
        this.machine = new StoryMachine(narrative, (state) => this.enter(state));
        this.machine.start();
        this.update = this.update.bind(this);
        registerPrerenderCallback(this.update);
    }

    // ---------------------------------------------------------------------------------- states

    enter(state) {
        const actions = state.enter || [];
        if (this.camera && !state.ending && !actions.some(({type}) => type === 'CAMERA')) this.releaseCamera();
        this.dom.closeQuest();
        if (state.ending) this.dom.clearMessage(); // e.g. good advice for a flight that is over
        this.dom.setObjective(state.objective, state.hint);
        this.dom.setCheckpoints(this.machine.checkpoints());
        for (const action of actions) this.run(action);
        if (state.ending) this.endingTimer = setTimeout(() => this.showEnding(state.ending), (state.ending.delay || 0) * 1000);
    }

    run(action) {
        if (action.type === 'SPAWN') {
            if (this.actors.has(action.actor)) return; // the state is entered again
            this.actors.set(action.actor, new StoryAircraft(this.narrative.aircraft.find(({id}) => id === action.actor)));
        } else if (action.type === 'OPEN_QUEST') {
            const {quest} = this.narrative;
            this.dom.openQuest(quest, this.labelOf(quest.giver), () => this.events.add('QUEST_ACCEPTED'), () => this.events.add('QUEST_DECLINED'));
        } else if (action.type === 'MESSAGE') {
            this.say(action);
        } else if (action.type === 'CAMERA') {
            this.releaseCamera();
            this.watching = getGamePlayer().call.getPlayerControllable();
            if (this.watching) this.watching.detachUi();
            this.camera = new StoryCamera(action.shots, (id) => this.actors.get(id));
        }
    }

    say({speaker, text, seconds}) {
        const piece = getGamePlayer().call.getPlayerControllable();
        const actor = this.actors.get(speaker);
        const near = piece && piece.assetInstance && actor && actor.getMarkerPos().distanceTo(piece.getPos()) < EARSHOT;
        this.dom.showMessage(this.labelOf(speaker), text, seconds, near ? null : this.portraits.get(speaker));
    }

    labelOf(id) {
        const actor = this.actors.get(id);
        return actor ? actor.label : '';
    }

    releaseCamera() {
        if (!this.camera) return;
        this.camera.release();
        this.camera = null;
        const piece = this.watching;
        this.watching = null;
        if (piece && !piece.closed && piece === getGamePlayer().call.getPlayerControllable()) piece.attachUi();
    }

    showEnding(ending) {
        const again = {label: ending.result === 'FAIL' ? 'Try again' : 'Play again', onClick: () => getGameWorld().call.startStory(this.id)};
        // After a success the player can stay in the world, unless the plane they sit in is a wreck.
        const leave = ending.result === 'FAIL' || this.crash.crashed
            ? {label: 'Back to start', onClick: resetGame}
            : {label: 'Carry on', onClick: () => getGameWorld().call.closeStory()};
        this.dom.showEnding(ending, [again, leave], this.machine.checkpoints());
    }

    // ---------------------------------------------------------------------------------- triggers

    isTrue({type, actor: id, place: placeId, metres, degrees, speed}) {
        const piece = getGamePlayer().call.getPlayerControllable();
        const actor = this.actors.get(id);
        const place = this.places.get(placeId);
        const onFoot = !!(piece && piece.json && piece.json['character']);
        switch (type) {
            case 'TALKED': return this.events.has('TALKED ' + id);
            case 'QUEST_ACCEPTED':
            case 'QUEST_DECLINED': return this.events.has(type);
            case 'BOARDED': return isAircraft(piece);
            case 'ON_FOOT': return onFoot;
            case 'AIRBORNE': return !!piece && !onFoot && !onWheels(piece)
                && piece.getPos().y - Math.max(0, terrainAt(piece.getPos())) > metres;
            case 'NEAR': return !!piece && !!(actor || place) && piece.getPos().distanceTo((actor || place).getMarkerPos(piece.getPos())) < metres;
            case 'LINED_UP': {
                if (!isAircraft(piece) || !(actor || place) || onWheels(piece)) return false;
                nose.set(0, 0, 1).applyQuaternion(piece.getObj3d().quaternion);
                if (place) return place.isLinedUp(piece.getPos(), nose, metres, degrees);
                toActor.subVectors(actor.getMarkerPos(), piece.getPos());
                return toActor.length() < metres && toActor.angleTo(nose) * 180 / Math.PI < degrees;
            }
            case 'LANDED': return isAircraft(piece) && !!place && onWheels(piece) && place.isOn(piece.getPos())
                && piece.assetInstance.getAssetBodyVelocity().length() < speed;
            case 'DESTROYED': return !!actor && actor.destroyed;
            case 'BOMBS_DROPPED': return !!actor && actor.bombsDropped;
            case 'CRASHED': return this.crash.crashed;
            default: return false;
        }
    }

    // ---------------------------------------------------------------------------------- frame

    update() {
        const {tpf} = getFrame();
        const piece = getGamePlayer().call.getPlayerControllable();
        const ready = !!(piece && piece.assetInstance && activePieces.includes(piece));
        for (const actor of this.actors.values()) {
            if (ready && actor.canTalk) actor.update(tpf, piece.getPos());
        }
        this.talkTo(ready ? piece : null);
        if (this.crash.crashed && !this.crashShown) explode(piece.getPos(), CRASH_FX, null);
        this.crashShown = this.crash.crashed;

        this.machine.update(tpf, (trigger) => this.isTrue(trigger));
        this.events.clear();
        this.dom.setMarkers(this.markers(ready ? piece : null));
        this.dom.setInVehicle(ready && !piece.json['character'] && !this.camera);
        this.showTracked();
    }

    /** The key does what a click on the marker of someone near does. */
    talkTo(piece) {
        const key = isPressed(TALK_KEY) === true;
        const pressed = key && !this.keyDown;
        this.keyDown = key;
        if (!pressed || !piece) return;
        const marked = (this.machine.state.markers || []).find(({target}) => this.canTalk(target, piece));
        if (marked) this.events.add('TALKED ' + marked.target);
    }

    canTalk(id, piece) {
        const actor = this.actors.get(id);
        return !!(actor && actor.canTalk && piece && piece.json['character'] && actor.canTalk(piece.getPos()));
    }

    markers(piece) {
        if (this.camera) return [];
        const markers = [];
        for (const {target, symbol, label} of this.machine.state.markers || []) {
            if (target === VEHICLES) {
                for (const vehicle of activePieces) {
                    if (vehicle === piece || vehicle.isStoryPiece || !vehicle.assetInstance) continue;
                    const seat = !vehicle.json['character'] && !vehicle.driver && vehicle.getDynamicPoint('SEAT_PILOT');
                    if (!seat) continue;
                    seat.updateDynamicPoint();
                    markers.push({key: vehicle, symbol, label: label || vehicle.getLabel(), position: seat.getPos(), rise: 2, onClick: null});
                }
                continue;
            }
            if (this.places.has(target)) {
                const place = this.places.get(target);
                if (piece) markers.push({key: target, symbol, label: label || place.label, position: place.getMarkerPos(piece.getPos()), rise: 0, onClick: null});
                continue;
            }
            const actor = this.actors.get(target);
            if (!actor || actor.crashed) continue;
            if (actor.piece && actor.piece === getSelectedTarget()) continue; // has the crosshair of the selected target
            const drawn = symbol === 'TARGET' && actor.piece && !actor.piece.closed;
            const place = drawn ? pieceCentre(actor.piece, new Vector3()) : actor.getMarkerPos();
            const talk = this.canTalk(target, piece) ? () => this.events.add('TALKED ' + target) : null;
            markers.push({key: target, symbol, label: talk ? 'Talk (X)' : label || actor.label, position: place, rise: 0, size: symbol === 'TARGET' ? TARGET_SIZE : 0, onClick: talk});
        }
        const from = piece ? piece.getPos() : null;
        for (const marker of markers) marker.distance = from ? marker.position.distanceTo(from) : null;
        return markers;
    }

    showTracked() {
        const {track} = this.machine.state;
        const actor = track ? this.actors.get(track) : null;
        this.dom.setTracked(actor ? {label: actor.label, strength: actor.getStrength(), seconds: actor.secondsToTarget()} : null);
    }

    close() {
        clearTimeout(this.endingTimer);
        unregisterPrerenderCallback(this.update);
        this.releaseCamera();
        this.crash.close();
        for (const actor of this.actors.values()) actor.close();
        this.dom.close();
        for (const portrait of this.portraits.values()) portrait.close();
    }
}

export {StoryRunner};
