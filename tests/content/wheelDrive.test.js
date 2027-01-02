// The car drives on its wheels (WheelDrive.js), in Bullet itself: it gets up to speed, turns, brakes and reverses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AmmoVehicle } from '../../client/js/application/physics/AmmoVehicle.js';
import { WheelDrive } from '../../client/js/application/physics/WheelDrive.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const load = new Function('require', '__dirname', '__filename', fs.readFileSync(path.join(ROOT, 'libs/ammo/ammo.js'), 'utf8') + '\nreturn Ammo;');
const Ammo = await load(createRequire(import.meta.url), ROOT, 'ammo.js')();
globalThis.AmmoAPI = { getAmmo: () => Ammo };
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/json/assets/physical/physical_pv_9031.json'), 'utf8')).data;
const STEP = 0.01;

function makeBody(world, box, mass, y) {
	const at = new Ammo.btTransform();
	at.setIdentity();
	at.setOrigin(new Ammo.btVector3(0, y, 0));
	const inertia = new Ammo.btVector3(0, 0, 0);
	if (mass) box.calculateLocalInertia(mass, inertia);
	const body = new Ammo.btRigidBody(new Ammo.btRigidBodyConstructionInfo(mass, new Ammo.btDefaultMotionState(at), box, inertia));
	world.addRigidBody(body);
	return body;
}

/** The car of the game on a flat field. drive(seconds, controls) returns where it is then and how it moves. */
function parkCar() {
	const collisions = new Ammo.btDefaultCollisionConfiguration();
	const world = new Ammo.btDiscreteDynamicsWorld(new Ammo.btCollisionDispatcher(collisions), new Ammo.btDbvtBroadphase(), new Ammo.btSequentialImpulseConstraintSolver(), collisions);
	world.setGravity(new Ammo.btVector3(0, -9.81, 0));
	makeBody(world, new Ammo.btStaticPlaneShape(new Ammo.btVector3(0, 1, 0), 0), 0, 0); // rays against a large box are not exact
	const { mass, children: [hull] } = config.shapes[0];
	const body = makeBody(world, new Ammo.btBoxShape(new Ammo.btVector3(...hull.scale.map((size) => size / 2))), mass, 1);
	const { log } = console;
	console.log = () => {};
	const { vehicle } = new AmmoVehicle(world, body, config.wheels, config.tuning);
	console.log = log;
	const engine = new WheelDrive(vehicle, body, config);
	return (seconds, controls) => {
		for (let t = 0; t < seconds; t += STEP) {
			engine.update(STEP, mass, { throttle: 0, brake: 0, steering: 0, ...controls });
			world.stepSimulation(STEP, 1, STEP);
		}
		const p = body.getWorldTransform().getOrigin(), v = body.getLinearVelocity(), q = body.getWorldTransform().getRotation();
		const nose = [2 * (q.x() * q.z() + q.w() * q.y()), 1 - 2 * (q.x() ** 2 + q.y() ** 2)];
		return {
			x: p.x(), y: p.y(), z: p.z(), ahead: v.x() * nose[0] + v.z() * nose[1], sideways: v.x() * nose[1] - v.z() * nose[0],
			heading: Math.atan2(nose[0], nose[1]) * 180 / Math.PI, upright: 1 - 2 * (q.x() ** 2 + q.z() ** 2)
		};
	};
}

test('a car gets up to speed and stays under its top speed, and half throttle drives too', () => {
	const drive = parkCar();
	assert.ok(Math.abs(drive(2, { brake: 1 }).ahead) < 0.05, 'stands still');
	const soon = drive(3, { throttle: 1 });
	assert.ok(soon.ahead > 12 && soon.ahead < 25, `${soon.ahead} m/s after 3 s`);
	const late = drive(20, { throttle: 1 });
	assert.ok(late.ahead > config.drive.top_speed * 0.9 && late.ahead <= config.drive.top_speed, `${late.ahead} m/s`);
	const calm = parkCar();
	assert.ok(calm(5, { throttle: 0.3 }).ahead > 5);
});

test('at full lock it drives round, upright and without sliding away', () => {
	for (const steering of [1, -1]) {
		const drive = parkCar();
		drive(1, { brake: 1 });
		const turned = drive(3, { throttle: 0.4, steering });
		assert.ok(turned.ahead > 4, `${turned.ahead} m/s`);
		assert.ok(turned.heading * steering > 30 || Math.abs(turned.heading) > 120, `${turned.heading} degrees`);
		assert.ok(turned.upright > 0.95);
		const fast = parkCar();
		fast(12, { throttle: 1 });
		const swerved = fast(1.5, { throttle: 1, steering });
		assert.ok(swerved.upright > 0.9, 'at speed it does not roll over');
		assert.ok(Math.abs(swerved.sideways) < 8, `${swerved.sideways} m/s sideways`);
	}
});

test('the throttle the other way brakes, then reverses', () => {
	const drive = parkCar();
	const before = drive(4, { throttle: 1 });
	const braked = drive(1, { throttle: -1 });
	assert.ok(before.ahead - braked.ahead > 5 && braked.ahead > 0, `from ${before.ahead} to ${braked.ahead} m/s`);
	const back = drive(8, { throttle: -1 });
	assert.ok(back.ahead < -4 && back.ahead >= -config.drive.reverse_speed, `${back.ahead} m/s`);
	const still = drive(4, { brake: 1 });
	assert.ok(Math.abs(still.ahead) < 0.1, `rolls on at ${still.ahead} m/s`);
});
