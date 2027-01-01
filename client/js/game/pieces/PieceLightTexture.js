// Drives a piece's lights texture (urn:skrot:visuals:LightTexture, named by the piece's "lightTexture"):
//   - finds the piece's meshes with the texture's material and gives them their own copy of it, showing the texture
//   - lamps of the light systems (lightMasterSystem modules) follow the system's curve over its cycle time, shifted
//     by the lamp's offset, times the lamp's gain and the system's master level; a system's feedback lamp shows its
//     master level. Masters are on, or follow a control dynamic (the document's "masters"), until setSystemMaster
//     takes one over
//   - lamp groups of the document do the same without a module: a curve over a cycle time at a level, and a chase
//     that runs the curve along the vehicle, lamp by lamp, by where each lamp is (runway lights)
//   - the optical landing aid (LandingAid.js) lights the cell of its ball that the landing pilot should see, or
//     the camera while nobody lands (getLandingEye)
//   - drivers: lamps following the vehicle's state, the current value of a control dynamic (gear, doors, brakes)
//     an engine's lamp level from its envelope (dry power, afterburner stages) or the ball of the carrier landed on
//     (LandingView.js), times gain plus bias, with optional flicker; a lamp lit by several sources shows the brightest
//   - lamp overrides (a lamp test, a tool toggling a lamp) win over the systems and drivers
//   - the screens are drawn while the camera is near enough to see them (SCREEN_DISTANCE)
//   - flight values for the screens come from the piece's body: pitch, roll, heading, altitude, speed, climb, aoa
//
// Vehicles face +Z with the left wing at +X and up at +Y.

import { BufferAttribute, Quaternion, Vector3 } from 'three';
import { attribute, cameraPosition, distance, max, min, modelWorldMatrix, positionGeometry, select, vec4 } from 'three/tsl';
import { jsonAsset, loadAssetMaterial, loadAssetTexture } from '../../application/utils/AssetUtils.js';
import { getBodyVelocity } from '../../application/utils/PhysicsUtils.js';
import { MATH } from '../../application/MATH.js';
import { LightTexture } from '../../3d/three/textures/LightTexture.js';
import { LandingAid } from './LandingAid.js';
import { landingLamp, landingView } from './LandingView.js';
import {once} from "../../application/utils/ObjectUtils.js";
import {getCamera} from "../../3d/three/ThreeContext.js";

const SCREEN_DISTANCE = 150; // metres
const fwd = new Vector3(), up = new Vector3(), right = new Vector3(), vel = new Vector3(), local = new Vector3();
const invQuat = new Quaternion();

/**
 * Lamps are small: far away they would shrink below a pixel. From their group's hold distance on they keep the size
 * they have there on the screen (at most "max" times their real size), each around its own middle.
 *
 * Returns a copy of the geometry with the lamp's middle and its hold per vertex. The lamp of a vertex is the one whose
 * rectangle its UV is in.
 */
function holdGeometry(source, config, groups) {
	const geometry = source.clone();
	const uv = geometry.attributes.uv, position = geometry.attributes.position;
	const holdOf = new Map();
	for (const group of groups) if (group.hold) for (const lamp of group.lamps) holdOf.set(lamp.id, group.hold);
	const boxes = new Map(); // lamp id -> [min, max] in the mesh's own axes
	const keys = new Array(uv.count).fill(null);
	const p = new Vector3();
	for (let i = 0; i < uv.count; i++) {
		const x = uv.getX(i) * config.size, y = uv.getY(i) * config.size;
		const lamp = config.lamps.find(({ rect }) => x >= rect[0] && y >= rect[1] && x < rect[0] + rect[2] && y < rect[1] + rect[3]);
		const hold = lamp && holdOf.get(lamp.id);
		if (!hold) continue;
		const key = lamp.id;
		keys[i] = { key, hold };
		p.fromBufferAttribute(position, i);
		if (!boxes.has(key)) boxes.set(key, [p.clone(), p.clone()]);
		const box = boxes.get(key);
		box[0].min(p);
		box[1].max(p);
	}
	const middles = new Float32Array(uv.count * 3), holds = new Float32Array(uv.count * 2);
	keys.forEach((entry, i) => {
		if (!entry) return;
		const [lo, hi] = boxes.get(entry.key);
		p.addVectors(lo, hi).multiplyScalar(0.5).toArray(middles, i * 3);
		holds[i * 2] = entry.hold.distance;
		holds[i * 2 + 1] = entry.hold.max;
	});
	geometry.setAttribute('lampMiddle', new BufferAttribute(middles, 3));
	geometry.setAttribute('lampHold', new BufferAttribute(holds, 2));
	return geometry;
}

function holdPosition() {
	const middle = attribute('lampMiddle', 'vec3'), hold = attribute('lampHold', 'vec2');
	const away = distance(modelWorldMatrix.mul(vec4(middle, 1)).xyz, cameraPosition);
	const grow = select(hold.x.greaterThan(0), max(1, min(away.div(max(hold.x, 1)), hold.y)), 1);
	return middle.add(positionGeometry.sub(middle).mul(grow));
}

class PieceLightTexture {

	/**
	 * @param {ControllablePiece} piece
	 * @param {string} id  LightTexture document id
	 * @param {function(PieceLightTexture)} [onReady]
	 */
	constructor(piece, id, onReady) {
		this.piece = piece;
		this.id = id;
		this.ready = false;
		this.systems = [];           // {id, entryId, label, curve, cycleTime, master, lamps: [{id, gain, offset}], feedback}
		this.overrides = new Map();  // lamp id -> intensity
		this.lightTexture = null;
		this.meshes = [];
		this.values = { pitch: 0, roll: 0, heading: 0, altitude: 0, speed: 0, climb: 0, aoa: 0 };
		this.readyCallbacks = onReady ? [onReady] : [];
		this.closed = false;

		jsonAsset(id, once((config) => this.load(config)));
	}

	/** Calls back with these lights once they are on the model (at once when they already are). */
	whenReady(callback) {
		if (this.ready) callback(this);
		else this.readyCallbacks.push(callback);
	}

	load(config) {
		if (this.closed) return;
		this.config = { ...config, id: config.id || this.id };
		this.setupGroups();
		this.landingDrivers = (config.drivers || []).some((driver) => driver.landing);
		let pending = 1 + (config.systems || []).length;
		const done = () => { if (--pending === 0) this.start(); };

		loadAssetTexture(config.atlas, once((assetTx) => {
			this.atlas = assetTx.texture;
			done();
		}));

		(config.systems || []).forEach((systemId, index) => {
			jsonAsset(systemId, once((module) => {
				const d = module.data || {};
				const target = d.target || {};
				const system = {
					id: systemId,
					entryId: module.entry_id,
					label: (module.entry_id || systemId).replace(/_/g, ' '),
					curve: target.curve || 'constantOne',
					cycleTime: target.cycle_time || 1,
					master: 0,
					rule: (config.masters || []).find((rule) => rule.system === systemId) || null,
					manual: false,
					lamps: [],
					feedback: d.feedback && d.feedback.light ? d.feedback.light : null,
				};
				this.systems[index] = system;
				// The loader inlines the lamp modules ({id: entry id, gain, offset}); a plain module id is loaded.
				const entries = target.lights || [];
				let left = entries.length;
				const lampOf = (lamp) => ({ id: lamp.entry_id || lamp.id, gain: lamp.gain ?? 1, offset: lamp.offset ?? 0 });
				if (!left) { done(); return; }
				entries.forEach((entry, i) => {
					if (typeof entry !== 'string') {
						system.lamps[i] = lampOf(entry);
						if (--left === 0) done();
						return;
					}
					jsonAsset(entry, once((lamp) => {
						system.lamps[i] = lampOf(lamp);
						if (--left === 0) done();
					}));
				});
			}));
		});
	}

	setupGroups() {
		const lamps = new Map(this.config.lamps.map((lamp) => [lamp.id, lamp]));
		this.groups = (this.config.groups || []).map((group) => ({
			...group,
			chase: group.chase ? { ...group.chase } : null,
			lamps: group.lamps.map((id) => lamps.get(id)).filter(Boolean),
		}));
		const byId = new Map(this.groups.map((group) => [group.id, group]));
		this.landingAid = this.config.landingAid ? new LandingAid(this.config.landingAid, byId) : null;
	}

	getGroup(id) {
		return this.groups.find((group) => group.id === id) || null;
	}

	/** Level of a lamp group, 0..1 (switching or dimming lights in the game). */
	setGroupLevel(id, level) {
		const group = this.getGroup(id);
		if (group) group.level = level;
	}

	/** Brightness of a group's lamp now: the curve over the cycle, at the lamp's place in the chase, above the base. */
	groupLamp(group, lamp, time) {
		const curve = MATH.curves[group.curve] || MATH.curves.constantOne;
		let phase = time / (group.cycle || 1);
		if (group.chase && lamp.at) {
			const heading = group.chase.heading * Math.PI / 180;
			phase -= (lamp.at[0] * Math.sin(heading) + lamp.at[2] * Math.cos(heading)) / group.chase.spacing;
		}
		const base = group.base || 0;
		return base + (1 - base) * MATH.clamp(MATH.valueFromCurve(phase - Math.floor(phase), curve), 0, 1);
	}

	updateGroups(time, target) {
		const aid = this.landingAid;
		for (const group of this.groups) {
			let level = group.level ?? 1;
			if (aid && aid.waveOff) {
				if (group.id === aid.config.waveoff) level = aid.config.waveoffLevel ?? 1;
				if (group.id === aid.config.ball || group.id === aid.config.datums) level = 0;
			}
			for (const lamp of group.lamps) {
				const lit = level > 0 ? this.groupLamp(group, lamp, time) * level : 0;
				target.set(lamp.id, Math.max(target.get(lamp.id) || 0, lit));
			}
		}
		if (aid) {
			const eye = this.getLandingEye && this.getLandingEye();
			aid.updateLamps(this.piece.getObj3d(), eye || getCamera().position, target);
		}
	}

	start() {
		if (this.closed) return;
		this.lightTexture = new LightTexture(this.config, this.atlas);
		loadAssetMaterial(this.config.material, once((matSettings) => {
			this.sharedMaterial = matSettings.material;
			this.attach();
		}));
	}

	/** Gives the piece's meshes using the shared material their own copy showing the texture. Retried until found. */
	attach() {
		if (this.closed) return;
		const obj3d = this.piece.getObj3d && this.piece.getObj3d();
		const found = [];
		if (obj3d) obj3d.traverse((child) => { if (child.isMesh && child.material === this.sharedMaterial) found.push(child); });
		if (!found.length) {
			this.attachTries = (this.attachTries || 0) + 1;
			if (this.attachTries < 600) requestAnimationFrame(() => this.attach());
			else console.warn(`PieceLightTexture ${this.id}: no mesh with material ${this.config.material}`);
			return;
		}
		const material = this.sharedMaterial.clone();
		material.name = `${this.sharedMaterial.name || this.config.material}:${this.id}`;
		material[this.config.slot || 'emissiveMap'] = this.lightTexture.texture;
		material.needsUpdate = true;
		this.material = material;
		const holds = this.groups.some((group) => group.hold);
		if (holds) material.positionNode = holdPosition();
		this.sharedGeometries = found.map((mesh) => mesh.geometry);
		for (const mesh of found) {
			mesh.material = material;
			if (holds) mesh.geometry = holdGeometry(mesh.geometry, this.config, this.groups);
		}
		this.meshes = found;
		this.ready = true;
		for (const callback of this.readyCallbacks.splice(0)) callback(this);
	}

	/** Sets a system's master level; from then on it no longer follows its rule. */
	setSystemMaster(index, value) {
		const system = this.systems[index];
		if (!system) return;
		system.master = value;
		system.manual = true;
	}

	/** Lets a system's master follow its rule again. */
	releaseSystemMaster(index) {
		if (this.systems[index]) this.systems[index].manual = false;
	}

	/** Master level by the document: on, unless its rule names a level or a control dynamic to follow. */
	ruleMaster(system) {
		const rule = system.rule;
		if (!rule) return 1;
		const value = rule.dynamic ? this.readDynamic(rule.dynamic) || 0 : 1;
		return MATH.clamp(value * (rule.level ?? 1), 0, 1);
	}

	/** Lamp override (null clears it, so the lamp follows its systems again). */
	setLampOverride(id, value) {
		if (value === null || value === undefined) this.overrides.delete(id);
		else this.overrides.set(id, value);
	}

	clearLampOverrides() {
		this.overrides.clear();
	}

	/** What a lamp driver follows, or null while it is missing. */
	readDriver(driver) {
		if (driver.landing) return landingLamp(this.piece, driver.landing, this.landing);
		return driver.engine ? this.readEngine(driver.engine) : this.readDynamic(driver.dynamic);
	}

	/** Lamp level of an engine of the piece (its envelope state), or null while it is missing. */
	readEngine(point) {
		const engine = this.piece.propulsion && this.piece.propulsion[point];
		return engine && engine.state ? engine.state.light : null;
	}

	/** Current value of a control dynamic of the piece, or null while it is missing. */
	readDynamic(id) {
		const instance = this.piece.assetInstance;
		const dynamic = instance && instance.getControlDynamic && instance.getControlDynamic(id);
		return dynamic ? dynamic.getControlValue() : null;
	}

	readFlightValues() {
		const obj3d = this.piece.getObj3d();
		const q = obj3d.quaternion;
		fwd.set(0, 0, 1).applyQuaternion(q);
		up.set(0, 1, 0).applyQuaternion(q);
		right.set(-1, 0, 0).applyQuaternion(q);
		const body = this.piece.getAmmoBody && this.piece.getAmmoBody();
		if (body) vel.copy(getBodyVelocity(body)); else vel.set(0, 0, 0);
		local.copy(vel).applyQuaternion(invQuat.copy(q).invert());
		const v = this.values;
		v.pitch = Math.asin(MATH.clamp(fwd.y, -1, 1));
		v.roll = Math.atan2(-right.y, up.y);
		v.heading = Math.atan2(fwd.x, -fwd.z); // north is -z, clockwise, like the game's compass
		v.altitude = obj3d.position.y;
		v.speed = vel.length();
		v.climb = vel.y;
		v.aoa = local.z > 0.5 ? Math.atan2(-local.y, local.z) : 0;
		return v;
	}

	/** Per frame: lamp intensities from the systems and overrides, flight values, then the GPU pass. */
	update(renderer, time) {
		if (!this.ready) return;
		const lt = this.lightTexture;
		// Every lamp starts off each frame; systems light theirs, overrides win. setLamp skips unchanged values.
		const target = this.target || (this.target = new Map());
		for (const lamp of this.config.lamps) target.set(lamp.id, 0);
		for (const system of this.systems) {
			if (!system) continue;
			if (!system.manual) system.master = this.ruleMaster(system);
			const curve = MATH.curves[system.curve] || MATH.curves.constantOne;
			for (const lamp of system.lamps) {
				if (!lamp) continue;
				const phase = (((time + system.cycleTime * lamp.offset) / system.cycleTime) % 1 + 1) % 1;
				target.set(lamp.id, Math.max(target.get(lamp.id) || 0, MATH.clamp(MATH.valueFromCurve(phase, curve) * lamp.gain * system.master, 0, 1)));
			}
			if (system.feedback) target.set(system.feedback.id, MATH.clamp(system.master * (system.feedback.gain ?? 1), 0, 1));
		}
		this.updateGroups(time, target);
		if (this.landingDrivers) this.landing = landingView(this.piece, this.landing);
		for (const driver of this.config.drivers || []) {
			const value = this.readDriver(driver);
			if (value === null) continue;
			let lit = MATH.clamp(value * (driver.gain ?? 1) + (driver.bias ?? 0), 0, 1);
			if (driver.flicker) lit *= 1 - driver.flicker * Math.random();
			target.set(driver.lamp, Math.max(target.get(driver.lamp) || 0, lit));
		}
		for (const [id, value] of this.overrides) target.set(id, value);
		for (const [id, value] of target) lt.setLamp(id, value);
		const near = getCamera().position.distanceTo(this.piece.getObj3d().position) < SCREEN_DISTANCE;
		if (near) lt.setValues(this.readFlightValues());
		lt.update(renderer, time, near);
	}

	dispose() {
		this.closed = true;
		this.ready = false;
		if (this.lightTexture) this.lightTexture.dispose();
		if (this.material) {
			this.meshes.forEach((mesh, i) => {
				mesh.material = this.sharedMaterial;
				if (mesh.geometry !== this.sharedGeometries[i]) mesh.geometry.dispose();
				mesh.geometry = this.sharedGeometries[i];
			});
			this.material.dispose();
		}
	}
}

export { PieceLightTexture };
