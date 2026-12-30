// Terrain shaping brushes (raise, lower, flatten, smooth) on the loaded terrain's height grid.
//
// Heights are edited in the client's heightArray (stored heights: world - heightOffset) through ComputeTerrain's
// edit access; every frame of a stroke commits the touched rectangle to the GPU height buffer, the height texture
// (normals, AO, shoreline) is refreshed a few times a second and at the end of the stroke. Each stroke keeps the
// original values of the texels it touched, for undo.

import { Vector3 } from 'three';
import { terrainAt } from '../../client/js/3d/three/terrain/ComputeTerrain.js';

const TEXTURE_REFRESH_S = 0.25;

class TerrainBrush {
	constructor(access) {
		this.access = access; // getTerrainEditAccess()
		this.mode = 'raise';
		this.radius = 120; // m
		this.strength = 40; // m per second at the centre (raise / lower); flatten: blend rate
		this.hardness = 0.5; // 0 = smooth falloff, 1 = hard edge
		this.stroke = null;
		this.undoStack = [];
		this.redoStack = [];
		this.dirty = false; // unsaved edits
	}

	// ------------------------------------------------------------------------------------------ picking

	/** World height at (x, z), as the game sees it. */
	heightAt(x, z) {
		return terrainAt(tmpPos.set(x, 0, z));
	}

	/**
	 * Intersect a ray with the terrain: march along it, then bisect. Returns a Vector3 or null.
	 * The terrain has no CPU mesh (vertices come from the GPU height buffer), so the ray is tested against the
	 * same heights the game uses for collision queries (terrainAt).
	 */
	pick(origin, direction, maxDistance = 40000) {
		const size = (this.access.side - 1) * this.access.unitScale;
		let step = Math.max(2, this.access.unitScale * 0.5);
		let prevT = 0;
		let prevAbove = origin.y - this.heightAt(origin.x, origin.z);
		if (prevAbove < 0) return null; // camera below ground
		for (let t = step; t < maxDistance; t += step) {
			const x = origin.x + direction.x * t;
			const z = origin.z + direction.z * t;
			const y = origin.y + direction.y * t;
			if (x < 0 || z < 0 || x > size || z > size) {
				if (direction.y >= 0) return null;
				prevT = t;
				continue;
			}
			const above = y - this.heightAt(x, z);
			if (above <= 0) {
				let lo = prevT, hi = t;
				for (let k = 0; k < 20; k++) {
					const mid = (lo + hi) / 2;
					const my = origin.y + direction.y * mid;
					const mh = this.heightAt(origin.x + direction.x * mid, origin.z + direction.z * mid);
					if (my - mh > 0) lo = mid; else hi = mid;
				}
				return new Vector3(origin.x + direction.x * hi, origin.y + direction.y * hi, origin.z + direction.z * hi);
			}
			prevT = t;
			prevAbove = above;
			step = Math.min(this.access.unitScale * 4, Math.max(2, above * 0.25)); // larger steps high above ground
		}
		return null;
	}

	// ------------------------------------------------------------------------------------------ strokes

	beginStroke(point) {
		this.stroke = {
			original: new Map(), // texel index -> stored height before the stroke
			target: point.y - this.access.heightOffset, // flatten target (stored height)
			minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity,
			sinceTexture: 0,
		};
	}

	/** Apply the brush at a world point for dt seconds. */
	apply(point, dt) {
		const s = this.stroke;
		if (!s) return;
		const { heights, side, unitScale, maxStoredHeight } = this.access;
		const cx = point.x / unitScale;
		const cz = point.z / unitScale;
		const r = this.radius / unitScale;
		const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(side - 1, Math.ceil(cx + r));
		const z0 = Math.max(0, Math.floor(cz - r)), z1 = Math.min(side - 1, Math.ceil(cz + r));
		if (x1 < x0 || z1 < z0) return;
		const inner = Math.min(0.999, this.hardness);
		// Smooth reads neighbours from a copy of the area taken before this step, so the result does not depend on
		// the order texels are visited in.
		const smoothing = this.mode === 'smooth';
		// Box blur window: a quarter of the brush radius (1..8 texels), so smoothing works at the brush's own scale;
		// a stroke repeats it every frame. Separable (rows, then columns) over the snapshot.
		const K = Math.max(1, Math.min(8, Math.round(r * 0.25)));
		let blurred = null, sx0 = 0, sz0 = 0, sw = 0;
		if (smoothing) {
			sx0 = Math.max(0, x0 - K); sz0 = Math.max(0, z0 - K);
			const sx1 = Math.min(side - 1, x1 + K), sz1 = Math.min(side - 1, z1 + K);
			sw = sx1 - sx0 + 1;
			const sh = sz1 - sz0 + 1;
			const snapshot = new Float32Array(sw * sh);
			for (let z = sz0; z <= sz1; z++) snapshot.set(heights.subarray(z * side + sx0, z * side + sx1 + 1), (z - sz0) * sw);
			const rows = new Float32Array(sw * sh);
			for (let z = 0; z < sh; z++) {
				for (let x = 0; x < sw; x++) {
					let sum = 0, n = 0;
					for (let k = Math.max(0, x - K); k <= Math.min(sw - 1, x + K); k++) { sum += snapshot[z * sw + k]; n++; }
					rows[z * sw + x] = sum / n;
				}
			}
			blurred = new Float32Array(sw * sh);
			for (let x = 0; x < sw; x++) {
				for (let z = 0; z < sh; z++) {
					let sum = 0, n = 0;
					for (let k = Math.max(0, z - K); k <= Math.min(sh - 1, z + K); k++) { sum += rows[k * sw + x]; n++; }
					blurred[z * sw + x] = sum / n;
				}
			}
		}
		const neighbourAverage = (x, z) => blurred[(z - sz0) * sw + (x - sx0)];
		for (let z = z0; z <= z1; z++) {
			for (let x = x0; x <= x1; x++) {
				const d = Math.hypot(x - cx, z - cz) / r;
				if (d >= 1) continue;
				// Falloff: 1 inside the hard core, smoothstep to 0 at the rim.
				const t = d <= inner ? 0 : (d - inner) / (1 - inner);
				const w = 1 - t * t * (3 - 2 * t);
				const i = z * side + x;
				if (!s.original.has(i)) s.original.set(i, heights[i]);
				let h = heights[i];
				if (this.mode === 'raise') h += this.strength * dt * w;
				else if (this.mode === 'lower') h -= this.strength * dt * w;
				else if (this.mode === 'flatten') h += (s.target - h) * Math.min(1, this.strength * 0.05 * dt * w);
				else if (smoothing) h += (neighbourAverage(x, z) - h) * Math.min(1, this.strength * 0.05 * dt * w);
				heights[i] = Math.min(maxStoredHeight, Math.max(0, h));
			}
		}
		s.minX = Math.min(s.minX, x0); s.minZ = Math.min(s.minZ, z0);
		s.maxX = Math.max(s.maxX, x1); s.maxZ = Math.max(s.maxZ, z1);
		s.sinceTexture += dt;
		const uploadTexture = s.sinceTexture >= TEXTURE_REFRESH_S;
		if (uploadTexture) s.sinceTexture = 0;
		this.access.commit(x0, z0, x1, z1, uploadTexture);
		this.dirty = true;
	}

	endStroke() {
		const s = this.stroke;
		this.stroke = null;
		if (!s || s.original.size === 0) return;
		this.access.commit(s.minX, s.minZ, s.maxX, s.maxZ, true);
		this.undoStack.push(s);
		if (this.undoStack.length > 50) this.undoStack.shift();
		this.redoStack.length = 0;
	}

	/** Swap a stroke's stored values with the current ones (undo and redo are the same operation). */
	swap(s) {
		const heights = this.access.heights;
		for (const [i, h] of s.original) {
			const current = heights[i];
			heights[i] = h;
			s.original.set(i, current);
		}
		this.access.commit(s.minX, s.minZ, s.maxX, s.maxZ, true);
		this.dirty = true;
	}

	undo() {
		const s = this.undoStack.pop();
		if (!s) return false;
		this.swap(s);
		this.redoStack.push(s);
		return true;
	}

	redo() {
		const s = this.redoStack.pop();
		if (!s) return false;
		this.swap(s);
		this.undoStack.push(s);
		return true;
	}
}

const tmpPos = new Vector3();

export { TerrainBrush };
