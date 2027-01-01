// The prop in the scene: batched visual instances, Ammo bodies for the physical shapes, wireframes of the physical
// shapes, picking and impulses.
//
// Building / structure shapes are placed as the client does (entry transforms composed with MATH.obj3dFromConfig and
// inheritAsParent; a shape is a box whose composed scale is its size). A shape with a physical document gets a box body
// (bodyForObj3dByParams, as StructureShape does): size = physical scale x shape scale, mass = physical mass x volume
// (0 = static). A simpler version (LOD) is drawn only, without bodies. Trees (trunk + branch, or as a LOD
// a plane with their picture) have the game's own bodies (TreeBodies), which break and fall. Plants (one model) are
// visual only.

import { Euler, Object3D, Quaternion, Ray, Vector3, Matrix4, Box3 } from 'three';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { MATH } from '../../client/js/application/MATH.js';
import { loadBatchGeometry } from '../../client/js/3d/three/assets/BatchGeometries.js';
import { bodyForObj3dByParams, bodyTransformToObj3d } from '../../client/js/application/utils/PhysicsUtils.js';
import { lodLevelFor, screenSize } from '../../client/js/game/world/lod/PropLod.js';
import { jointOnTrunk, placeComponent } from '../../client/js/game/world/woods/ComponentPlaces.js';
import { placeSmallBranch } from '../../client/js/game/world/woods/SmallBranches.js';
import { trunkShape } from '../../client/js/game/world/woods/TrunkShape.js';
import { addComponents, addSmallBranches, placeBranchPart } from '../../client/js/game/world/woods/TreeParts.js';
import { hitPart, makeTreeBodies, removeTreeBodies, startTreeBodies } from '../../client/js/game/world/woods/TreeBodies.js';
import { treeLook, treePlanes } from '../../client/js/game/world/woods/TreePlanes.js';
import { docPath } from '../shared/contentClient.js';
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

/** As the game's BatchedPlant does, for a plant at the origin. */
function placePlant(o, model, size) {
	MATH.obj3dFromConfig(o, model.items[0].data);
	o.position.multiplyScalar(size);
	o.scale.multiplyScalar(size);
}

const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const tmpV = new Vector3(), tmpQ = new Quaternion(), tmpM = new Matrix4(), tmpRay = new Ray(), tmpBox = new Box3();

const RING = 8; // lines around a capsule or cylinder
const UP = new Vector3(0, 1, 0);

/** Box around the boxes of parts. */
function boxAround(parts) {
	const box = new Box3();
	for (const { authored: o } of parts) {
		for (let k = 0; k < 8; k++) {
			tmpV.set(k & 1 ? 0.5 : -0.5, k & 2 ? 0.5 : -0.5, k & 4 ? 0.5 : -0.5).multiply(o.scale);
			box.expandByPoint(tmpV.applyQuaternion(o.quaternion).add(o.position));
		}
	}
	return box;
}

/** The planes of a tree's simpler version; they are empty while the first pictures of its batch have not been made. */
const planesOf = ({ planes }) => treePlanes(planes, !!docPath(planes));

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

	/**
	 * Build the scene for a model (async: loads the documents it needs).
	 * options.levels: the version to show (see levelsAt), the prop itself if not given; options.compare: the prop
	 * itself next to it; size, trunk and branch: of a tree or plant.
	 */
	async build(model, options = {}) {
		const gen = ++this.generation;
		this.clear();
		const parts = [];
		if (model.kind === 'building' || model.kind === 'structure') {
			const levels = options.levels || { whole: 0, structures: [] };
			parts.push(...await this.versionParts(model, levels));
			if (options.compare) parts.push(...await this.comparedParts(model, parts));
		} else if (model.kind === 'tree') {
			const d = model.data;
			const size = options.size ?? (d.size[0] + d.size[1]) / 2;
			const trunk = options.trunk ?? d.trunks[0], branch = options.branch ?? d.branches[0];
			const whole = new Object3D(); whole.scale.set(size, size, size);
			const places = model.places;
			const [base, top] = places.map((place) => {
				const o = new Object3D();
				placeComponent(o, place, size);
				return o;
			});
			const { trunks } = model.batch;
			this.size = size;
			this.tree = { model, trunk, branch, size, places, look: treeLook(d.id, trunk, branch), small: model.branches, wood: null };
			if (model.lods.length && docPath(model.lods[0].planes)) await planesOf(model.lods[0]).ready;
			const level = options.levels ? options.levels.whole : 0;
			const planes = level > 0 && planesOf(model.lods[level - 1]);
			const extent = planes ? planes.call.extentOf(treeLook(d.id, trunk, branch), size) : 0;
			if (extent > 0) parts.push({ entry: -1, kind: 'plane', name: 'plane', planes, authored: whole, live: whole.clone() });
			if (level === 0 || options.compare) {
				if (level > 0) for (const o of [base, top]) o.position.x -= extent * 0.9;
				parts.push({ entry: level === 0 ? 0 : -1, kind: 'trunk', name: trunk, trunk: trunks[trunk], lower: true, batch: d.batch, model: trunk, authored: base, live: base.clone() });
				parts.push({ entry: level === 0 ? 1 : -1, kind: 'branch', name: branch, trunk: trunks[branch], batch: d.batch, model: branch, authored: top, live: top.clone() });
				this.tree.small.forEach((small, i) => {
					const o = new Object3D();
					placeSmallBranch(o, small, small.part ? top : base, size);
					parts.push({ entry: level === 0 ? model.fixedItems + i : -1, kind: 'branch', small: i, name: small.model, trunk: trunks[small.model], batch: d.batch, model: small.model, authored: o, live: o.clone() });
				});
			}
		} else if (model.kind === 'plant') {
			const d = model.data;
			const size = options.size ?? (d.size[0] + d.size[1]) / 2;
			const o = new Object3D();
			this.size = size;
			this.plant = model;
			placePlant(o, model, size);
			parts.push({ entry: 0, kind: 'plant', name: d.model, batch: d.batch, model: d.model, authored: o, live: o.clone() });
		}
		if (gen !== this.generation) return false;
		this.parts = parts.filter(Boolean);
		await this.showParts(gen);
		this.createBodies();
		return true;
	}

	/** The parts of a version: {whole: level of the prop, structures: [level of each structure of a building at whole 0]}. */
	async versionParts(model, { whole, structures }) {
		if (whole > 0) return Promise.all(model.lods[whole - 1].shapes.map((shape, i) => this.proxyPart(i, shape, null)));
		const parts = await Promise.all(model.entries.map(async (e, i) => {
			const entry = e.doc.data;
			if (model.kind !== 'building') return [await this.shapePart(i, entry, null)];
			const structure = await fetchData(entry.entry_id).catch(() => null);
			if (!structure) return [];
			const level = structures[i] || 0;
			if (level > 0) return Promise.all(structure.lods[level - 1].shapes.map((shape) => this.proxyPart(i, shape, entry)));
			return Promise.all((structure.shapes || []).map(async (id) => {
				const shape = await fetchData(id).catch(() => null);
				return shape && this.shapePart(i, shape, entry);
			}));
		}));
		return parts.flat().filter(Boolean);
	}

	/** The prop itself, drawn beside these parts. */
	async comparedParts(model, parts) {
		const full = await this.versionParts(model, { whole: 0, structures: [] });
		const box = boxAround([...parts.filter(Boolean), ...full]);
		const shift = (box.max.x - box.min.x) * 1.15;
		for (const p of full) {
			p.kind = 'compare';
			p.entry = -1;
			p.physical = null;
			p.authored.position.x -= shift;
			p.live.copy(p.authored);
		}
		return full;
	}

	/** A shape of a simpler version. */
	async proxyPart(entryIndex, shape, structureEntry) {
		const batched = await fetchData(shape.batched).catch(() => null);
		const local = fromConfig(shape);
		const authored = structureEntry ? inherit(local, fromConfig(structureEntry)) : local;
		return {
			entry: entryIndex, kind: 'shape', proxy: true, name: shape.batched, batched: shape.batched, own: structureEntry || shape,
			shapeLocal: shape, structureEntry: !!structureEntry, batch: batched && batched.batch, model: batched && batched.model,
			authored, live: authored.clone(), physical: null, mass: 0,
		};
	}

	/** The versions the game draws of a prop seen by a camera; current: those drawn now; detail: the Lod Bias setting. */
	async levelsAt(model, camera, detail, current = { whole: 0, structures: [] }) {
		if (model.kind === 'tree') {
			if (model.lods.length && docPath(model.lods[0].planes)) await planesOf(model.lods[0]).ready;
			const onScreen = screenSize(this.treeExtent(model), camera.position.length(), camera.fov) * detail;
			return { whole: lodLevelFor(model.lods, onScreen, current.whole), structures: [] };
		}
		const full = await this.fullLayout(model);
		const levelOf = (lods, parts, level) => {
			if (!lods || !lods.length || !parts.length) return 0;
			const box = boxAround(parts);
			const size = box.getSize(new Vector3()).length();
			return lodLevelFor(lods, screenSize(size, box.distanceToPoint(camera.position), camera.fov) * detail, level);
		};
		const whole = levelOf(model.lods, full, current.whole);
		if (whole > 0 || model.kind !== 'building') return { whole, structures: [] };
		const structures = await Promise.all(model.entries.map(async (e, i) => {
			const structure = await fetchData(e.doc.data.entry_id).catch(() => null);
			return levelOf(structure && structure.lods, full.filter((p) => p.entry === i), current.structures[i] || 0);
		}));
		return { whole, structures };
	}

	/** The parts of the prop itself, for its size and its counts: not drawn. Kept until its components change. */
	async fullLayout(model) {
		const key = JSON.stringify([model.id, model.entries.map((e) => e.doc.data)]);
		if (this.layoutKey !== key) {
			this.layoutKey = key;
			this.layout = this.versionParts(model, { whole: 0, structures: [] });
		}
		return this.layout;
	}

	/** How large the tree shown is at most (m), as its pictures have it. */
	treeExtent(model) {
		return this.tree && model.lods.length ? planesOf(model.lods[0]).call.extentOf(this.tree.look, this.tree.size) : 0;
	}

	/** The size (diagonal, m) that decides a prop's version. */
	async sizeOfFull(model) {
		if (model.kind === 'tree') return this.treeExtent(model);
		return boxAround(await this.fullLayout(model)).getSize(new Vector3()).length();
	}

	/** The shapes that a generated simpler version is made from: of a building, its structures' own first versions. */
	async sourceShapes(model) {
		const structures = model.kind !== 'building' ? [] : await Promise.all(model.entries.map(async (e) => {
			const structure = await fetchData(e.doc.data.entry_id).catch(() => null);
			return structure && structure.lods ? 1 : 0;
		}));
		const parts = await this.versionParts(model, { whole: 0, structures });
		return parts.filter((p) => p.model).map(({ batched, model: name, authored: o }) => {
			const rot = new Euler().setFromQuaternion(o.quaternion);
			return { batched, model: name, pos: o.position.toArray(), rot: [rot.x, rot.y, rot.z], scale: o.scale.toArray() };
		});
	}

	/** {shapes, triangles} of each version, the prop itself first. */
	async versionCounts(model) {
		if (model.kind === 'tree') {
			const geo = await batchGeo(model.data.batch);
			const models = [this.tree.trunk, this.tree.branch, ...this.tree.small.map((small) => small.model)];
			const triangles = models.reduce((sum, name) => sum + geo.call.getTriangleCount(name), 0);
			return [{ shapes: models.length, triangles }, ...model.lods.map(() => ({ shapes: 1, triangles: 2 }))];
		}
		const count = async (parts) => {
			let triangles = 0;
			for (const p of parts) if (p.batch && p.model) triangles += (await batchGeo(p.batch)).call.getTriangleCount(p.model);
			return { shapes: parts.length, triangles };
		};
		const counts = [await count(await this.fullLayout(model))];
		for (let level = 1; level <= model.lods.length; level++) counts.push(await count(await this.versionParts(model, { whole: level })));
		return counts;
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
			entry: entryIndex, kind: 'shape', name: shapeEntry.entry_id, shapeEntryId: shapeEntry.id, batched: shape.batched,
			own: structureEntry || shapeEntry, // the component's transform, edited in place
			shapeLocal: shapeEntry, structureEntry: !!structureEntry,
			batch: batched && batched.batch, model: batched && batched.model,
			authored, live: authored.clone(), physical,
			mass: physical ? physical.mass * volume : 0,
		};
	}

	/** Visual instances for the parts. */
	async showParts(gen) {
		for (const p of this.parts) {
			if (p.planes) p.plane = p.planes.call.add(this.tree.look, p.live.position, 0, p.live.scale.x);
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
			if (p.plane) p.planes.call.remove(p.plane);
			p.plane = null;
			if (p.instance && p.geo) p.geo.call.deactivateBatchInstance(p.instance);
			p.instance = null;
		}
		this.parts = [];
	}

	/** Recompute the authored transforms from the model without reloading (during a drag); visuals follow. */
	relayout() {
		if (this.tree && this.isTree) {
			this.tree.small = this.tree.model.branches;
			this.tree.places = this.tree.model.places;
			const [base, top] = this.parts.map((p) => p.authored);
			for (const p of this.parts) { // the trunk and the upper part first
				if (p.small === undefined) {
					placeComponent(p.authored, this.tree.places[p.lower ? 0 : 1], this.tree.size);
				} else {
					const small = this.tree.small[p.small];
					placeSmallBranch(p.authored, small, small.part ? top : base, this.tree.size);
				}
				p.live.copy(p.authored);
				if (p.instance) p.instance.call.transformObj(p.live);
			}
			return;
		}
		for (const p of this.parts) {
			if (p.kind === 'plant') {
				placePlant(p.authored, this.plant, this.size);
				p.live.copy(p.authored);
				if (p.instance) p.instance.call.transformObj(p.live);
			}
			if (p.kind !== 'shape') continue;
			const entry = p.own;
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
		if (this.isTree) this.createTree();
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

	/** Whether a tree itself is shown, and not its picture. */
	get isTree() {
		return this.parts.length > 0 && this.parts[0].kind === 'trunk';
	}

	/** The tree as the game's physics has it, on the ground slab. */
	createTree() {
		const { model, trunk, branch, size, small, places } = this.tree;
		const wood = { file: model.id, position: new Vector3(), quaternion: new Quaternion(), size, ground: 0, view: null };
		addComponents(wood, trunk, branch, places);
		addSmallBranches(wood, small);
		startTreeBodies();
		makeTreeBodies(wood, model.batch);
		for (const p of this.parts) {
			p.live.copy(p.authored);
			p.woodPart = p.small === undefined ? wood.parts[p.lower ? 0 : 1] : wood.small[p.small];
		}
		this.tree.wood = wood;
	}

	removeBodies() {
		if (this.tree && this.tree.wood) {
			removeTreeBodies(this.tree.wood);
			this.tree.wood = null;
		}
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
			if (p.woodPart && this.running) {
				if (p.small === undefined) {
					p.live.position.copy(p.woodPart.position);
					p.live.quaternion.copy(p.woodPart.quaternion);
				} else {
					placeBranchPart(p.live, p.woodPart);
				}
			}
			if (p.body && p.mass && this.running) {
				bodyTransformToObj3d(p.body, p.live);
				p.live.scale.copy(p.authored.scale);
			}
			if (p.instance) p.instance.call.transformObj(p.live);
		}
	}

	/** Apply an impulse (N s, world vector). At a world point on one part, or split by mass over parts. */
	impulse(parts, vec, point = null) {
		if (this.isTree) return this.hitTree(parts.filter((p) => p.woodPart && p.woodPart.body), vec, point);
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

	/** The same on parts of a tree: how many of them fall then. */
	hitTree(parts, vec, point) {
		const total = parts.reduce((s, p) => s + p.woodPart.mass, 0);
		let falling = 0;
		for (const p of parts) {
			const part = p.woodPart;
			if (!part.body) continue; // fell with what it is on
			const { from, to } = this.capsuleOf(p);
			const middle = from.clone().add(to).multiplyScalar(0.5);
			// Without a point: above its middle, so that it topples.
			const at = (point || middle.clone().lerp(to, 0.5)).clone().sub(middle);
			const push = vec.clone().multiplyScalar(point ? 1 : part.mass / total);
			if (hitPart(part, push.length(), push, at)) falling++;
		}
		return falling;
	}

	// ------------------------------------------------------------------------------------------ shapes in space

	/** The physics primitive of a tree's part where it is drawn: {from, to: the ends of its axis, radius, axis}. */
	capsuleOf(p) {
		const { center, axis, length, radius } = trunkShape(p.trunk, p.live.scale.toArray(), p.lower ? jointOnTrunk(this.tree.places) : Infinity);
		const along = new Vector3(...axis).applyQuaternion(p.live.quaternion);
		const middle = new Vector3(...center).applyQuaternion(p.live.quaternion).add(p.live.position);
		return {
			from: middle.clone().addScaledVector(along, -length / 2),
			to: middle.clone().addScaledVector(along, length / 2),
			axis: along, radius,
		};
	}

	/** Box of a part: its transform and full size (physical size when it has a physical shape). */
	boxOf(p) {
		const s = p.physical && p.physical.scale ? p.physical.scale : [1, 1, 1];
		return { o: p.live, size: new Vector3(s[0] * p.authored.scale.x, s[1] * p.authored.scale.y, s[2] * p.authored.scale.z) };
	}

	/** The part a ray hits first: {part, point, distance} or null. */
	pick(ray, filter = () => true) {
		let best = null;
		if (this.isTree) {
			for (const p of this.parts) {
				if (!p.trunk) continue;
				const { from, to, radius } = this.capsuleOf(p);
				const point = new Vector3();
				const reach = Math.max(radius, from.distanceTo(to) * 0.06); // small branches are thin: their leaves count too
				if (ray.distanceSqToSegment(from, to, null, point) > reach * reach) continue;
				const distance = point.distanceTo(ray.origin);
				if (!best || distance < best.distance) best = { part: p, point, distance };
			}
			return best;
		}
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
		if (this.isTree) {
			for (const p of this.parts) {
				const selected = p.entry >= 0 && p.entry === selectedEntry;
				if (p.trunk && (this.showPhysical || selected)) this.drawCapsule(p, line, selected);
			}
			return;
		}
		for (const p of this.parts) {
			if (p.kind !== 'shape') continue;
			const selected = p.entry === selectedEntry;
			if ((!this.showPhysical || p.proxy) && !selected) continue;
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

	drawCapsule(p, line, selected) {
		const { from, to, axis, radius } = this.capsuleOf(p);
		line.color = selected ? 'YELLOW' : p.woodPart && p.woodPart.broken ? 'GREEN' : 'CYAN';
		tmpQ.setFromUnitVectors(UP, axis);
		const round = p.trunk.shape === 'capsule' ? radius : 0;
		const rim = (end, n, inwards) => tmpV.set(Math.cos(n / RING * Math.PI * 2), 0, Math.sin(n / RING * Math.PI * 2))
			.multiplyScalar(radius).applyQuaternion(tmpQ).add(end).addScaledVector(axis, inwards);
		const send = () => evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
		for (let n = 0; n < RING; n++) {
			for (const [end, inwards] of [[from, round], [to, -round]]) {
				line.from.copy(rim(end, n, inwards));
				line.to.copy(rim(end, n + 1, inwards));
				send();
				if (n % 2 || !round) continue;
				line.to.copy(end);
				send();
			}
			if (n % 2) continue;
			line.from.copy(rim(from, n, round));
			line.to.copy(rim(to, n, -round));
			send();
		}
	}

	/** Bounds of the authored layout (for framing the camera). */
	bounds() {
		const b = new Box3();
		for (const p of this.parts) {
			if (p.kind !== 'shape' && p.kind !== 'compare') {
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
		if (this.isTree) {
			const wood = this.parts.filter((p) => p.woodPart && p.woodPart.shape);
			return { shapes: this.parts.length, physical: wood.length, dynamic: wood.length, mass: wood.reduce((s, p) => s + p.woodPart.mass, 0) };
		}
		const shapes = this.parts.filter((p) => p.kind === 'shape');
		const physical = shapes.filter((p) => p.physical);
		const mass = physical.reduce((s, p) => s + p.mass, 0);
		return { shapes: shapes.length, physical: physical.length, dynamic: physical.filter((p) => p.mass > 0).length, mass };
	}
}

export { PropView };
