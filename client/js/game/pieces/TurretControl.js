import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {getAssetBoneByName} from "../../application/utils/AssetUtils.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {MATH} from "../../application/MATH.js";
import {getGamePlayer} from "../../application/utils/GameUtils.js";
import {addPrerenderCallback, unregisterPrerenderCallback} from "../../application/utils/FrameCallbacks.js";

// The gun turrets of a ship (game:Turrets, a Piece doc's turrets), all laid on one aim: a compass bearing and an elevation
// over the horizon that the player's stick moves (INPUT_YAW, INPUT_PITCH). The aim holds while the ship turns and rolls,
// as a gun director's does. Each turret trains towards it as fast as it can and as far as its arc goes. One that cannot
// bear on it does not fire (its hardpoint is blocked) and waits at the end of its arc.

const DEG = Math.PI / 180;
const Y = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);

const direction = new Vector3();
const inverse = new Quaternion();
const turn = new Quaternion();

const wrap = (angle) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
const towards = (value, target, step) => value + MATH.clamp(target - value, -step, step);

class TurretControl {
    constructor(ship, json) {
        const aim = {bearing: 0, elevation: 0, laid: false};
        this.aim = aim;

        const turrets = json.turrets.map((config) => {
            const bones = [config.train.bone, config.elevate.bone].map((name) => {
                const bone = getAssetBoneByName(ship.assetInstance, name);
                if (!bone) console.warn('Turrets ' + json.id + ': no bone ' + name);
                return bone ? {bone, rest: bone.quaternion.clone()} : null;
            });
            // Guns that point astern at rest are raised by turning them the other way about the bone's axis.
            return {config, bones, rest: config.rest * DEG, raise: Math.cos(config.rest * DEG) < 0 ? 1 : -1, train: 0, elevation: 0};
        });
        this.turrets = turrets;

        function heading() {
            direction.set(0, 0, 1).applyQuaternion(ship.getObj3d().quaternion);
            return Math.atan2(direction.x, direction.z);
        }

        // Finer near the middle of the stick.
        const stick = (id) => {
            const value = ship.inputs[id] ? ship.getInputState(id) : 0;
            return value * Math.abs(value);
        };

        function moveAim(tpf) {
            if (!aim.laid) {
                aim.bearing = heading() + json.start.bearing * DEG;
                aim.elevation = json.start.elevation * DEG;
                aim.laid = true;
            }
            aim.bearing = wrap(aim.bearing - stick('INPUT_YAW') * json.stick.train * DEG * tpf);
            const limits = json.limits;
            aim.elevation = MATH.clamp(aim.elevation - stick('INPUT_PITCH') * json.stick.elevate * DEG * tpf, limits.min * DEG, limits.max * DEG);
        }

        function lay(turret, manned, tpf) {
            const {config, bones} = turret;
            let train = 0, elevation = 0, blocked = false;
            if (manned) {
                const flat = Math.cos(aim.elevation);
                direction.set(Math.sin(aim.bearing) * flat, Math.sin(aim.elevation), Math.cos(aim.bearing) * flat);
                direction.applyQuaternion(inverse.copy(ship.getObj3d().quaternion).invert());
                train = wrap(Math.atan2(direction.x, direction.z) - turret.rest);
                elevation = Math.asin(MATH.clamp(direction.y, -1, 1));
                const arc = config.train.arc * DEG;
                blocked = Math.abs(train) > arc;
                if (blocked) train = (turret.train === 0 ? Math.sign(train) : Math.sign(turret.train)) * arc;
            }
            const point = ship.getDynamicPoint(config.hardpoint);
            if (point) point.blocked = blocked;
            turret.train = towards(turret.train, train, config.train.speed * DEG * tpf);
            turret.elevation = towards(turret.elevation, MATH.clamp(elevation, config.elevate.min * DEG, config.elevate.max * DEG), config.elevate.speed * DEG * tpf);
            if (bones[0]) bones[0].bone.quaternion.copy(bones[0].rest).multiply(turn.setFromAxisAngle(Y, turret.train));
            if (bones[1]) bones[1].bone.quaternion.copy(bones[1].rest).multiply(turn.setFromAxisAngle(X, turret.raise * turret.elevation));
        }

        function update() {
            const tpf = getFrame().tpf;
            const manned = getGamePlayer()?.call.getPlayerControllable() === ship; // the tools have no player
            if (manned) moveAim(tpf);
            else aim.laid = false;
            for (const turret of turrets) lay(turret, manned, tpf);
        }

        addPrerenderCallback(update);
        this.close = function() {
            unregisterPrerenderCallback(update);
        };
    }
}

export {TurretControl};
