import {Vector3} from "../../../../../libs/three/Three.Core.js";
import {getGamePlayer, resetGame} from "../../../application/utils/GameUtils.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";
import {DomStory} from "../../../application/ui/dom/DomStory.js";
import {preloadWorldEffects} from "../../../3d/three/assets/WorldEffect.js";
import {PieceArmour} from "../../pieces/PieceArmour.js";
import {pieceCentre, pieceSize} from "../../pieces/PieceExtent.js";
import {explode} from "../../pieces/weapons/MissileImpact.js";
import {getSelectedTarget} from "../../player/TargetSelection.js";
import {CrashWatch} from "../../story/CrashWatch.js";

// A ground attack (the "attack" of a scenario put together with a game:AttackSetup): a crosshair on every target that
// is left and how many those are, until all are destroyed or the player has crashed.

const ENDS_AFTER = 2.5;     // s: to see what happened
const CRASH_FX = ['particles_explosion_bomb'];

class AttackMission {
    /** @param {object} attack  {objective, done, targets: how many, inputs: set as it begins}  @param {function} again */
    constructor(attack, again) {
        this.attack = attack;
        this.again = again;
        this.left = attack.targets;
        this.targets = [];      // {piece, armour: PieceArmour, position}
        this.endingTimer = null;
        this.crash = null;
        this.dom = new DomStory();
        this.dom.setTracked(null);
        this.dom.setCheckpoints([]);
        this.update = this.update.bind(this);
        preloadWorldEffects(CRASH_FX);
        registerPrerenderCallback(this.update);
    }

    addTarget(piece, armour) {
        piece.controlsParked = true; // nobody gets in; its controls stay as they are
        this.targets.push({piece, armour: new PieceArmour(piece, armour, () => this.oneLess()), position: new Vector3()});
    }

    /** One will not come: a file of it failed to load. */
    targetMissing() {
        this.attack = {...this.attack, targets: this.attack.targets - 1};
        this.oneLess();
    }

    /** The player flies. */
    begin(piece) {
        for (const id in this.attack.inputs) {
            if (piece.inputs[id]) piece.restInput(id, this.attack.inputs[id]);
        }
        this.crash = new CrashWatch();
        this.showObjective();
    }

    showObjective() {
        const {objective, targets} = this.attack;
        if (this.crash && !this.endingTimer) this.dom.setObjective(`${objective}: ${targets - this.left} of ${targets}`);
    }

    oneLess() {
        this.left--;
        this.showObjective();
        if (this.left === 0) this.end({result: 'SUCCESS', title: 'Targets destroyed', text: this.attack.done});
    }

    end(ending) {
        if (this.endingTimer) return;
        const success = ending.result === 'SUCCESS';
        const buttons = [{label: success ? 'Attack again' : 'Try again', onClick: this.again}, {label: 'Main menu', onClick: resetGame}];
        if (success) buttons.push({label: 'Fly on', onClick: () => this.close()});
        this.endingTimer = setTimeout(() => this.dom.showEnding(ending, buttons), ENDS_AFTER * 1000);
    }

    update() {
        const player = getGamePlayer().call.getPlayerControllable();
        if (this.crash && this.crash.crashed && !this.endingTimer) {
            explode(player.getPos(), CRASH_FX, null);
            this.end({result: 'FAIL', title: 'You crashed', text: `${this.left} of ${this.attack.targets} targets are left.`});
        }
        this.dom.setMarkers(this.crash && player ? this.markers(player.getPos()) : []);
    }

    /** Only the nearest has its name and distance: from far away they are all in one place. */
    markers(from) {
        const markers = [];
        for (const {piece, armour, position} of this.targets) {
            if (piece.closed || armour.isDestroyed() || piece === getSelectedTarget()) continue;
            pieceCentre(piece, position);
            markers.push({key: piece, symbol: 'TARGET', label: '', position, rise: 0, size: pieceSize(piece) || 1, distance: null, onClick: null, away: position.distanceTo(from)});
        }
        if (!markers.length) return markers;
        const nearest = markers.reduce((best, marker) => marker.away < best.away ? marker : best);
        nearest.label = nearest.key.getLabel();
        nearest.distance = nearest.away;
        return markers;
    }

    close() {
        clearTimeout(this.endingTimer);
        unregisterPrerenderCallback(this.update);
        for (const {armour} of this.targets) armour.close();
        if (this.crash) this.crash.close();
        this.dom.close();
    }
}

export {AttackMission};
