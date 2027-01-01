import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {getAssetBoneByName} from "../../application/utils/AssetUtils.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {MATH} from "../../application/MATH.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {getCamera} from "../../3d/three/ThreeContext.js";

// The moving parts of a cockpit: gauge needles, gyros, stick, pedals and levers (game:Instruments, a Piece doc's
// instruments). Each entry turns or moves one bone of the piece's model by one value, through a curve that follows the
// marks of its dial. The bones are the instruments' own; the parts that also move outside (surfaces, gear, canopy)
// stay with the vehicle's control dynamics.

const DEG = Math.PI / 180;
const GRAVITY = 9.81;
const DRAW_DISTANCE = 60; // m from the camera; needles farther away hold still
const AXES = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };
const WRAPPING = { heading: true, roll: true }; // smoothed the short way round

const forward = new Vector3();
const left = new Vector3();
const up = new Vector3();
const felt = new Vector3();
const offset = new Vector3();
const turn = new Quaternion();

/** The curve's value at x ([[in, out], ...] with rising in), held at its ends. */
function curveValue(curve, x) {
    if (x <= curve[0][0]) return curve[0][1];
    for (let i = 1; i < curve.length; i++) {
        const b = curve[i];
        if (x <= b[0]) {
            const a = curve[i - 1];
            return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
        }
    }
    return curve[curve.length - 1][1];
}

class PieceInstruments {
    constructor(piece, json) {
        this.piece = piece;
        this.flight = { roll: 0, pitch: 0, heading: 0, speed: 0, altitude: 0, radar_altitude: 0, climb_rate: 0, g: 1, slip: 0, engine: 0 };
        this.velocity = new Vector3();
        this.acceleration = new Vector3();
        this.started = false;
        this.entries = [];
        this.bones = [];
        const byName = {};
        for (const item of json.parts) {
            const bone = getAssetBoneByName(piece.assetInstance, item.bone);
            if (!bone) {
                console.warn('Instruments ' + json.id + ': no bone ' + item.bone);
                continue;
            }
            // Several entries can drive one bone (a stick's two axes).
            if (!byName[item.bone]) {
                byName[item.bone] = { bone: bone, position: bone.position.clone(), quaternion: bone.quaternion.clone() };
                this.bones.push(byName[item.bone]);
            }
            this.entries.push({ item: item, rest: byName[item.bone], value: null });
        }
    }

    sampleFlight(tpf) {
        const flight = this.flight;
        const obj3d = this.piece.getObj3d();
        const body = this.piece.getAmmoBody();
        forward.copy(AXES.z).applyQuaternion(obj3d.quaternion);
        left.copy(AXES.x).applyQuaternion(obj3d.quaternion);
        up.copy(AXES.y).applyQuaternion(obj3d.quaternion);

        flight.pitch = Math.asin(MATH.clamp(forward.y, -1, 1)) / DEG;
        flight.roll = Math.atan2(left.y, up.y) / DEG;               // right wing down
        flight.heading = Math.atan2(forward.x, -forward.z) / DEG;   // clockwise from north (-Z)
        flight.altitude = obj3d.position.y;
        const ground = terrainAt(obj3d.position); // the position's own height where there is no terrain
        flight.radar_altitude = Math.max(0, obj3d.position.y - (ground === obj3d.position.y ? 0 : Math.max(0, ground)));

        const engine = Object.values(this.piece.propulsion)[0];
        flight.engine = engine ? engine.state.dry : 0;

        if (!body || !(tpf > 0)) return;
        const linear = body.getLinearVelocity();
        felt.set(linear.x(), linear.y(), linear.z());
        // Smoothed over about 0.2 s: a frame holds a whole number of physics steps, so its own change jumps.
        if (this.started) this.acceleration.lerp(offset.copy(felt).sub(this.velocity).divideScalar(tpf), Math.min(1, tpf / 0.2));
        this.velocity.copy(felt);
        flight.speed = felt.length();
        flight.climb_rate = felt.y;
        felt.copy(this.acceleration);
        felt.y += GRAVITY;
        flight.g = felt.dot(up) / GRAVITY;
        // The way a ball rolls: to the right when the seat pushes to the left.
        flight.slip = Math.atan2(felt.dot(left), Math.max(1, Math.abs(felt.dot(up)))) / DEG;
    }

    sourceValue(item) {
        if (item.sample) return this.flight[item.sample];
        if (item.input) return this.piece.inputs[item.input] ? this.piece.getInputState(item.input) : 0;
        const dynamic = this.piece.assetInstance.getControlDynamic(item.dynamic);
        return dynamic ? dynamic.getControlValue() : 0;
    }

    /** Called every frame, once the piece's transform is set. */
    update() {
        const near = getCamera().position.distanceTo(this.piece.getObj3d().position) < DRAW_DISTANCE;
        if (!near) {
            this.started = false;
            return;
        }
        const tpf = getFrame().tpf;
        if (!this.started) this.acceleration.set(0, 0, 0);
        this.sampleFlight(tpf);

        for (const rest of this.bones) {
            rest.bone.position.copy(rest.position);
            rest.bone.quaternion.copy(rest.quaternion);
        }
        for (const entry of this.entries) {
            const item = entry.item;
            let change = this.sourceValue(item) - entry.value;
            if (WRAPPING[item.sample]) change -= 360 * Math.round(change / 360);
            const share = this.started && item.lag ? Math.min(1, tpf / item.lag) : 1;
            entry.value += change * share;

            let out = entry.value * (item.scale ?? 1);
            if (item.curve) out = curveValue(item.curve, out);
            out *= item.factor ?? 1;
            if (item.rotate) entry.rest.bone.quaternion.multiply(turn.setFromAxisAngle(AXES[item.rotate], out * DEG));
            else entry.rest.bone.position.add(offset.copy(AXES[item.move]).multiplyScalar(out).applyQuaternion(entry.rest.quaternion));
        }
        this.started = true;
    }
}

export {PieceInstruments};
