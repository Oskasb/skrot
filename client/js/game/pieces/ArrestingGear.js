import {CylinderGeometry, Group, Matrix4, Mesh, Object3D, Quaternion, Vector3} from "three";
import {MeshStandardNodeMaterial} from "three/webgpu";
import {MATH} from "../../application/MATH.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {getAssetBoneByName} from "../../application/utils/AssetUtils.js";
import {bodyTransformToObj3d} from "../../application/utils/PhysicsUtils.js";
import {velocityAt} from "../../application/physics/MovingGroundWheels.js";
import {activePieces} from "./ActivePieces.js";

// The arresting wires of a carrier (vehicles:ArrestingGear, named by the piece's "arrestingGear"). An aircraft with a
// HOOK_TIP point and a DYNAMIC_HOOK catches a wire when the tip of its lowered hook comes over it low enough, on the
// way up the runway. The wire then runs out from its two sheaves and brakes the aircraft over the same distance
// whatever its weight and speed (the constant run-out valve of the real gear), also against its engines. It holds the
// aircraft until the hook goes up, and is wound back in.
//
// Runway coordinates: along the runway from the ramp, to the right of its centreline, and up from the deck, in metres.

const HOOK_POINT = 'HOOK_TIP';
const HOOK_DYNAMIC = 'DYNAMIC_HOOK';
const DECK_LIFT = 'DECK';        // the deck's part in the hook dynamic, beside the lever's
const HOOK_DOWN = 0.5;          // of the pilot's lever, from which the hook can catch and below which it lets go
const NEAR = 400;               // m from the ship, where hooks are followed
const MAX_BRAKING = 45;         // m/s2
const TAKE_UP = 5;              // m of run-out until it brakes fully
const HOLD_SPEED = 1.5;         // m/s, below which it holds the aircraft; also at the end of its run-out
const HOLD_BRAKING = 16;        // m/s2 it can hold with: more than full afterburner
const REWIND_SPEED = 12;        // m/s
const VIEW_GROW = 0.0012;       // the wire is drawn at least this wide per metre from the camera ...
const VIEW_GROW_MAX = 4;        // ... up to so many times its own width

const shipPose = new Object3D();
const piecePose = new Object3D();
const relative = new Vector3();
const shipVel = new Vector3();
const pull = new Vector3();
const toSheave = new Vector3();
const world = new Vector3();
const pivot = new Vector3();
const inverse = new Quaternion();
const boneQuat = new Quaternion();
const boneScale = new Vector3();
const boneMatrix = new Matrix4();
const UP = new Vector3(0, 1, 0);

class ArrestingGear {
    constructor(ship, config) {
        const ramp = new Vector3().fromArray(config.ramp);
        const heading = config.heading / 180 * Math.PI;
        const ahead = new Vector3(Math.sin(heading), 0, Math.cos(heading));
        const right = new Vector3(-ahead.z, 0, ahead.x);
        const halfSpan = config.span / 2;

        const geometry = new CylinderGeometry(1, 1, 1, 6);
        const housing = new CylinderGeometry(0.28, 0.4, 0.14, 12);
        const material = new MeshStandardNodeMaterial({color: 0x8d8f8c, metalness: 0.6, roughness: 0.5});
        const group = new Group();

        const wires = config.wires.map((distance, i) => {
            const halves = [new Mesh(geometry, material), new Mesh(geometry, material)];
            const sheaves = [-1, 1].map((sign) => ({along: distance, side: sign * halfSpan}));
            for (const sheave of sheaves) {
                const mesh = new Mesh(housing, material);
                toShip(sheave.along, sheave.side, 0.07, mesh.position);
                group.add(mesh);
            }
            group.add(...halves);
            // out: how far its middle is pulled; at: where along and beside the runway the hook has it
            return {number: i + 1, distance, halves, sheaves, out: 0, side: 0, height: config.height, piece: null, hold: null};
        });
        this.wires = wires;
        const hooks = new Map(); // piece -> what is known of its hook

        ship.getObj3d().add(group);

        /** Runway coordinates to the ship's axes. */
        function toShip(along, side, up, out) {
            return out.copy(ramp).addScaledVector(ahead, along).addScaledVector(right, side).setY(ramp.y + up);
        }

        /** World position to runway coordinates {along, side, up}. */
        function toRunway(position, pose, out) {
            relative.copy(position).sub(pose.position).applyQuaternion(inverse.copy(pose.quaternion).invert()).sub(ramp);
            out.along = relative.dot(ahead);
            out.side = relative.dot(right);
            out.up = relative.y;
            return out;
        }

        function hookOf(piece) {
            if (!piece.assetInstance || !piece.getAmmoBody()) return null;
            let hook = hooks.get(piece);
            if (!hook) {
                const point = piece.getDynamicPoint(HOOK_POINT);
                const dynamic = piece.assetInstance.getControlDynamic(HOOK_DYNAMIC);
                if (!point || !dynamic || !point.json.bone) return null;
                hook = {piece, dynamic, bone: getAssetBoneByName(piece.assetInstance, point.json.bone),
                    offset: new Vector3().fromArray(point.json.pos), tip: new Vector3(), pivot: new Vector3(), frame: -1,
                    now: {along: 0, side: 0, up: 0}, before: null, wire: null, lift: 0};
                hook.factor = Math.abs(dynamic.targets[0].joints[0].factor) || 1;
                hooks.set(piece, hook);
            }
            return hook;
        }

        /**
         * Tip and pivot of the hook in the aircraft's axes. From the bone's place in the aircraft, not in the world: that
         * one is of the last drawn frame, which a landing aircraft has left metres behind.
         */
        function updateHookPose(hook) {
            const frame = getFrame().frame;
            if (hook.frame === frame) return;
            hook.frame = frame;
            const obj3d = hook.piece.getObj3d();
            boneMatrix.identity();
            for (let node = hook.bone; node !== null && node !== obj3d; node = node.parent) boneMatrix.premultiply(node.matrix);
            boneMatrix.decompose(hook.pivot, boneQuat, boneScale);
            hook.pivot.multiply(obj3d.scale); // the model's bones are in its own units
            hook.tip.copy(hook.offset).applyQuaternion(boneQuat).add(hook.pivot);
        }

        function isDown(hook) {
            return hook.dynamic.call.getContributionWithout(DECK_LIFT) > HOOK_DOWN;
        }

        /** The hook does not go through the deck: it trails on it, held up as far as the deck needs. */
        function liftHook(hook) {
            const {tip, pivot:pin, now} = hook;
            let lift = 0;
            if (now.along > 0 && now.along < config.length && Math.abs(now.side) < halfSpan * 1.5) {
                const length = tip.distanceTo(pin);
                const angle = Math.asin(MATH.clamp((pin.y - tip.y) / length, -1, 1));
                const pinHeight = pivotHeight(hook);
                const allowed = Math.asin(MATH.clamp((pinHeight - 0.05) / length, -1, 1));
                const wanted = hook.dynamic.call.getContributionWithout(DECK_LIFT);
                lift = MATH.clamp(hook.dynamic.state.value + (allowed - angle) / hook.factor - wanted, -wanted, 0);
                if (pinHeight > length) lift = 0;
            }
            if (Math.abs(lift - hook.lift) < 0.02 && (lift !== 0 || hook.lift === 0)) return;
            hook.lift = lift;
            hook.dynamic.setTargetState(lift, undefined, DECK_LIFT);
        }

        const pinAt = {along: 0, side: 0, up: 0};
        function pivotHeight(hook) {
            world.copy(hook.pivot).applyQuaternion(piecePose.quaternion).add(piecePose.position);
            return toRunway(world, shipPose, pinAt).up;
        }

        function release(wire) {
            const hook = hooks.get(wire.piece);
            if (hook) hook.wire = null;
            wire.piece = null;
            wire.hold = null;
        }

        /** Brakes the aircraft with the wire it has. */
        function brake(wire, hook, stepTime) {
            const {piece, now} = hook;
            const body = piece.getAmmoBody();
            const out = now.along - wire.distance;
            if (!isDown(hook) || out < -2 || out > config.runout * 1.25) {
                release(wire);
                return;
            }
            wire.out = Math.max(0, out);
            wire.side = now.side;
            wire.height = Math.max(config.height, now.up);

            // Both ends pull alike, each towards its sheave.
            pull.set(0, 0, 0);
            for (const sheave of wire.sheaves) {
                toSheave.copy(ahead).multiplyScalar(sheave.along - now.along).addScaledVector(right, sheave.side - now.side);
                if (toSheave.lengthSq() > 0.01) pull.add(toSheave.normalize());
            }
            if (pull.lengthSq() < 0.04 || out < 0.5) pull.copy(ahead).negate();
            pull.normalize().applyQuaternion(shipPose.quaternion);

            world.copy(hook.pivot).applyQuaternion(piecePose.quaternion).add(piecePose.position);
            velocityAt(body, world, relative).sub(velocityAt(ship.getAmmoBody(), world, shipVel));
            const speed = -relative.dot(pull);

            let braking;
            if (wire.hold === null && speed > HOLD_SPEED && out < config.runout - 1) {
                const left = Math.max(1, config.runout - out);
                braking = Math.min(MAX_BRAKING, speed * speed / (2 * left)) * Math.min(1, 0.2 + out / TAKE_UP);
            } else {
                if (wire.hold === null) wire.hold = out;
                braking = MATH.clamp(speed * 5 + (out - wire.hold) * 10, 0, HOLD_BRAKING);
            }
            // Along the hook's shank, so at its pivot.
            pivot.copy(hook.pivot).applyQuaternion(piecePose.quaternion);
            AmmoAPI.applyForceAtPointToBody(pull.multiplyScalar(braking * piece.getMass() * stepTime), pivot, body);
        }

        function catches(hook, wire) {
            const {before, now} = hook;
            return wire.piece === null && wire.out === 0 && before.along < wire.distance && now.along >= wire.distance
                && Math.abs(now.side) < halfSpan && now.up < config.height + config.reach;
        }

        function step() {
            const shipBody = ship.getAmmoBody();
            if (!shipBody) return;
            const stepTime = AmmoAPI.getStepTime();
            bodyTransformToObj3d(shipBody, shipPose);

            for (const wire of wires) {
                if (wire.piece !== null && !activePieces.includes(wire.piece)) release(wire);
                if (wire.piece === null) wire.out = Math.max(0, wire.out - REWIND_SPEED * stepTime);
            }
            for (const piece of hooks.keys()) if (!activePieces.includes(piece)) hooks.delete(piece);

            for (const piece of activePieces) {
                if (piece === ship) continue;
                const hook = hookOf(piece);
                if (!hook) continue;
                bodyTransformToObj3d(piece.getAmmoBody(), piecePose);
                if (piecePose.position.distanceToSquared(shipPose.position) > NEAR * NEAR) {
                    hook.before = null;
                    continue;
                }
                updateHookPose(hook);
                world.copy(hook.tip).applyQuaternion(piecePose.quaternion).add(piecePose.position);
                toRunway(world, shipPose, hook.now);
                hook.now.up = Math.max(0, hook.now.up); // on the deck, also while it still springs up to it
                if (hook.wire !== null) {
                    brake(hook.wire, hook, stepTime);
                } else if (hook.before !== null && isDown(hook)) {
                    const wire = wires.find((w) => catches(hook, w));
                    if (wire) {
                        wire.piece = piece;
                        hook.wire = wire;
                    }
                }
                if (hook.before === null) hook.before = {along: 0};
                hook.before.along = hook.now.along;
            }
        }

        // ---------------------------------------------------------------------------------------- what is seen

        const from = new Vector3(), to = new Vector3(), way = new Vector3();
        const drawnAt = {along: 0, side: 0, up: 0};

        function stretch(mesh, width) {
            way.subVectors(to, from);
            const length = way.length();
            mesh.position.copy(from).addScaledVector(way, 0.5);
            mesh.scale.set(width, length, width);
            mesh.quaternion.setFromUnitVectors(UP, way.divideScalar(length));
        }

        function draw() {
            const obj3d = ship.getObj3d();
            const distance = ThreeAPI.getCamera().position.distanceTo(obj3d.localToWorld(toShip(config.wires[0], 0, 0, world)));
            group.visible = distance < 1500;
            for (const piece of hooks.keys()) {
                const hook = hooks.get(piece);
                if (hook.before === null || !piece.getAmmoBody()) continue;
                bodyTransformToObj3d(piece.getAmmoBody(), piecePose);
                liftHook(hook);
            }
            if (!group.visible) return;
            const radius = config.diameter / 2;
            const width = radius * MATH.clamp(distance * VIEW_GROW / config.diameter, 1, VIEW_GROW_MAX);
            for (const wire of wires) {
                let along = wire.distance + wire.out, side = wire.out > 0 ? wire.side : 0, up = config.height;
                if (wire.piece !== null) {
                    const hook = hooks.get(wire.piece);
                    if (hook) {
                        const pieceObj3d = wire.piece.getObj3d(); // without its scale: the tip is in metres
                        world.copy(hook.tip).applyQuaternion(pieceObj3d.quaternion).add(pieceObj3d.position);
                        toRunway(world, obj3d, drawnAt);
                        along = Math.max(wire.distance, drawnAt.along);
                        side = drawnAt.side;
                        up = Math.max(config.height, drawnAt.up);
                    }
                }
                toShip(along, side, up, to);
                wire.halves.forEach((mesh, i) => {
                    toShip(wire.sheaves[i].along, wire.sheaves[i].side, 0.08, from);
                    stretch(mesh, width);
                });
            }
        }

        this.close = function() {
            AmmoAPI.unregisterPhysicsStepCallback(step);
            ThreeAPI.unregisterPrerenderCallback(draw);
            group.removeFromParent();
            for (const item of [geometry, housing, material]) item.dispose();
        };

        AmmoAPI.registerPhysicsStepCallback(step);
        ThreeAPI.addPrerenderCallback(draw);
    }
}

export {ArrestingGear}
