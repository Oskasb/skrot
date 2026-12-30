// Drives a piece's lights texture (urn:skrot:visuals:LightTexture, named by the piece's "lightTexture"):
//   - finds the piece's meshes with the texture's material and gives them their own copy of it, showing the texture
//   - lamps of the light systems (lightMasterSystem modules) follow the system's curve over its cycle time, shifted
//     by the lamp's offset, times the lamp's gain and the system's master level; a system's feedback lamp shows its
//     master level
//   - drivers: lamps following the vehicle's state, the current value of a control dynamic (gear, doors, brakes)
//     or an engine's lamp level from its envelope (dry power, afterburner stages), times gain plus bias, with optional flicker; a lamp lit by several sources shows the brightest
//   - lamp overrides (a lamp test, a tool toggling a lamp) win over the systems and drivers
//   - flight values for the screens come from the piece's body: pitch, roll, heading, altitude, speed, climb, aoa
//
// Vehicles face +Z with the left wing at +X and up at +Y.

import { Quaternion, Vector3 } from 'three';
import { jsonAsset, loadAssetMaterial, loadAssetTexture } from '../../application/utils/AssetUtils.js';
import { getBodyVelocity } from '../../application/utils/PhysicsUtils.js';
import { MATH } from '../../application/MATH.js';
import { LightTexture } from '../../3d/three/textures/LightTexture.js';

const once = (fn) => { let done = false; return (...a) => { if (!done) { done = true; fn(...a); } }; };
const fwd = new Vector3(), up = new Vector3(), right = new Vector3(), vel = new Vector3(), local = new Vector3();
const invQuat = new Quaternion();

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
		this.onReady = onReady;

		jsonAsset(id, once((config) => this.load(config)));
	}

	load(config) {
		this.config = { ...config, id: config.id || this.id };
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

	start() {
		this.lightTexture = new LightTexture(this.config, this.atlas);
		loadAssetMaterial(this.config.material, once((matSettings) => {
			this.sharedMaterial = matSettings.material;
			this.attach();
		}));
	}

	/** Gives the piece's meshes using the shared material their own copy showing the texture. Retried until found. */
	attach() {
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
		for (const mesh of found) mesh.material = material;
		this.meshes = found;
		this.ready = true;
		if (this.onReady) this.onReady(this);
	}

	setSystemMaster(index, value) {
		if (this.systems[index]) this.systems[index].master = value;
	}

	/** Lamp override (null clears it, so the lamp follows its systems again). */
	setLampOverride(id, value) {
		if (value === null || value === undefined) this.overrides.delete(id);
		else this.overrides.set(id, value);
	}

	clearLampOverrides() {
		this.overrides.clear();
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
		v.heading = Math.atan2(fwd.x, fwd.z);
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
			const curve = MATH.curves[system.curve] || MATH.curves.constantOne;
			for (const lamp of system.lamps) {
				if (!lamp) continue;
				const phase = (((time + system.cycleTime * lamp.offset) / system.cycleTime) % 1 + 1) % 1;
				target.set(lamp.id, Math.max(target.get(lamp.id) || 0, MATH.clamp(MATH.valueFromCurve(phase, curve) * lamp.gain * system.master, 0, 1)));
			}
			if (system.feedback) target.set(system.feedback.id, MATH.clamp(system.master * (system.feedback.gain ?? 1), 0, 1));
		}
		for (const driver of this.config.drivers || []) {
			const value = driver.engine ? this.readEngine(driver.engine) : this.readDynamic(driver.dynamic);
			if (value === null) continue;
			let lit = MATH.clamp(value * (driver.gain ?? 1) + (driver.bias ?? 0), 0, 1);
			if (driver.flicker) lit *= 1 - driver.flicker * Math.random();
			target.set(driver.lamp, Math.max(target.get(driver.lamp) || 0, lit));
		}
		for (const [id, value] of this.overrides) target.set(id, value);
		for (const [id, value] of target) lt.setLamp(id, value);
		lt.setValues(this.readFlightValues());
		lt.update(renderer, time);
	}

	dispose() {
		if (this.lightTexture) this.lightTexture.dispose();
		if (this.material) {
			for (const mesh of this.meshes) mesh.material = this.sharedMaterial;
			this.material.dispose();
		}
	}
}

export { PieceLightTexture };
