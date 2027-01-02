import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {getCamera} from "../../3d/three/ThreeContext.js";
import {rayTest} from "../../application/utils/PhysicsUtils.js";
import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {WeaponCannon} from "../pieces/weapons/WeaponCannon.js";
import {HeldObject} from "./HeldObject.js";

// A gun in the hands of a character (game:HandWeapon). It fires at what is in the middle of the view: the camera looks
// over the shoulder, so the way from the muzzle is another than the way from the eye.

const FAR = 400;            // m: aimed at when nothing is hit
const PAST = 0.5;           // m past the character: what is behind it is not aimed at

const eye = new Vector3();
const ahead = new Vector3();
const end = new Vector3();
const aimed = new Vector3();

class HandGun {
    /** onReady when it can be seen and fired */
    constructor(character, weaponId, onReady) {
        this.character = character;
        this.held = null;
        this.closed = false;
        this.muzzle = new Object3D();
        this.still = new Vector3();
        this.cannon = new WeaponCannon();
        // The part of a hardpoint's DynamicPoint that the cannon uses.
        const point = {
            blocked: false,
            updateDynamicPoint: () => this.aim(),
            getObj3d: () => this.muzzle,
            getVel: () => this.still
        };
        jsonAsset(weaponId, (config) => jsonAsset(config.model, (model) => jsonAsset(config.weapon, (weapon) => {
            if (this.closed || this.held) return;
            this.config = config;
            this.held = new HeldObject(character, model);
            this.cannon.call.applyHardpointOptions(point, weapon.attachments.find(({attach}) => attach === 'WeaponCannon').options);
            onReady(this);
        })));
    }

    /** Puts the muzzle where the gun is, towards what is in the middle of the view. */
    aim() {
        if (!this.held) return;
        const camera = getCamera();
        camera.getWorldDirection(ahead);
        this.held.object.updateWorldMatrix(true, false);
        this.held.object.localToWorld(this.muzzle.position.fromArray(this.config.muzzle));
        const beside = Math.max(0, aimed.subVectors(this.muzzle.position, camera.position).dot(ahead));
        eye.copy(camera.position).addScaledVector(ahead, beside + PAST);
        end.copy(eye).addScaledVector(ahead, FAR);
        if (!rayTest(eye, end, aimed)) aimed.copy(end);
        this.muzzle.lookAt(aimed);
    }

    /** value: of the trigger, 0 to 1. */
    setTrigger(value) {
        if (this.held) this.cannon.call.onAttachmentStateChange(value);
    }

    update() {
        if (!this.held) return;
        getCamera().getWorldDirection(ahead);
        this.held.update(Math.asin(Math.max(-1, Math.min(1, ahead.y))));
    }

    setVisible(visible) {
        if (this.held) this.held.setVisible(visible);
        if (!visible) this.setTrigger(0);
    }

    close() {
        this.setTrigger(0);
        this.closed = true;
        if (this.held) this.held.close();
    }
}

export {HandGun};
