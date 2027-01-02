import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {getBodyPointer} from "../../application/utils/PhysicsUtils.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../application/utils/FrameCallbacks.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {activateWorldEffects, preloadWorldEffects} from "../../3d/three/assets/WorldEffect.js";
import {blastDamage} from "../world/sites/ShapeDamage.js";
import {explode} from "./weapons/MissileImpact.js";
import {stopWatchingBlasts, stopWatchingHits, watchBlasts, watchHits} from "./weapons/WeaponHits.js";
import {pieceCentre, pieceSize} from "./PieceExtent.js";

// A vehicle that can be destroyed: hits and explosions near it take of its strength. With none left it blows up, and
// stays as a burning wreck.

const DESTROYED_FX = ['particles_explosion_bomb'];
const BURNING_FX = ['particles_explosion_rocket'];
const BURNS = 30;           // s
const BURN_EVERY = 0.35;    // s
const HOP = 4;              // m/s up, as it blows up
const ROLL = 0.9;           // rad/s

const centre = new Vector3();
const fire = new Object3D();

class PieceArmour {
    /** @param {ControllablePiece} piece  @param {{strength: number, max_hit: number}} armour  @param {function} onDestroyed */
    constructor(piece, armour, onDestroyed) {
        this.piece = piece;
        this.armour = armour;
        this.strength = armour.strength;
        this.onDestroyed = onDestroyed;
        this.pointer = null;    // of its body, which comes with its model
        this.burnt = 0;
        this.burnAt = 0;
        this.update = this.update.bind(this);
        this.blast = this.blast.bind(this);
        preloadWorldEffects(DESTROYED_FX);
        preloadWorldEffects(BURNING_FX);
        watchBlasts(this.blast);
        registerPrerenderCallback(this.update);
    }

    isDestroyed() {
        return this.strength <= 0;
    }

    /** An explosion counts from its middle to the vehicle's side. */
    blast(position, {radius, impulse}) {
        if (!this.pointer) return;
        const distance = pieceCentre(this.piece, centre).distanceTo(position) - pieceSize(this.piece) / 2;
        const share = 1 - Math.max(0, distance) / radius;
        if (share > 0) this.hit(blastDamage(share, impulse));
    }

    hit(momentum) {
        if (this.isDestroyed()) return;
        this.strength -= Math.min(momentum, this.armour.max_hit);
        if (this.isDestroyed()) this.destroy();
    }

    destroy() {
        const {piece} = this;
        piece.isWreck = true; // not a target any more (TargetSelection)
        explode(pieceCentre(piece, centre), DESTROYED_FX, null);
        const body = piece.getAmmoBody();
        const aux = AmmoAPI.getAuxVector3();
        body.activate();
        aux.setValue(0, HOP, 0);
        body.setLinearVelocity(aux);
        aux.setValue((Math.random() - 0.5) * ROLL, 0, (Math.random() < 0.5 ? -1 : 1) * ROLL);
        body.setAngularVelocity(aux);
        this.onDestroyed();
    }

    update() {
        if (this.piece.closed) return this.close();
        const body = this.pointer === null && this.piece.getAmmoBody();
        if (body) {
            this.pointer = getBodyPointer(body);
            watchHits(this.pointer, (momentum) => this.hit(momentum));
        }
        if (!this.isDestroyed()) return;
        this.burnt += getFrame().tpf;
        if (this.burnt > BURNS) return this.close();
        if (this.burnt < this.burnAt) return;
        this.burnAt = this.burnt + BURN_EVERY;
        pieceCentre(this.piece, fire.position);
        fire.up.set(2, 2, 2);
        activateWorldEffects(fire, BURNING_FX);
    }

    close() {
        unregisterPrerenderCallback(this.update);
        stopWatchingBlasts(this.blast);
        if (this.pointer !== null) stopWatchingHits(this.pointer);
        this.pointer = null;
    }
}

export {PieceArmour};
