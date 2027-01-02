import {Vector3} from "../../../../libs/three/Three.Core.js";
import {ENUMS} from "../../application/ENUMS.js";
import {getBodyPointer} from "../../application/utils/PhysicsUtils.js";
import {getGamePlayer} from "../../application/utils/GameUtils.js";
import {isAircraft} from "../pieces/PieceKind.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";

// Whether the aircraft the player is in has crashed: into the sea, or so hard into something that it would not fly on.
// Its wheels are not part of its body, so a landing does not count, however hard.

const HARD_HIT = 5;         // m/s its body is slowed down by in one physics step ...
const HARD_SECOND = 14;     // ... or lately, in about half a second: standing on its belly is 5
const FORGET = 2;           // 1/s
const UNDER_GROUND = 5;     // m

const position = new Vector3();

class CrashWatch {
    constructor() {
        this.piece = null;
        this.crashed = false;
        this.slowed = 0;        // m/s lately
        this.step = this.step.bind(this);
        AmmoAPI.registerPhysicsStepCallback(this.step);
    }

    step(seconds) {
        const piece = getGamePlayer().call.getPlayerControllable();
        if (piece !== this.piece) {
            this.piece = piece;
            this.crashed = false;
            this.slowed = 0;
        }
        if (this.crashed || !piece || piece.closed || !isAircraft(piece)) return;
        const body = piece.getAmmoBody();
        if (!body) return;

        let impulse = 0;
        const own = getBodyPointer(body);
        AmmoAPI.forEachContact((a, b, pushed) => {
            if (a === own || b === own) impulse += pushed;
        });
        const change = impulse / piece.getMass();
        this.slowed += change - this.slowed * Math.min(1, FORGET * seconds);

        const origin = body.getWorldTransform().getOrigin();
        position.set(origin.x(), origin.y(), origin.z());
        this.crashed = change > HARD_HIT || this.slowed > HARD_SECOND
            || piece.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WATER) > 0
            || position.y < terrainAt(position) - UNDER_GROUND;
    }

    close() {
        AmmoAPI.unregisterPhysicsStepCallback(this.step);
    }
}

export {CrashWatch};
