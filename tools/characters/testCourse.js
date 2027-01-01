// Obstacles on the pad for driving a character: kerbs, stairs, ramps, a low wall, crates to push and climb, and a
// moving, turning platform. Real Ammo bodies in the game's physics world; only there while they are switched on.

import { BoxGeometry, Euler, Mesh, MeshStandardNodeMaterial, Quaternion, Vector3 } from 'three';
import { getPhysicalWorld } from '../../client/js/application/utils/PhysicsUtils.js';
import { ACTIVATION_STATE, COLLISION_FLAGS } from '../../client/js/application/physics/AmmoConstants.js';
import { addToScene } from '../../client/js/3d/three/ThreeContext.js';

const RAD = Math.PI / 180;
const COLORS = { fixed: 0x8b9096, steep: 0xa8716a, crate: 0xb08a4f, platform: 0x4f8fa8 };

// Boxes: size and centre in metres, the centre above the pad; pitch in degrees (the ramp rises towards -Z).
function layout() {
	const list = [];
	const box = (kind, size, pos, extra) => list.push({ kind, size, pos, ...extra });
	// Kerbs of 0.1, 0.2, 0.3 (walked over) and 0.5 m (too high: jump)
	[0.1, 0.2, 0.3, 0.5].forEach((h, i) => box(h > 0.35 ? 'steep' : 'fixed', [1.5, h, 1], [-7 + i * 1.8, h / 2, -5]));
	// Stairs up to a landing
	for (let i = 0; i < 8; i++) box('fixed', [2.5, 0.18 * (i + 1), 0.3], [3, 0.09 * (i + 1), -4 - i * 0.3]);
	box('fixed', [2.5, 1.44, 2.5], [3, 0.72, -7.55]);
	// Ramps of 15, 30, 40 and 55 degrees, 4 m long
	[15, 30, 40, 55].forEach((deg, i) => {
		const a = deg * RAD;
		const down = Math.cos(a) * 0.1; // half the thickness: the top edge meets the pad
		box(deg > 45 ? 'steep' : 'fixed', [2, 0.2, 4], [8 + i * 2.4, Math.sin(a) * 2 - down, -5 - Math.cos(a) * 2], { pitch: deg });
	});
	box('fixed', [4, 1, 0.3], [-5, 0.5, 4]);
	// Crates: 15, 40, 120 kg, and a stack
	box('crate', [0.5, 0.5, 0.5], [2, 0.25, 5], { mass: 15 });
	box('crate', [0.7, 0.7, 0.7], [3.5, 0.35, 5], { mass: 40 });
	box('crate', [1, 1, 1], [5.5, 0.5, 5], { mass: 120 });
	for (let i = 0; i < 3; i++) box('crate', [0.6, 0.3, 0.6], [7.5, 0.15 + i * 0.3, 5], { mass: 15 });
	box('platform', [3, 0.3, 3], [-9, 0.15, 0], { travel: 6, seconds: 8, turn: 20 * RAD });
	return list;
}

class TestCourse {
	/**
	 * @param {number} top   height of the pad's surface, m
	 * @param {number} size  side of the pad, m
	 */
	constructor(top, size) {
		this.top = top;
		this.time = 0;
		this.on = false;
		this.step = this.step.bind(this);
		const pad = { kind: 'pad', size: [size, 1, size], pos: [0, -0.5, 0] };
		this.items = [pad, ...layout()].map((item) => this.build(item));
	}

	build(item) {
		const Ammo = window.AmmoAPI.getAmmo();
		const mass = item.mass || 0;
		const half = new Ammo.btVector3(item.size[0] / 2, item.size[1] / 2, item.size[2] / 2);
		const shape = new Ammo.btBoxShape(half);
		const inertia = new Ammo.btVector3(0, 0, 0);
		if (mass) shape.calculateLocalInertia(mass, inertia);
		const transform = new Ammo.btTransform();
		transform.setIdentity();
		const info = new Ammo.btRigidBodyConstructionInfo(mass, new Ammo.btDefaultMotionState(transform), shape, inertia);
		const body = new Ammo.btRigidBody(info);
		body.setFriction(0.7);
		body.mass = mass; // as on the game's own bodies
		if (item.kind === 'platform') {
			body.setCollisionFlags(COLLISION_FLAGS.CF_KINEMATIC_OBJECT);
			body.forceActivationState(ACTIVATION_STATE.DISABLE_DEACTIVATION);
		}
		for (const object of [half, inertia, transform, info]) Ammo.destroy(object);

		const built = {
			...item, body, mesh: null,
			start: new Vector3(item.pos[0], item.pos[1] + this.top, item.pos[2]),
			turned: new Quaternion().setFromEuler(new Euler((item.pitch || 0) * RAD, 0, 0)),
		};
		if (item.kind !== 'pad') { // the tool draws the pad
			const material = new MeshStandardNodeMaterial({ color: COLORS[item.kind], roughness: 0.9, metalness: 0 });
			built.mesh = new Mesh(new BoxGeometry(...item.size), material);
			built.mesh.castShadow = built.mesh.receiveShadow = true;
			built.mesh.visible = false;
			addToScene(built.mesh);
		}
		return built;
	}

	pose(item, position, quaternion, moving) {
		const transform = window.AmmoAPI.getAuxTransform();
		transform.setIdentity();
		transform.getOrigin().setValue(position.x, position.y, position.z);
		const q = transform.getRotation();
		q.setValue(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
		transform.setRotation(q);
		item.body.getMotionState().setWorldTransform(transform);
		// Bullet works out a kinematic body's velocity from its next motion state, so only that is set while it moves.
		if (!moving) item.body.setWorldTransform(transform);
	}

	/** Everything back to where it started. */
	reset() {
		const zero = window.AmmoAPI.getAuxVector3();
		zero.setValue(0, 0, 0);
		this.time = 0;
		for (const item of this.items) {
			this.pose(item, item.start, item.turned, false);
			if (!item.mass) continue;
			item.body.setLinearVelocity(zero);
			item.body.setAngularVelocity(zero);
			item.body.activate(true);
		}
		this.updateMeshes();
	}

	setOn(on) {
		if (on === this.on) return;
		this.on = on;
		this.reset();
		const world = getPhysicalWorld();
		for (const item of this.items) {
			if (on) world.addRigidBody(item.body);
			else world.removeRigidBody(item.body);
			if (item.mesh) item.mesh.visible = on;
		}
		if (on) window.AmmoAPI.registerPhysicsStepCallback(this.step);
		else window.AmmoAPI.unregisterPhysicsStepCallback(this.step);
	}

	step(dt) {
		this.time += dt;
		for (const item of this.items) {
			if (item.kind !== 'platform') continue;
			const position = item.start.clone();
			position.z += Math.sin(this.time / item.seconds * 2 * Math.PI) * item.travel;
			this.pose(item, position, new Quaternion().setFromEuler(new Euler(0, this.time * item.turn, 0)), true);
		}
	}

	updateMeshes() {
		for (const { body, mesh } of this.items) {
			if (!mesh) continue;
			const transform = body.getWorldTransform();
			const p = transform.getOrigin(), q = transform.getRotation();
			mesh.position.set(p.x(), p.y(), p.z());
			mesh.quaternion.set(q.x(), q.y(), q.z(), q.w());
		}
	}
}

export { TestCourse };
