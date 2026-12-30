// Site surfaces: paved pads beneath the buildings of a site, from the site data.
//
// A site (world:Site) places buildings (world:SiteBuilding: pos relative to the site, rot, scale); a building is made
// of structures, a structure of shapes, each placed the same way (pos / rot / scale relative to its parent, composed
// as the client does: MATH.obj3dFromConfig + inheritAsParent). A shape is a box centred on its position with its
// composed scale as size (StructureShape). A building's pad is the rectangle round its shapes in the building's own
// frame (it turns with the building), grown by the site entry's margin.
//
// A building whose pos y is 0 stands on the terrain at its position (SiteBuilding.applyTrx); others stand at the site's
// y + their pos y. With `grade` on, the terrain under each pad is levelled to the building's base height (the base
// terrain at its position for buildings on the ground), blended back over `bank` metres.
//
// The roads document lists the sites that get pads: {site, paved, margin, grade, bank}; the pads are recomputed from
// the site data when the editor loads, so they follow the buildings.

import { Object3D, Vector3 } from 'three';

const SITE_DEFAULTS = { paved: 202, margin: 8, grade: true, bank: 15 };

const tmpV = new Vector3();

/** Set an Object3D from a config {pos, rot, scale} (MATH.obj3dFromConfig). */
function fromConfig(obj, cfg) {
	obj.position.fromArray(cfg.pos || [0, 0, 0]);
	obj.scale.fromArray(cfg.scale || [1, 1, 1]);
	obj.quaternion.set(0, 0, 0, 1);
	const rot = cfg.rot || [0, 0, 0];
	obj.rotateX(rot[0]);
	obj.rotateY(rot[1]);
	obj.rotateZ(rot[2]);
	return obj;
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

/**
 * Footprints of a site's buildings: [{id, building, cx, cz, hx, hz, angle, y}] - centre (world), half extents along
 * the building's own x / z, its yaw, and its base height. fetchData(id) returns a document's data (cached by the
 * caller); baseHeightAt(x, z) the base terrain height.
 */
async function siteFootprints(siteId, fetchData, baseHeightAt) {
	const site = await fetchData(siteId);
	const out = [];
	for (const entryId of site.buildings || []) {
		const entry = await fetchData(entryId);
		const b = fromConfig(new Object3D(), entry);
		b.position.add(tmpV.fromArray(site.pos));
		const onGround = (entry.pos || [0, 0, 0])[1] === 0;
		const y = onGround ? baseHeightAt(b.position.x, b.position.z) : b.position.y;
		const inv = b.quaternion.clone().invert();
		let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
		const building = await fetchData(entry.entry_id);
		for (const structId of building.structures || []) {
			const sEntry = await fetchData(structId);
			const s = inherit(fromConfig(new Object3D(), sEntry), b);
			const structure = await fetchData(sEntry.entry_id);
			for (const shapeId of structure.shapes || []) {
				const shEntry = await fetchData(shapeId);
				const sh = inherit(fromConfig(new Object3D(), shEntry), s);
				// The 8 corners of the shape box, in the building's frame.
				for (const cx of [-0.5, 0.5]) for (const cy of [-0.5, 0.5]) for (const cz of [-0.5, 0.5]) {
					tmpV.set(cx * sh.scale.x, cy * sh.scale.y, cz * sh.scale.z).applyQuaternion(sh.quaternion).add(sh.position);
					tmpV.sub(b.position).applyQuaternion(inv);
					if (tmpV.x < minX) minX = tmpV.x; if (tmpV.x > maxX) maxX = tmpV.x;
					if (tmpV.z < minZ) minZ = tmpV.z; if (tmpV.z > maxZ) maxZ = tmpV.z;
				}
			}
		}
		if (minX > maxX) continue; // no shapes
		const centre = new Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2).applyQuaternion(b.quaternion).add(b.position);
		const fwd = new Vector3(1, 0, 0).applyQuaternion(b.quaternion);
		out.push({
			id: entryId, building: entry.entry_id,
			cx: centre.x, cz: centre.z, hx: (maxX - minX) / 2, hz: (maxZ - minZ) / 2,
			angle: Math.atan2(fwd.z, fwd.x), y,
		});
	}
	return { id: siteId, label: site.label || siteId, pos: site.pos, buildings: out };
}

/** Distance (m) from a world point to a pad rectangle grown by `grow` (0 inside). */
function padDistance(p, x, z, grow) {
	const c = Math.cos(p.angle), s = Math.sin(p.angle);
	const dx = x - p.cx, dz = z - p.cz;
	const lx = dx * c + dz * s, lz = -dx * s + dz * c; // into the building frame
	const ox = Math.max(0, Math.abs(lx) - (p.hx + grow)), oz = Math.max(0, Math.abs(lz) - (p.hz + grow));
	return Math.hypot(ox, oz);
}

/** World corners of a pad grown by `grow` (for drawing). */
function padCorners(p, grow = 0) {
	const c = Math.cos(p.angle), s = Math.sin(p.angle);
	return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
		const lx = u * (p.hx + grow), lz = v * (p.hz + grow);
		return [p.cx + lx * c - lz * s, p.cz + lx * s + lz * c];
	});
}

/** World AABB of a pad grown by `grow`. */
function padRect(p, grow) {
	const cs = padCorners(p, grow);
	return {
		minX: Math.min(...cs.map((q) => q[0])), maxX: Math.max(...cs.map((q) => q[0])),
		minZ: Math.min(...cs.map((q) => q[1])), maxZ: Math.max(...cs.map((q) => q[1])),
	};
}

/** World rect a site entry's pads affect. */
function siteFootprint(cfg, pads, spacing) {
	let r = null;
	const grow = (cfg.margin || 0) + spacing + (cfg.grade ? cfg.bank : 0);
	for (const p of pads) {
		const q = padRect(p, grow);
		r = r ? { minX: Math.min(r.minX, q.minX), minZ: Math.min(r.minZ, q.minZ), maxX: Math.max(r.maxX, q.maxX), maxZ: Math.max(r.maxZ, q.maxZ) } : q;
	}
	return r;
}

/** Pave a site's pads into ground map bytes (blue channel) in the texel region. */
function paveSite(cfg, pads, data, side, texel, x0, z0, x1, z1, origin = 0) {
	const margin = cfg.margin || 0;
	for (const p of pads) {
		const r = padRect(p, margin);
		const gx0 = Math.max(x0, 0, Math.floor((r.minX - origin) / texel)), gx1 = Math.min(x1, side - 1, Math.ceil((r.maxX - origin) / texel));
		const gz0 = Math.max(z0, 0, Math.floor((r.minZ - origin) / texel)), gz1 = Math.min(z1, side - 1, Math.ceil((r.maxZ - origin) / texel));
		for (let z = gz0; z <= gz1; z++) {
			for (let x = gx0; x <= gx1; x++) {
				// Texel centres sit at origin + (i + 0.5) * texel.
				if (padDistance(p, origin + (x + 0.5) * texel, origin + (z + 0.5) * texel, margin) === 0) data[(z * side + x) * 4 + 2] = cfg.paved;
			}
		}
	}
}

/** Level the ground under a site's pads to each building's base height (stored heights: world - offset). */
function gradeSite(cfg, pads, heights, side, spacing, offset, maxStored, x0, z0, x1, z1) {
	if (!cfg.grade) return;
	const grow = (cfg.margin || 0) + spacing * 0.5;
	const bank = Math.max(1e-3, cfg.bank);
	for (const p of pads) {
		const r = padRect(p, grow + bank);
		const gx0 = Math.max(x0, 0, Math.floor(r.minX / spacing)), gx1 = Math.min(x1, side - 1, Math.ceil(r.maxX / spacing));
		const gz0 = Math.max(z0, 0, Math.floor(r.minZ / spacing)), gz1 = Math.min(z1, side - 1, Math.ceil(r.maxZ / spacing));
		const target = Math.min(maxStored, Math.max(0, p.y - offset));
		for (let z = gz0; z <= gz1; z++) {
			for (let x = gx0; x <= gx1; x++) {
				const d = padDistance(p, x * spacing, z * spacing, grow);
				if (d > bank) continue;
				const t = d / bank;
				const w = d === 0 ? 1 : 1 - t * t * (3 - 2 * t);
				const i = z * side + x;
				heights[i] += (target - heights[i]) * w;
			}
		}
	}
}

export { SITE_DEFAULTS, siteFootprints, siteFootprint, paveSite, gradeSite, padCorners, padDistance };
