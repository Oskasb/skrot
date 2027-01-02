// Walks the pilot around aboard the loaded vehicle: its game piece (piece_pilot) put at one of the vehicle's places, with
// the piece's own stick, jump button and keys, and the game's camera for a character on foot.
//
// Places are the vehicle's dynamic points named ROOM_... and DECK_...: at the feet, facing the point's +Z.

import { Vector3 } from 'three';
import { poolFetch } from '../../client/js/application/utils/PoolUtils.js';
import { cameraFunctions } from '../../client/js/3d/camera/CameraFunctions.js';
import { getBodyVelocity } from '../../client/js/application/utils/PhysicsUtils.js';
import { VehicleControls } from './vehicleControls.js';

const PILOT = 'piece_pilot';
const PLACE = /^(ROOM|DECK)_/;
const CAMERA_BACK = 3; // m behind the head, where the pilot is put
const CAMERA_UP = 0.8;
const LOAD_SECONDS = 20;
const CAMERA_RESET = 4; // frames without it after which the game's camera forgets the wall it was pushed up to

/** The places a vehicle has: [{ id, label }]. */
function placesOf(piece) {
	return piece.assetInstance.dynamicPoints.filter((p) => PLACE.test(p.id)).map(({ id }) => {
		const words = id.replace(/^ROOM_/, '').replace(/_/g, ' ').toLowerCase();
		return { id, label: words[0].toUpperCase() + words.slice(1) };
	});
}

class WalkAboard {
	/**
	 * @param {ControllablePiece} host the vehicle
	 * @param {object} tool
	 * @param {OrbitControls} tool.controls
	 * @param {HTMLElement} tool.status where problems of the pilot's controls are shown
	 * @param {() => boolean} tool.isSettled the vehicle is where it was put, and drawn there
	 * @param {() => number} tool.lowest world height below which the pilot has gone overboard
	 * @param {() => void} tool.onChange after the pilot came, moved to another place or left
	 */
	constructor(host, tool) {
		this.host = host;
		this.tool = tool;
		this.on = false;
		this.place = '';   // id of the point the pilot was put at last
		this.pilot = null; // its piece, once it has loaded
		this.wanted = null; // { pos, heading } in the vehicle's axes, to be put at when the vehicle is settled; or { point }
		this.note = '';
		this.loading = 0;
		this.hasCamera = false;
		this.cameraWait = 0; // frames until the camera follows again
		this.ui = new VehicleControls(tool.status, () => {
			if (this.pilot) for (const id in this.pilot.inputs) this.pilot.restInput(id, 0);
		}, '');
	}

	/** Brings the pilot to a place, or takes the one that is aboard there. */
	goTo(id) {
		this.on = true;
		this.place = id;
		this.note = '';
		this.wanted = { point: id };
		if (!this.pilot && !this.loading) this.load();
		this.tool.onChange();
	}

	load() {
		const loading = setTimeout(() => {
			this.loading = 0;
			this.leave();
			this.note = 'The pilot did not load: see the browser console.';
			this.tool.onChange();
		}, LOAD_SECONDS * 1000);
		this.loading = loading;
		const piece = poolFetch('ControllablePiece');
		piece.initControllable(PILOT, (loaded) => {
			clearTimeout(loading);
			if (this.loading !== loading || !this.on) { // left meanwhile
				if (this.loading === loading) this.loading = 0;
				loaded.closeControllablePiece();
				return;
			}
			this.loading = 0;
			this.pilot = loaded;
			loaded.assetInstance.setActive(false); // until it is put at its place
			this.ui.attach(loaded);
		}, this.host.getPos().toArray(), [0, 0, 0]);
	}

	leave() {
		if (!this.on) return;
		this.on = false;
		this.place = '';
		this.wanted = null;
		this.hasCamera = false;
		this.ui.setShown(false);
		if (this.pilot) this.pilot.closeControllablePiece();
		this.pilot = null;
		this.tool.onChange();
	}

	/** Before the vehicle is moved to somewhere else: the pilot comes along, where they are aboard. */
	keepPlace() {
		if (!this.pilot || this.wanted) return;
		const ship = this.host.getObj3d();
		const turn = ship.quaternion.clone().invert();
		const { obj3d, heading } = this.pilot.assetInstance;
		this.wanted = {
			pos: obj3d.position.clone().sub(ship.position).applyQuaternion(turn),
			facing: new Vector3(Math.sin(heading), 0, Math.cos(heading)).applyQuaternion(turn),
		};
	}

	put() {
		const { wanted, host, pilot } = this;
		const { controls } = this.tool;
		const instance = pilot.assetInstance;
		const pos = new Vector3(), facing = new Vector3(0, 0, 1);
		if (wanted.point) {
			const point = host.getDynamicPoint(wanted.point);
			point.updateDynamicPoint();
			pos.copy(point.getPos());
			facing.applyQuaternion(point.getQuat());
		} else {
			const ship = host.getObj3d();
			pos.copy(wanted.pos).applyQuaternion(ship.quaternion).add(ship.position);
			facing.copy(wanted.facing).applyQuaternion(ship.quaternion);
		}
		this.wanted = null;
		pilot.addToScene();
		instance.placeAt(pos, Math.atan2(facing.x, facing.z));
		instance.setActive(true);
		instance.body.setVelocity(getBodyVelocity(host.getAmmoBody()));
		this.ui.setShown(true);
		this.hasCamera = true;
		this.cameraWait = CAMERA_RESET;
		if (!wanted.point) return; // the camera follows
		const view = instance.viewPoint;
		view.updateDynamicPoint();
		controls.target.copy(view.getPos());
		facing.setY(0).normalize();
		controls.camera.position.copy(view.getPos()).addScaledVector(facing, -CAMERA_BACK);
		controls.camera.position.y += CAMERA_UP;
	}

	/** Every frame, after the physics. */
	update(now) {
		if (!this.pilot) return;
		if (this.wanted && this.tool.isSettled()) this.put();
		if (this.wanted) return;
		this.ui.update(now);
		if (this.pilot.getPos().y < this.tool.lowest()) {
			this.note = 'The pilot went overboard, and is back where they started.';
			this.wanted = { point: this.place };
			this.tool.onChange();
		}
	}

	/** True when the camera is the pilot's. */
	updateCamera() {
		if (!this.hasCamera) return false;
		if (this.wanted || this.cameraWait-- > 0) return true;
		cameraFunctions.CAM_ORBIT(this.pilot, this.tool.controls);
		return true;
	}
}

export { WalkAboard, placesOf };
