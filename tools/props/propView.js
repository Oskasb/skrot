// The prop in the scene: batched visual instances, Ammo bodies for the physical shapes, wireframes of the physical
// shapes, picking and impulses.
//
// Building / structure shapes are placed as the client does (entry transforms composed with MATH.obj3dFromConfig and
// inheritAsParent; a shape is a box whose composed scale is its size). A shape with a physical document gets a box body
// (bodyForObj3dByParams, as StructureShape does): size = physical scale x shape scale, mass = physical mass x volume
// (0 = static). Trees (trunk + branch at +size / 2) and plants (one model) are visual only, as in the game.

import { Object3D, Quaternion, Ray, Vector3, Matrix4, Box3 } from 'three';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { loadBatchGeometry } from '../../client/js/application/utils/AssetUtils.js';
import { bodyForObj3dByParams, bodyTransformToObj3d } from '../../client/js/application/utils/PhysicsUtils.js';
import { fetchData } from './propModel.js';

const batchGeos = new Map(); // batch name -> Promise<AssetBatchGeometry>
function batchGeo(name) {
	if (!batchGeos.has(name)) batchGeos.set(name, new Promise((resolve) => loadBatchGeometry(name, resolve)));
	return batchGeos.get(name);
}

/** Compose a child transform under its parent (inheritAsParent). */
function inherit(child, parent) {
	child.position.multiply(parent.scale);
	child.quaternion.premultiply(parent.quaternion);
	child.position.applyQuaternion(parent.quaternion);
	child.position.add(parent.position);
	child.scale.multiply(parent.scale);
	return child;
}

function fromConfig(cfg) {
	const o = new Object3D();
	MATH.obj3dFromConfig(o, cfg);
	return o;
}

const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const tmpV = new Vector3(), tmpQ = new Quaternion(), tmpM = new Matrix4(), tmpRay = new Ray(), tmpBox = new Box3();

class PropView {
	constructor() {
		this.parts = []; // [{entry, kind, name, authored: Object3D, live: Object3D, visual, physical, size, mass, body}]
		this.generation = 0;
		this.batches = new Set(); // batch names in use (for the visual switch)
		this.running = false;
		this.showVisual = true;
		this.showPhysical = true;
		this.ground = null;
	}

	// ------------------------------------------------------------------------------------------ building

	/** Build the scene for a model (async: loads the documents it needs). */
	async build(model, options = {}) {
		const gen = ++this.generation;
		this.clear();
		const parts = [];
		if (model.kind === 'building' || model.kind === 'structure') {
			for (let i = 0; i < model.entries.length; i++) {
				const entry = model.entries[i].doc.data;
				if (model.kind === 'building') {
					const structure = await fetchData(entry.entry_id).catch(() => null);
					if (!structure) continue;
					for (const shapeEntryId of structure.shapes || []) {
						const se = await fetchData(shapeEntryId).catch(() => null);
						if (se) parts.push(await this.shapePart(i, se, entry));
					}
				} else {
					parts.push(await this.shapePart(i, entry, null));
				}
				if (gen !== this.generation) return false;
			}
		} else if (model.kind === 'tree') {
			const d = model.data;
			const size = options.size ?? (d.size[0] + d.size[1]) / 2;
			const trunk = options.trunk ?? d.trunks[0], branch = options.branch ?? d.branches[0];
			const base = new Object3D(); base.scale.set(size, size, size);
			const top = base.clone(); top.position.y += size * 0.5;
			parts.push({ entry: -1, kind: 'trunk', name: trunk, batch: d.batch, model: trunk, authored: base, live: base.clone() });
			parts.push({ entry: -1, kind: 'branch', name: branch, batch: d.batch, model: branch, authored: top, live: top.clone() });
		} else if (model.kind === 'plant') {
			const d = model.data;
			const size = options.size ?? (d.size[0] + d.size[1]) / 2;
			const o = new Object3D(); o.scale.set(size, size, size);
			parts.push({ entry: -1, kind: 'plant', name: d.model, batch: d.batch, model: d.model, authored: o, live: o.clone() });
		}
		if (gen !== this.generation) return false;
		this.parts = parts.filter(Boolean);
		await this.showParts(gen);
		this.createBodies();
		return true;
	}

	/** A building / structure shape: transforms, batched model and physical shape. */
	async shapePart(entryIndex, shapeEntry, structureEntry) {
		const local = fromConfig(shapeEntry);
		const authored = structureEntry ? inherit(local, fromConfig(structureEntry)) : local;
		const shape = await fetchData(shapeEntry.entry_id).catch(() => null);
		if (!shape) return null;
		const batched = shape.batched ? await fetchData(shape.batched).catch(() => null) : null;
		const physical = shape.physical ? await fetchData(shape.physical).catch(() => null) : null;
		const volume = authored.scale.x * authored.scale.y * authored.scale.z;
		return {
			entry: entryIndex, kind: 'shape', name: shapeEntry.entry_id, shapeEntryId: shapeEntry.id,
			shapeLocal: shapeEntry, structureEntry: !!structureEntry,
			batch: batched && batched.batch, model: batched && batched.model,
			authored, live: authored.clone(), physical,
			mass: physical ? physical.mass * volume : 0,
		};
	}

	/** Visual instances for the parts. */
	async showParts(gen) {
		for (const p of this.parts) {
			if (!p.batch || !p.model) continue;
			const geo = await batchGeo(p.batch);
			if (gen !== this.generation) return;
			this.batches.add(p.batch);
			p.geo = geo;
			p.instance = geo.call.activateBatchInstance(p.model);
			p.instance.call.transformObj(p.live);
		}
		this.applyVisualSwitch();
	}

	clear() {
		this.removeBodies();
		for (const p of this.parts) {
			if (p.instance && p.geo) p.geo.call.deactivateBatchInstance(p.instance);
			p.instance = null;
		}
		this.parts = [];
	}

	/** Recompute the authored transforms from the model without reloading (during a drag); visuals follow. */
	relayout(model) {
		for (const p of this.parts) {
			if (p.kind !== 'shape') continue;
			const e = model.entries[p.entry];
			if (!e) continue;
			const entry = e.doc.data;
			const local = fromConfig(p.structureEntry ? p.shapeLocal : entry);
			const authored = p.structureEntry ? inherit(local, fromConfig(entry)) : local;
			p.authored.copy(authored);
			p.live.copy(authored);
			const volume = authored.scale.x * authored.scale.y * authored.scale.z;
			p.mass = p.physical ? p.physical.mass * volume : 0;
			if (p.instance) p.instance.call.transformObj(p.live);
		}
	}

	setVisual(on) {
		this.showVisual = on;
		this.applyVisualSwitch();
	}

	applyVisualSwitch() {
		for (const name of this.batches) {
			batchGeo(name).then((geo) => { const mesh = geo.call.getBatchedMesh(); if (mesh) mesh.visible = this.showVisual; });
		}
	}

	// ------------------------------------------------------------------------------------------ physics

	/** A static ground slab with its top at y = 0. */
	createGround() {
		const o = new Object3D();
		o.position.set(0, -1, 0);
		o.scale.set(4000, 2, 4000);
		bodyForObj3dByParams(o, { shape: 'box', mass: 0, friction: 0.9, scale: [1, 1, 1], assetId: null, convex: false, children: false }, (body) => { this.ground = body; });
	}

	createBodies() {
		this.removeBodies();
		for (const p of this.parts) {
			if (!p.physical) continue;
			const params = {
				shape: p.physical.shape, mass: p.mass, friction: p.physical.friction, scale: p.physical.scale,
				assetId: p.physical.asset || null, convex: p.physical.convex || false, children: false,
			};
			p.live.copy(p.authored);
			bodyForObj3dByParams(p.authored, params, (body) => {
				p.body = body;
				if (!this.running && p.mass) window.AmmoAPI.requestBodyDeactivation(body);
			});
		}
		this.syncVisuals();
	}

	removeBodies() {
		for (const p of this.parts) {
			if (p.body) window.AmmoAPI.excludeBody(p.body);
			p.body = null;
		}
	}

	/** Back to the authored layout: fresh bodies, visuals in place. */
	reset() {
		this.createBodies();
	}

	setRunning(on) {
		this.running = on;
		for (const p of this.parts) {
			if (!p.body || !p.mass) continue;
			if (on) window.AmmoAPI.requestBodyActivation(p.body);
		}
	}

	/** After a physics step: dynamic visuals follow their bodies. */
	syncVisuals() {
		for (const p of this.parts) {
			if (p.body && p.mass && this.running) {
				bodyTransformToObj3d(p.body, p.live);
				p.live.scale.copy(p.authored.scale);
			}
			if (p.instance) p.instance.call.transformObj(p.live);
		}
	}

	/** Apply an impulse (N s, world vector). At a world point on one part, or split by mass over parts. */
	impulse(parts, vec, point = null) {
		const dynamic = parts.filter((p) => p.body && p.mass > 0);
		const total = dynamic.reduce((s, p) => s + p.mass, 0);
		if (!total) return 0;
		for (const p of dynamic) {
			if (point) {
				bodyTransformToObj3d(p.body, p.live);
				const rel = tmpV.copy(point).sub(p.live.position); // Bullet: relative to the centre of mass
				window.AmmoAPI.applyForceAtPointToBody(vec, rel, p.body);
			} else {
				window.AmmoAPI.applyForceAndTorqueToBody(vec.clone().multiplyScalar(p.mass / total), null, p.body);
			}
		}
		return dynamic.length;
	}

	// ------------------------------------------------------------------------------------------ shapes in space

	/** Box of a part: its transform and full size (physical size when it has a physical shape). */
	boxOf(p) {
		const s = p.physical && p.physical.scale ? p.physical.scale : [1, 1, 1];
		return { o: p.live, size: new Vector3(s[0] * p.authored.scale.x, s[1] * p.authored.scale.y, s[2] * p.authored.scale.z) };
	}

	/** The part a ray hits first: {part, point, distance} or null. */
	pick(ray, filter = () => true) {
		let best = null;
		for (const p of this.parts) {
			if (p.kind !== 'shape' || !filter(p)) continue;
			const { o, size } = this.boxOf(p);
			tmpM.compose(o.position, o.quaternion, new Vector3(1, 1, 1)).invert();
			tmpRay.copy(ray).applyMatrix4(tmpM);
			tmpBox.min.set(-size.x / 2, -size.y / 2, -size.z / 2);
			tmpBox.max.set(size.x / 2, size.y / 2, size.z / 2);
			const hit = tmpRay.intersectBox(tmpBox, new Vector3());
			if (!hit) continue;
			const point = hit.applyMatrix4(tmpM.clone().invert());
			const distance = point.distanceTo(ray.origin);
			if (!best || distance < best.distance) best = { part: p, point, distance };
		}
		return best;
	}

	/** Wireframes of the physical shapes (and of the selected component's shapes). */
	draw(selectedEntry) {
		const line = { from: new Vector3(), to: new Vector3(), color: 'GREEN' };
		for (const p of this.parts) {
			if (p.kind !== 'shape') continue;
			const selected = p.entry === selectedEntry;
			if (!this.showPhysical && !selected) continue;
			const { o, size } = this.boxOf(p);
			const color = selected ? 'YELLOW' : !p.physical ? 'GREY' : p.mass ? 'GREEN' : 'CYAN';
			const corners = [];
			for (let k = 0; k < 8; k++) {
				tmpV.set((k & 1 ? 0.5 : -0.5) * size.x, (k & 2 ? 0.5 : -0.5) * size.y, (k & 4 ? 0.5 : -0.5) * size.z);
				corners.push(tmpV.clone().applyQuaternion(o.quaternion).add(o.position));
			}
			for (const [a, b] of EDGES) {
				line.from.copy(corners[a]);
				line.to.copy(corners[b]);
				line.color = color;
				evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
			}
		}
	}

	/** Bounds of the authored layout (for framing the camera). */
	bounds() {
		const b = new Box3();
		for (const p of this.parts) {
			if (p.kind !== 'shape') {
				// Trees and plants: their models stand on the ground, about as tall as their size (trees: twice).
				const sz = p.authored.scale.x;
				b.expandByPoint(tmpV.set(p.authored.position.x - sz * 0.5, 0, p.authored.position.z - sz * 0.5));
				b.expandByPoint(tmpV.set(p.authored.position.x + sz * 0.5, p.authored.position.y + sz, p.authored.position.z + sz * 0.5));
				continue;
			}
			const r = Math.max(p.authored.scale.x, p.authored.scale.y, p.authored.scale.z) * 0.6;
			b.expandByPoint(tmpV.copy(p.authored.position).addScalar(r));
			b.expandByPoint(tmpV.copy(p.authored.position).addScalar(-r));
		}
		if (b.isEmpty()) b.set(new Vector3(-5, 0, -5), new Vector3(5, 10, 5));
		return b;
	}

	stats() {
		const shapes = this.parts.filter((p) => p.kind === 'shape');
		const physical = shapes.filter((p) => p.physical);
		const mass = physical.reduce((s, p) => s + p.mass, 0);
		return { shapes: shapes.length, physical: physical.length, dynamic: physical.filter((p) => p.mass > 0).length, mass };
	}
}

export { PropView };
