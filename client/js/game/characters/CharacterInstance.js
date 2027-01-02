import {Object3D, Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {MATH} from "../../application/MATH.js";
import {DEG2RAD} from "../../../../libs/three/math/MathUtils.js";
import {ENUMS} from "../../application/ENUMS.js";
import {SimpleStatus} from "../../application/setup/SimpleStatus.js";
import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {activatePhysicsProbe} from "../../application/physics/PhysicsLodGrid.js";
import {AnimatedCharacter} from "./AnimatedCharacter.js";
import {CharacterBody} from "./CharacterBody.js";
import {HandGun} from "./HandGun.js";
import {HeldObject} from "./HeldObject.js";
import {getCameraControls} from "../../application/utils/GameUtils.js";
import {addToScene, getCamera, removeFromScene} from "../../3d/three/ThreeContext.js";
import {addPostrenderCallback, unregisterPostrenderCallback} from "../../application/utils/FrameCallbacks.js";

// A walking character as the asset instance of a ControllablePiece (game:Piece with "character"), next to AssetInstance
// for vehicles: the animated model, its CharacterBody, and what turns the piece's inputs into movement and animation.
//
//   INPUT_MOVE_X / INPUT_MOVE_Y   the stick, right / towards the camera; its deflection sets the speed
//   INPUT_JUMP                    jumps when pressed
//   INPUT_TRIGGER                 fires the gun in its hands; INPUT_ARMED is 1 while it has one (shows the button)
//
// hold() gives it a thing to carry, equip() a gun: it then faces where the camera looks, over its shoulder.
//
// sit() puts it in a vehicle's seat, as a part of the vehicle's model without physics or controls; stand() ends that.
//
// Numbers: the character's "movement" document (characters:CharacterMovement).

const VIEW_POINT = 'CREW_VIEW_PILOT'; // the point the game's cameras follow
const VIEW_HEIGHT = 0.85;             // of the body height
const AIR_SECONDS = 0.15;             // shorter hops keep the ground animation
const SEAT_BONE = 'Bip01_Pelvis';     // the bone that is at the seat point
const HEAD_CLEARANCE = 1;             // m; a camera closer to its head sits in it: not drawn then
const BODY_CLEARANCE = 0.6;           // m; the same while it walks: the camera is pushed up to it by a wall
const GAIT_MARGIN = 0.2;              // m/s; walk and run change over this much past run_from
const MOVING_SPEED = 0.25;            // m/s; slower counts as standing

const SHOULDER = {right: 0.55, up: 0.12}; // m from the head: what the camera turns around with a gun
const AIM_DISTANCE = 2.8;             // m from there to the camera when the gun comes out

const move = new Vector3();
const forward = new Vector3();

class CharacterInstance {
    constructor(piece) {
        this.piece = piece;
        this.character = new AnimatedCharacter();
        this.obj3d = this.character.getObj3d();
        this.obj3d.userData.attachedToPoint = null;
        this.status = new SimpleStatus();
        this.controlDynamics = {};
        this.dynamicPoints = [];
        this.closeCallbacks = [];
        this.movement = null;
        this.body = null;
        this.active = false;
        this.heading = 0;        // rad about Y, 0 faces +Z
        this.wantedHeading = 0;
        this.jumpHeld = false;
        this.jumps = 0;          // of the body that have been animated
        this.held = null;        // HeldObject it carries
        this.carrySpeed = 1;     // part of its speed while it does
        this.gun = null;         // HandGun
        this.viewPoint = this.createViewPoint();

        this.stepPhysics = this.stepPhysics.bind(this);
        this.updateFrame = this.updateFrame.bind(this);
        this.updateSeated = this.updateSeated.bind(this);
        this.seated = false;

        this.call = {
            getObj3d:() => this.obj3d,
            addToScene:() => addToScene(this.obj3d),
            removeFromScene:() => removeFromScene(this.obj3d),
            setPos:(pos) => this.placeAt(pos, this.heading),
            getPointById:(id) => id === VIEW_POINT ? this.viewPoint : null,
            closeInstance:() => this.close()
        };
    }

    load(characterId, pos, rot, onReady) {
        this.character.initCharacter(characterId, () => {
            jsonAsset(this.character.json['movement'], (movement) => {
                if (this.movement !== null) return; // a later update of the document
                this.movement = movement;
                this.body = new CharacterBody(movement);
                this.obj3d.userData.body = this.body.body;
                this.obj3d.userData.mass = movement.body.mass;
                MATH.vec3FromArray(move, pos || [0, 0, 0]);
                this.placeAt(move, rot ? rot[1] : 0);
                this.setActive(true);
                onReady(this);
            });
        });
    }

    // The part of DynamicPoint the cameras use.
    createViewPoint() {
        const point = new Object3D();
        const still = new Vector3();
        return {
            id:VIEW_POINT,
            updateDynamicPoint:() => {
                point.position.copy(this.obj3d.position);
                point.position.y += this.movement.body.height * VIEW_HEIGHT;
                point.quaternion.copy(this.obj3d.quaternion);
                if (this.gun && this.active) {
                    move.setFromMatrixColumn(getCamera().matrixWorld, 0).setY(0).normalize();
                    point.position.addScaledVector(move, SHOULDER.right);
                    point.position.y += SHOULDER.up;
                }
            },
            getObj3d:() => point,
            getPos:() => point.position,
            getQuat:() => point.quaternion,
            getVel:() => this.body ? this.body.velocity : still,
            // On foot a wall between the camera and the character hides it, and indoors all there is to see.
            clearDistance:(towards) => this.active ? this.body.clearDistance(point.position, towards) : Infinity
        };
    }

    /** Puts the feet at a world position, standing still. */
    placeAt(pos, heading) {
        this.body.setFeet(pos);
        this.heading = this.wantedHeading = heading;
        this.obj3d.position.copy(pos);
        this.obj3d.rotation.set(0, heading, 0);
    }

    /** Switches its physics, controls and movement animation on or off (off: a tool poses and animates it). */
    setActive(on) {
        if (on === this.active) return;
        this.active = on;
        this.body.setActive(on);
        if (on) {
            AmmoAPI.registerPhysicsStepCallback(this.stepPhysics);
            addPostrenderCallback(this.updateFrame);
        } else {
            AmmoAPI.unregisterPhysicsStepCallback(this.stepPhysics);
            unregisterPostrenderCallback(this.updateFrame);
            this.character.setRate(1);
        }
    }

    /** Carries a thing (the data of a models:BoxModel) at a part of its speed; null: puts it away. */
    hold(model, speed = 1) {
        if (this.held) this.held.close();
        this.held = model ? new HeldObject(this.character, model) : null;
        this.carrySpeed = model ? speed : 1;
    }

    /** Takes a gun (id of a game:HandWeapon) in its hands; null: puts it away. heading: rad to turn to with it. */
    equip(weaponId, heading) {
        if (this.gun) this.gun.close();
        this.gun = weaponId ? new HandGun(this.character, weaponId, (gun) => gun.setVisible(!this.seated)) : null;
        if (this.piece.inputs['INPUT_ARMED']) this.piece.setInputTargetState('INPUT_ARMED', weaponId ? 1 : 0);
        if (!weaponId || heading === undefined || this.seated) return;
        this.heading = this.wantedHeading = heading;
        const controls = getCameraControls();
        controls.target.copy(this.obj3d.position).setY(this.obj3d.position.y + this.movement.body.height * VIEW_HEIGHT);
        getCamera().position.set(-Math.sin(heading), 0.08, -Math.cos(heading)).multiplyScalar(AIM_DISTANCE).add(controls.target);
    }

    /** Sits down at a point (DynamicPoint) of a vehicle (AssetInstance), facing the point's +Z. */
    sit(vehicleInstance, point) {
        const {character, obj3d} = this;
        this.setActive(false);
        if (this.gun) this.gun.setVisible(false);
        character.play(this.movement.animation.seat || this.movement.animation.idle, 0);
        character.update(0);
        obj3d.removeFromParent();
        obj3d.position.set(0, 0, 0);
        obj3d.quaternion.identity();
        obj3d.updateMatrixWorld(true);
        character.bones[SEAT_BONE].getWorldPosition(move);
        point.updateDynamicPoint();
        point.call.getLocalTransform(obj3d);
        obj3d.position.sub(move.applyQuaternion(obj3d.quaternion));
        // Some vehicle models are scaled (the F-14 by 0.1): the character keeps its size.
        const vehicleScale = vehicleInstance.getObj3d().scale.x;
        obj3d.position.divideScalar(vehicleScale);
        obj3d.scale.setScalar(1 / vehicleScale);
        vehicleInstance.getObj3d().add(obj3d);
        if (!this.seated) addPostrenderCallback(this.updateSeated);
        this.seated = true;
    }

    /** Gets up with the feet at a world position, moving with the ground there. */
    stand(pos, heading, velocity) {
        this.leaveSeat();
        if (this.gun) this.gun.setVisible(true);
        this.call.addToScene();
        this.placeAt(pos, heading);
        this.body.setVelocity(velocity);
        this.character.play(this.movement.animation.idle, 0);
        this.setActive(true);
    }

    leaveSeat() {
        if (!this.seated) return;
        this.seated = false;
        unregisterPostrenderCallback(this.updateSeated);
        this.obj3d.removeFromParent();
        this.obj3d.scale.setScalar(1);
        this.obj3d.visible = true;
    }

    updateSeated() {
        this.character.update(getFrame().tpf);
        this.character.bones['Bip01_Head'].getWorldPosition(move);
        this.obj3d.visible = move.distanceTo(getCamera().position) > HEAD_CLEARANCE;
    }

    close() {
        this.hold(null);
        this.equip(null);
        this.leaveSeat();
        while (this.closeCallbacks.length) this.closeCallbacks.pop()();
        this.setActive(false);
        this.body.close();
        this.obj3d.userData.body = null;
        this.call.removeFromScene();
    }

    getObj3d() {
        return this.obj3d;
    }

    getControlDynamic() {
        return undefined;
    }

    getControlDynamicByName() {
        return undefined;
    }

    getAssetBodyVelocity() {
        return this.body.velocity;
    }

    inputValue(id) {
        return this.piece.inputs[id] ? this.piece.getInputState(id) : 0;
    }

    stepPhysics(dt) {
        activatePhysicsProbe(this.obj3d.position); // wakes the bodies of the world around it

        // The stick is relative to the view: up on the stick is away from the camera.
        getCamera().getWorldDirection(forward);
        forward.y = 0;
        if (forward.lengthSq() < 0.0001) forward.set(0, 1, 0).applyQuaternion(getCamera().quaternion).setY(0);
        forward.normalize();
        const x = this.inputValue('INPUT_MOVE_X'), y = this.inputValue('INPUT_MOVE_Y');
        move.set(-forward.z * x - forward.x * y, 0, forward.x * x - forward.z * y);
        move.clampLength(0, 1);
        if (move.lengthSq() > 0.0025) this.wantedHeading = Math.atan2(move.x, move.z);
        else move.set(0, 0, 0);
        if (this.gun) {
            this.wantedHeading = Math.atan2(forward.x, forward.z);
            this.gun.setTrigger(this.inputValue('INPUT_TRIGGER'));
        }
        move.multiplyScalar(this.movement.ground.speed * this.carrySpeed);

        const jumpHeld = this.inputValue('INPUT_JUMP') > 0.5;
        this.body.step(dt, move, jumpHeld && !this.jumpHeld);
        this.jumpHeld = jumpHeld;
    }

    updateFrame() {
        const {body, movement, obj3d} = this;
        const tpf = getFrame().tpf;
        body.getRenderFeet(obj3d.position, AmmoAPI.getStepFraction(), AmmoAPI.getStepTime());

        if (body.ground.contact) {
            this.heading += body.ground.spin * tpf;
            this.wantedHeading += body.ground.spin * tpf;
        }
        const turn = Math.atan2(Math.sin(this.wantedHeading - this.heading), Math.cos(this.wantedHeading - this.heading));
        const most = movement.turn_speed * DEG2RAD * tpf;
        this.heading += MATH.clamp(turn, -most, most);
        obj3d.rotation.set(0, this.heading, 0);

        move.copy(obj3d.position).setY(obj3d.position.y + movement.body.height * VIEW_HEIGHT);
        obj3d.visible = move.distanceTo(getCamera().position) > BODY_CLEARANCE;

        this.animate(tpf);
        this.status.setStatusKey(ENUMS.InstanceStatus.SPEED_AIR, body.velocity.length());
    }

    animate(tpf) {
        const {idle, walk, walk_speed, run_from, move:moveClip, move_speed, air} = this.movement.animation;
        const {character, body} = this;
        const speed = body.getGroundSpeed();
        const jumped = body.jumps !== this.jumps;
        this.jumps = body.jumps;
        if (jumped || body.jumping || body.airTime > AIR_SECONDS) {
            // Without a clip for it, the legs almost stop where they are.
            if (air && (jumped || character.current !== air)) character.play(air);
            character.setRate(air ? 1 : 0.1);
        } else if (speed > MOVING_SPEED) {
            const running = character.current === moveClip;
            const walks = walk && speed < run_from + (running ? -GAIT_MARGIN : GAIT_MARGIN);
            character.play(walks ? walk : moveClip, undefined, character.current === (walks ? moveClip : walk));
            character.setRate(speed / (walks ? walk_speed : move_speed));
        } else {
            character.play(idle);
            character.setRate(1);
        }
        character.update(tpf);
        if (this.held) this.held.update();
        if (this.gun) this.gun.update();
    }
}

export {CharacterInstance}
