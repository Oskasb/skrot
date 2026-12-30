// Terrain layers: the hand-made terrain (base heights, base ground map) plus the roads, composed into the terrain
// the game loads.
//
// The base layers live in resources/ at the path of the runtime file they produce (resources/assets/terrain/
// heights_w01_20.r32 for data/assets/terrain/heights_w01_20.r32, the same for the ground map). Sculpt and Paint
// edit the base; every change recomposes the touched area: live = base, then the roads, the site pads and the
// surfaces (runways, aprons) on top. Saving writes the
// base files and the composed runtime files. Without base files yet, the runtime files are the base.
//
// The live arrays are ComputeTerrain's (heightArray, the ground map bytes); the brush and painter get proxy access
// objects whose arrays are the base and whose commit recomposes before committing to the GPU.
//
// Change tracking: the layers keep what each file holds on disk (the runtime heights and ground map as loaded, the
// base layers as loaded - or, without base files, the runtime ones) and the texel areas edits have touched since.
// changes() compares only those areas, so saving writes just the files that differ (and the editor can say which).

import { gradeHeights, paveGround, roadReach, sampleBounds, sampleRoad, unionRect } from './roads.js';
import { gradeSurface, paveSurface, surfaceFootprint } from './surfaces.js';
import { gradeSite, paveSite, siteFootprint } from './sites.js';

const HEIGHT_UPLOAD_S = 0.25;
const GROUND_UPLOAD_S = 0.4;

/** resources/ path of a runtime file under data/. */
function basePathFor(runtimePath) {
	return runtimePath.replace(/^\.?\/?data\//, 'resources/');
}

class TerrainLayers {
	constructor(access) {
		this.access = access;
		this.side = access.side;
		this.spacing = access.unitScale;
		this.offset = access.heightOffset;
		this.maxStored = access.maxStoredHeight;
		// Base heights in the live array's units (world - offset), and the world heights they came from, so
		// untouched texels save bit-exact.
		this.baseHeights = new Float32Array(access.heights);
		this.baseWorld = access.exportHeights();
		this.ground = access.ground;
		this.groundOrigin = (access.ground && access.ground.origin) || 0; // world x / z where ground texel 0 starts
		this.baseGround = this.ground ? new Uint8ClampedArray(this.ground.data) : null;
		this.hasBaseHeights = false; // a base height file was loaded from resources/
		this.hasBaseGround = false;
		this.roads = [];
		this.surfaces = []; // axis-aligned paved areas (runways, aprons), applied last
		this.sites = []; // pads beneath site buildings: [{cfg, pads}], applied after the roads
		this.samples = new Map(); // road -> spline samples (cached per road object)
		this.pending = null; // world rect to recompose
		this.heightUpload = { rect: null, clock: 0 };
		this.groundUpload = { rect: null, clock: 0 };
		// What the files hold on disk, and the texel areas touched since ({x0, z0, x1, z1} or null).
		this.disk = {
			heights: new Float32Array(access.heights),
			baseHeights: new Float32Array(this.baseHeights),
			ground: this.ground ? new Uint8ClampedArray(this.ground.data) : null,
			baseGround: this.ground ? new Uint8ClampedArray(this.baseGround) : null,
		};
		this.touched = { heights: null, baseHeights: null, ground: null, baseGround: null };
	}

	// ------------------------------------------------------------------------------------------ changes

	/** Note that texels [x0..x1] x [z0..z1] of a layer ('heights', 'baseHeights', 'ground', 'baseGround') may differ. */
	touch(kind, x0, z0, x1, z1) {
		const t = this.touched[kind];
		this.touched[kind] = t
			? { x0: Math.min(t.x0, x0), z0: Math.min(t.z0, z0), x1: Math.max(t.x1, x1), z1: Math.max(t.z1, z1) }
			: { x0, z0, x1, z1 };
	}

	/** The arrays a layer compares: [current, on disk, row length, 32-bit words per texel]. */
	layerArrays(kind) {
		if (kind === 'heights') return [this.access.heights, this.disk.heights, this.side];
		if (kind === 'baseHeights') return [this.baseHeights, this.disk.baseHeights, this.side];
		const live = kind === 'ground' ? this.ground.data : this.baseGround;
		const disk = this.disk[kind];
		return [new Uint32Array(live.buffer, live.byteOffset, live.length / 4), new Uint32Array(disk.buffer, disk.byteOffset, disk.length / 4), this.ground.side];
	}

	/** Whether a layer differs from its file (scanning only the touched area; a clean scan forgets the area). */
	differs(kind) {
		const t = this.touched[kind];
		if (!t || (kind.endsWith('round') && !this.ground)) return false;
		const [a, b, side] = this.layerArrays(kind);
		for (let z = Math.max(0, t.z0); z <= Math.min(side - 1, t.z1); z++) {
			for (let i = z * side + Math.max(0, t.x0), end = z * side + Math.min(side - 1, t.x1); i <= end; i++) {
				if (a[i] !== b[i]) return true;
			}
		}
		this.touched[kind] = null;
		return false;
	}

	/** Which files differ from disk: {heights, baseHeights, ground, baseGround}. */
	changes() {
		return { heights: this.differs('heights'), baseHeights: this.differs('baseHeights'), ground: this.differs('ground'), baseGround: this.differs('baseGround') };
	}

	/** A layer was written: what is on disk is now the current data. */
	markSaved(kind) {
		const [a, b] = this.layerArrays(kind);
		b.set(a);
		this.touched[kind] = null;
		if (kind === 'baseHeights') this.hasBaseHeights = true;
		if (kind === 'baseGround') this.hasBaseGround = true;
	}

	// ------------------------------------------------------------------------------------------ base files

	/** Use a base height file (Float32 world heights). */
	setBaseHeights(world) {
		if (world.length !== this.baseHeights.length) throw new Error(`base heights have ${world.length} samples, expected ${this.baseHeights.length}`);
		this.baseWorld = world;
		for (let i = 0; i < world.length; i++) this.baseHeights[i] = world[i] - this.offset;
		this.disk.baseHeights.set(this.baseHeights);
		this.hasBaseHeights = true;
	}

	/** Use a base ground map (RGBA bytes). */
	setBaseGround(bytes) {
		if (!this.baseGround || bytes.length !== this.baseGround.length) throw new Error('base ground map size does not match the ground map');
		this.baseGround.set(bytes);
		this.disk.baseGround.set(bytes);
		this.hasBaseGround = true;
	}

	/** Base heights as Float32 world heights (untouched texels exactly as loaded). */
	exportBaseHeights() {
		const out = new Float32Array(this.baseHeights.length);
		for (let i = 0; i < out.length; i++) {
			const loaded = this.baseWorld[i];
			out[i] = this.baseHeights[i] === Math.fround(loaded - this.offset) ? loaded : this.baseHeights[i] + this.offset;
		}
		return out;
	}

	/** Base ground map as a canvas (for PNG export). */
	baseGroundCanvas() {
		const side = this.ground.side;
		const canvas = document.createElement('canvas');
		canvas.width = side;
		canvas.height = side;
		canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(this.baseGround), side, side), 0, 0);
		return canvas;
	}

	/** Base terrain height (world m) at a world point, bilinear. */
	baseHeightAt(x, z) {
		const side = this.side;
		const fx = Math.min(side - 1.001, Math.max(0, x / this.spacing)), fz = Math.min(side - 1.001, Math.max(0, z / this.spacing));
		const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
		const h = this.baseHeights;
		const a = h[iz * side + ix], b = h[iz * side + ix + 1], c = h[(iz + 1) * side + ix], d = h[(iz + 1) * side + ix + 1];
		return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz + this.offset;
	}

	// ------------------------------------------------------------------------------------------ roads

	setRoads(roads) {
		this.roads = roads;
		this.samples.clear();
	}

	setSites(sites) {
		this.sites = sites;
	}

	/** World rect a site entry ({cfg, pads}) affects. */
	siteFootprint(site) {
		return siteFootprint(site.cfg, site.pads, this.spacing);
	}

	setSurfaces(surfaces) {
		this.surfaces = surfaces;
	}

	/** World rect a surface affects. */
	surfaceFootprint(surface) {
		return surfaceFootprint(surface, this.ground ? this.ground.texelSize : this.spacing / 2, this.spacing, this.groundOrigin);
	}

	samplesOf(road) {
		let s = this.samples.get(road);
		if (!s) { s = sampleRoad(road.nodes); this.samples.set(road, s); }
		return s;
	}

	/** Forget a road's cached samples (after its nodes changed). */
	changed(road) {
		this.samples.delete(road);
	}

	/** World rect a road affects (null for fewer than 2 nodes). */
	footprint(road) {
		const s = this.samplesOf(road);
		if (s.length < 2) return null;
		return sampleBounds(s, roadReach(road, this.spacing, this.ground ? this.ground.texelSize : this.spacing / 2).any + this.spacing);
	}

	footprintAll(roads = this.roads, surfaces = this.surfaces) {
		let r = null;
		for (const road of roads) r = unionRect(r, this.footprint(road));
		for (const s of surfaces) r = unionRect(r, this.surfaceFootprint(s));
		for (const s of this.sites) r = unionRect(r, this.siteFootprint(s));
		return r;
	}

	// ------------------------------------------------------------------------------------------ composing

	/** Mark a world rect for recomposing (done by update()). */
	invalidate(rect) {
		if (rect) this.pending = unionRect(this.pending, rect);
	}

	/** Recompose heights texels [x0..x1] x [z0..z1]: base, then the graded roads. */
	composeHeights(x0, z0, x1, z1) {
		const side = this.side, live = this.access.heights, base = this.baseHeights;
		x0 = Math.max(0, x0); z0 = Math.max(0, z0); x1 = Math.min(side - 1, x1); z1 = Math.min(side - 1, z1);
		if (x1 < x0 || z1 < z0) return;
		for (let z = z0; z <= z1; z++) live.set(base.subarray(z * side + x0, z * side + x1 + 1), z * side + x0);
		this.touch('heights', x0, z0, x1, z1);
		const rect = { minX: x0 * this.spacing, minZ: z0 * this.spacing, maxX: x1 * this.spacing, maxZ: z1 * this.spacing };
		for (const road of this.roads) {
			if (!road.grade || !overlaps(this.footprint(road), rect)) continue;
			gradeHeights(road, this.samplesOf(road), live, side, this.spacing, this.offset, this.maxStored, x0, z0, x1, z1);
		}
		for (const site of this.sites) {
			if (!site.cfg.grade || !overlaps(this.siteFootprint(site), rect)) continue;
			gradeSite(site.cfg, site.pads, live, side, this.spacing, this.offset, this.maxStored, x0, z0, x1, z1);
		}
		const texel = this.ground ? this.ground.texelSize : this.spacing / 2;
		for (const s of this.surfaces) {
			if (!s.grade || !overlaps(this.surfaceFootprint(s), rect)) continue;
			gradeSurface(s, live, base, side, this.spacing, texel, this.maxStored, x0, z0, x1, z1, this.groundOrigin);
		}
	}

	/** Recompose ground texels [x0..x1] x [z0..z1]: base, then the paved roads. */
	composeGround(x0, z0, x1, z1) {
		if (!this.ground) return;
		const side = this.ground.side, texel = this.ground.texelSize, live = this.ground.data, base = this.baseGround;
		x0 = Math.max(0, x0); z0 = Math.max(0, z0); x1 = Math.min(side - 1, x1); z1 = Math.min(side - 1, z1);
		if (x1 < x0 || z1 < z0) return;
		for (let z = z0; z <= z1; z++) live.set(base.subarray((z * side + x0) * 4, (z * side + x1 + 1) * 4), (z * side + x0) * 4);
		this.touch('ground', x0, z0, x1, z1);
		const o = this.groundOrigin;
		const rect = { minX: o + x0 * texel, minZ: o + z0 * texel, maxX: o + (x1 + 1) * texel, maxZ: o + (z1 + 1) * texel };
		for (const road of this.roads) {
			if (!overlaps(this.footprint(road), rect)) continue;
			paveGround(road, this.samplesOf(road), live, side, texel, x0, z0, x1, z1, o);
		}
		for (const site of this.sites) {
			if (!overlaps(this.siteFootprint(site), rect)) continue;
			paveSite(site.cfg, site.pads, live, side, texel, x0, z0, x1, z1, o);
		}
		for (const s of this.surfaces) {
			if (!overlaps(this.surfaceFootprint(s), rect)) continue;
			paveSurface(s, live, side, x0, z0, x1, z1);
		}
	}

	/** Texel rects of a world rect in both grids. */
	texelRects(rect) {
		const s = this.spacing;
		const h = [Math.floor(rect.minX / s), Math.floor(rect.minZ / s), Math.ceil(rect.maxX / s), Math.ceil(rect.maxZ / s)];
		const t = this.ground ? this.ground.texelSize : 1;
		const o = this.groundOrigin;
		const g = [Math.floor((rect.minX - o) / t), Math.floor((rect.minZ - o) / t), Math.ceil((rect.maxX - o) / t), Math.ceil((rect.maxZ - o) / t)];
		return { h, g };
	}

	/**
	 * Recompose what is pending and commit it. Texture uploads (the whole texture each) are throttled while editing;
	 * pass force to upload now (end of a drag, undo).
	 */
	update(dt, force = false) {
		if (this.pending) {
			const { h, g } = this.texelRects(this.pending);
			this.pending = null;
			this.composeHeights(...h);
			this.access.commit(h[0], h[1], h[2], h[3], false);
			this.heightUpload.rect = unionRect(this.heightUpload.rect, { minX: h[0], minZ: h[1], maxX: h[2], maxZ: h[3] });
			if (this.ground) {
				this.composeGround(...g);
				this.ground.commit(g[0], g[1], g[2], g[3], false);
				this.groundUpload.rect = unionRect(this.groundUpload.rect, { minX: g[0], minZ: g[1], maxX: g[2], maxZ: g[3] });
			}
		}
		this.heightUpload.clock += dt;
		this.groundUpload.clock += dt;
		const hu = this.heightUpload, gu = this.groundUpload;
		if (hu.rect && (force || hu.clock >= HEIGHT_UPLOAD_S)) {
			this.access.commit(hu.rect.minX, hu.rect.minZ, hu.rect.maxX, hu.rect.maxZ, true);
			hu.rect = null; hu.clock = 0;
		}
		if (gu.rect && (force || gu.clock >= GROUND_UPLOAD_S)) {
			this.ground.commit(gu.rect.minX, gu.rect.minZ, gu.rect.maxX, gu.rect.maxZ, true);
			gu.rect = null; gu.clock = 0;
		}
	}

	/** Recompose the whole terrain now. */
	composeAll() {
		this.composeHeights(0, 0, this.side - 1, this.side - 1);
		this.access.commit(0, 0, this.side - 1, this.side - 1, true);
		if (this.ground) {
			this.composeGround(0, 0, this.ground.side - 1, this.ground.side - 1);
			this.ground.commit(0, 0, this.ground.side - 1, this.ground.side - 1, true);
		}
	}

	// ------------------------------------------------------------------------------------------ tool access

	/** Edit access for the sculpt brush: the base heights; commits recompose the area first. */
	heightsAccess() {
		const layers = this;
		return {
			...this.access,
			heights: this.baseHeights,
			commit(x0, z0, x1, z1, uploadTexture) {
				layers.touch('baseHeights', Math.floor(x0), Math.floor(z0), Math.ceil(x1), Math.ceil(z1));
				layers.composeHeights(Math.floor(x0), Math.floor(z0), Math.ceil(x1), Math.ceil(z1));
				return layers.access.commit(x0, z0, x1, z1, uploadTexture);
			},
		};
	}

	/** Edit access for the ground painter: the base ground map; commits recompose the area first. */
	groundAccess() {
		if (!this.ground) return null;
		const layers = this;
		return {
			...this.ground,
			data: this.baseGround,
			commit(x0, z0, x1, z1, uploadTexture) {
				layers.touch('baseGround', Math.floor(x0), Math.floor(z0), Math.ceil(x1), Math.ceil(z1));
				layers.composeGround(Math.floor(x0), Math.floor(z0), Math.ceil(x1), Math.ceil(z1));
				return layers.ground.commit(x0, z0, x1, z1, uploadTexture);
			},
		};
	}
}

function overlaps(a, b) {
	return !!a && !!b && a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

export { TerrainLayers, basePathFor };
