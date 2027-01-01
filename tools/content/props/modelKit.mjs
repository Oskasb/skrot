// Builds models in metres from boxes and prisms, and fits each into the unit cube that the shapes of buildings are: the
// scale a shape is placed with is then its size, for the physics and the LODs too.

import { Euler } from '../../../libs/three/math/Euler.js';
import { Matrix4 } from '../../../libs/three/math/Matrix4.js';
import { Quaternion } from '../../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { tileUv } from './interiorAtlas.js';
import { CAPS, Mesh, SIDES } from './proxyMesh.mjs';

const FACES = { pz: SIDES[0], nz: SIDES[1], px: SIDES[2], nx: SIDES[3], py: CAPS[0], ny: CAPS[1] };
const AXIS = { x: 0, y: 1, z: 2 };

class Kit {
	constructor() {
		this.faces = [];
		this.move = new Matrix4();
	}

	/** What follows is placed there: [x, y, z], turned by [x, y, z] rad. */
	at(pos = [0, 0, 0], rot = [0, 0, 0]) {
		this.move.compose(new Vector3(...pos), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(1, 1, 1));
		return this;
	}

	face(corners, uvs) {
		const points = corners.map((c) => new Vector3(...c).applyMatrix4(this.move));
		const normal = points[1].clone().sub(points[0]).cross(points[2].clone().sub(points[0])).normalize();
		this.faces.push({ points, uvs, normal });
	}

	/**
	 * A box. tiles: a tile for all its sides, or {all, sides, px, nx, py, ny, pz, nz}: a tile, [tile, part], or null for
	 * a side that is never seen. repeat: {side: [across, up]} how often the tile is on it.
	 */
	box([x, y, z], [w, h, d], tiles, repeat = {}) {
		const spec = typeof tiles === 'string' ? { all: tiles } : tiles;
		const size = [w, h, d], centre = [x, y, z];
		for (const [key, { n, right, up = [0, 1, 0] }] of Object.entries(FACES)) {
			const tile = key in spec ? spec[key] : !key.endsWith('y') && 'sides' in spec ? spec.sides : spec.all;
			if (!tile) continue;
			const [u0, v0, u1, v1] = Array.isArray(tile) ? tileUv(...tile) : tileUv(tile);
			const [across, upwards] = repeat[key] || [1, 1];
			const corner = (a, b) => n.map((v, k) => centre[k] + size[k] * (v * 0.5 + right[k] * (a - 0.5) + up[k] * (b - 0.5)));
			for (let i = 0; i < across; i++) for (let j = 0; j < upwards; j++) {
				const a0 = i / across, a1 = (i + 1) / across, b0 = j / upwards, b1 = (j + 1) / upwards;
				this.face([corner(a0, b0), corner(a1, b0), corner(a1, b1), corner(a0, b1)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
			}
		}
		return this;
	}

	/** A prism over a convex outline along an axis, from `from` to `to`; the outline in the other two axes: [[x, z], ...] for y. */
	prism(outline, from, to, { side, cap = side, top = cap, bottom = cap, axis = 'y' }) {
		const k = AXIS[axis], [i, j] = [0, 1, 2].filter((n) => n !== k);
		const point = ([a, b], along) => { const p = []; p[i] = a; p[j] = b; p[k] = along; return p; };
		const area = outline.reduce((s, [a, b], n) => { const [c, d] = outline[(n + 1) % outline.length]; return s + a * d - c * b; }, 0);
		const ring = area > 0 === (k !== 1) ? outline : [...outline].reverse();
		const as = ring.map((p) => p[0]), bs = ring.map((p) => p[1]);
		const span = [Math.min(...as), Math.max(...as), Math.min(...bs), Math.max(...bs)];
		const flat = (tile) => { const [u0, v0, u1, v1] = tileUv(tile); return ([a, b]) => [u0 + (u1 - u0) * (a - span[0]) / (span[1] - span[0]), v0 + (v1 - v0) * (b - span[2]) / (span[3] - span[2])]; };
		if (top) this.face(ring.map((p) => point(p, to)), ring.map(flat(top)));
		if (bottom) { const back = [...ring].reverse(); this.face(back.map((p) => point(p, from)), back.map(flat(bottom))); }
		if (side) {
			const [u0, v0, u1, v1] = tileUv(side);
			ring.forEach((p, n) => {
				const q = ring[(n + 1) % ring.length];
				this.face([point(p, from), point(q, from), point(q, to), point(p, to)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
			});
		}
		return this;
	}

	/** An upright prism of n sides around a point, a pole for small ones. */
	pole([x, z], radius, from, to, tile, n = 6) {
		return this.prism(Array.from({ length: n }, (_, i) => [x + radius * Math.cos((i + 0.5) / n * 2 * Math.PI), z + radius * Math.sin((i + 0.5) / n * 2 * Math.PI)]), from, to, { side: tile });
	}

	/** {mesh, size, centre}: the model in a unit cube, what scales it to metres, and where its middle is. hull: corners of its collider. */
	build(hull = null) {
		const min = new Vector3(Infinity, Infinity, Infinity), max = min.clone().negate();
		for (const { points } of this.faces) for (const p of points) { min.min(p); max.max(p); }
		const size = max.clone().sub(min), centre = max.clone().add(min).multiplyScalar(0.5);
		const fit = (p) => p.clone().sub(centre).divide(size).toArray();
		const mesh = new Mesh();
		for (const { points, uvs, normal } of this.faces) {
			const first = mesh.position.length / 3;
			points.forEach((p, i) => {
				mesh.position.push(...fit(p));
				// The batch turns normals by the inverse of the scale it is drawn with.
				mesh.normal.push(...normal.clone().multiply(size).normalize().toArray());
				mesh.uv.push(...uvs[i]);
			});
			for (let i = 2; i < points.length; i++) mesh.index.push(first, first + i - 1, first + i);
		}
		return { mesh, size: size.toArray(), centre: centre.toArray(), hull: hull && hull.map((c) => fit(new Vector3(...c))) };
	}
}

/** The part of a convex outline where a * x + b * y <= c. */
function clip(outline, a, b, c) {
	const out = [];
	outline.forEach((p, i) => {
		const q = outline[(i + 1) % outline.length];
		const dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
		if (dp <= 0) out.push(p);
		if (dp * dq < 0) out.push([p[0] + (q[0] - p[0]) * dp / (dp - dq), p[1] + (q[1] - p[1]) * dp / (dp - dq)]);
	});
	return out;
}

/** A regular octagon with sides facing along the axes, that far from its middle. */
const octagon = (apothem) => Array.from({ length: 8 }, (_, i) => {
	const a = (i + 0.5) * Math.PI / 4, r = apothem / Math.cos(Math.PI / 8);
	return [r * Math.cos(a), r * Math.sin(a)];
});

export { Kit, clip, octagon };
