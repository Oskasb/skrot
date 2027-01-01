// Roads: splines through control points, rasterised into the terrain on top of the base layers (terrainLayers.js).
//
// A road is a centripetal Catmull-Rom spline through its nodes ([x, y, z], y = road surface height). Applied to the
// terrain it
//   - paves the ground map: texels within half the width get the road's blue value (the paved tile); texels on the
//     shoulders that are natural ground get SHOULDER_PAVED (natural ground texture, plants kept away); with
//     `centerline` on, a white line along the centre (lineValue),
//   - grades the heights (when `grade` is on): texels within half the width (plus half a height texel, so the
//     triangles under the road are level) take the road height; over `bank` metres beyond that they blend back to
//     the base terrain with a smoothstep.
// Roads apply in list order, each on top of the result of the ones before.

const SAMPLE_STEP = 2; // m between spline samples
const SHOULDER_PAVED = 10; // blue value: natural ground texture, plants blocked (any value >= 3)

// A painted line in the ground map's blue channel. The shader filters the values between texels and shows the white tile
// from WHITE up, so a line as thin as a texel keeps one width in every direction only when the texels beside it share it:
// the value falls evenly with the distance from the line, past the paving's own value (or diagonals get wavy edges), and
// passes WHITE at LINE_HALF texels.
const WHITE = 225.4;            // 7 / 7.92 of 255: the white paved tile
const LINE_HALF = 0.62;         // texels: less would break the line up where it runs between two of them
const LINE_FALL = 35;           // per texel
const LINE_REACH = 1.5;         // texels

/** Blue value of a line at a distance (texels) from its middle, over paving `under`; 0 where the line does not reach. */
function lineValue(distance, under) {
	const v = WHITE + LINE_FALL * (LINE_HALF - distance);
	return distance < LINE_REACH && v > under - 6 ? Math.round(v) : 0;
}

const ROAD_DEFAULTS = { name: '', width: 8, shoulder: 4, paved: 100, grade: true, bank: 20 };

/** Spline samples of a road: [{x, y, z, seg}] (seg: index of the node the sample's span starts at). */
function sampleRoad(nodes, step = SAMPLE_STEP) {
	const n = nodes.length;
	if (n === 0) return [];
	if (n === 1) return [{ x: nodes[0][0], y: nodes[0][1], z: nodes[0][2], seg: 0 }];
	const out = [];
	const P = (i) => {
		if (i < 0) return mirror(nodes[0], nodes[1]);
		if (i >= n) return mirror(nodes[n - 1], nodes[n - 2]);
		return nodes[i];
	};
	for (let s = 0; s < n - 1; s++) {
		const p0 = P(s - 1), p1 = P(s), p2 = P(s + 1), p3 = P(s + 2);
		// Centripetal knots (alpha 0.5) from the plan distance, so the shape does not depend on the heights.
		const k = (a, b) => Math.max(1e-3, Math.sqrt(Math.hypot(b[0] - a[0], b[2] - a[2])));
		const t0 = 0, t1 = t0 + k(p0, p1), t2 = t1 + k(p1, p2), t3 = t2 + k(p2, p3);
		const len = Math.hypot(p2[0] - p1[0], p2[2] - p1[2]);
		const steps = Math.max(1, Math.ceil(len / step));
		for (let j = 0; j < steps; j++) {
			const t = t1 + ((t2 - t1) * j) / steps;
			out.push(catmull(p0, p1, p2, p3, t0, t1, t2, t3, t, s));
		}
	}
	const last = nodes[n - 1];
	out.push({ x: last[0], y: last[1], z: last[2], seg: n - 2 });
	return out;
}

function mirror(a, b) {
	return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
}

function catmull(p0, p1, p2, p3, t0, t1, t2, t3, t, seg) {
	const r = [0, 0, 0];
	for (let c = 0; c < 3; c++) {
		const a1 = ((t1 - t) * p0[c] + (t - t0) * p1[c]) / (t1 - t0);
		const a2 = ((t2 - t) * p1[c] + (t - t1) * p2[c]) / (t2 - t1);
		const a3 = ((t3 - t) * p2[c] + (t - t2) * p3[c]) / (t3 - t2);
		const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
		const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
		r[c] = ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
	}
	return { x: r[0], y: r[1], z: r[2], seg };
}

/** Plan bounds of a road's samples, grown by `reach` metres: {minX, minZ, maxX, maxZ} or null. */
function sampleBounds(samples, reach) {
	if (!samples.length) return null;
	let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
	for (const p of samples) {
		if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
		if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
	}
	return { minX: minX - reach, minZ: minZ - reach, maxX: maxX + reach, maxZ: maxZ + reach };
}

function unionRect(a, b) {
	if (!a) return b ? { ...b } : null;
	if (!b) return { ...a };
	return { minX: Math.min(a.minX, b.minX), minZ: Math.min(a.minZ, b.minZ), maxX: Math.max(a.maxX, b.maxX), maxZ: Math.max(a.maxZ, b.maxZ) };
}

/**
 * Visit the texels of a grid within `reach` of a road's centre line, inside the texel region [gx0..gx1] x [gz0..gz1].
 * Texel (x, z) sits at world ((x + offset) * spacing, (z + offset) * spacing). Calls visit(x, z, distance, roadY)
 * once per texel with the distance to the nearest point of the line and the road height there.
 */
function rasterize(samples, reach, spacing, offset, gx0, gz0, gx1, gz1, visit) {
	if (samples.length < 2) return;
	const b = sampleBounds(samples, reach);
	const ax0 = Math.max(gx0, Math.floor(b.minX / spacing - offset)), ax1 = Math.min(gx1, Math.ceil(b.maxX / spacing - offset));
	const az0 = Math.max(gz0, Math.floor(b.minZ / spacing - offset)), az1 = Math.min(gz1, Math.ceil(b.maxZ / spacing - offset));
	if (ax1 < ax0 || az1 < az0) return;
	const w = ax1 - ax0 + 1, h = az1 - az0 + 1;
	const dist = new Float32Array(w * h).fill(Infinity);
	const ys = new Float32Array(w * h);
	for (let k = 0; k < samples.length - 1; k++) {
		const a = samples[k], c = samples[k + 1];
		const sx0 = Math.max(ax0, Math.floor((Math.min(a.x, c.x) - reach) / spacing - offset));
		const sx1 = Math.min(ax1, Math.ceil((Math.max(a.x, c.x) + reach) / spacing - offset));
		const sz0 = Math.max(az0, Math.floor((Math.min(a.z, c.z) - reach) / spacing - offset));
		const sz1 = Math.min(az1, Math.ceil((Math.max(a.z, c.z) + reach) / spacing - offset));
		if (sx1 < sx0 || sz1 < sz0) continue;
		const dx = c.x - a.x, dz = c.z - a.z;
		const len2 = dx * dx + dz * dz;
		for (let z = sz0; z <= sz1; z++) {
			const wz = (z + offset) * spacing;
			for (let x = sx0; x <= sx1; x++) {
				const wx = (x + offset) * spacing;
				let t = len2 > 0 ? ((wx - a.x) * dx + (wz - a.z) * dz) / len2 : 0;
				t = t < 0 ? 0 : t > 1 ? 1 : t;
				const d = Math.hypot(wx - (a.x + dx * t), wz - (a.z + dz * t));
				const o = (z - az0) * w + (x - ax0);
				if (d < dist[o]) { dist[o] = d; ys[o] = a.y + (c.y - a.y) * t; }
			}
		}
	}
	for (let z = az0; z <= az1; z++) {
		for (let x = ax0; x <= ax1; x++) {
			const o = (z - az0) * w + (x - ax0);
			if (dist[o] <= reach) visit(x, z, dist[o], ys[o]);
		}
	}
}

/** How far a road reaches into each grid (m from the centre line). */
function roadReach(road, heightSpacing, groundTexel) {
	const heights = road.grade ? road.width / 2 + heightSpacing * 0.5 + road.bank : 0;
	const ground = Math.max(road.width / 2, groundTexel * 0.5) + road.shoulder;
	return { heights, ground, any: Math.max(heights, ground) };
}

/** Grade a road into stored heights (world - offset) in the texel region. */
function gradeHeights(road, samples, heights, side, spacing, offset, maxStored, x0, z0, x1, z1) {
	if (!road.grade) return;
	const core = road.width / 2 + spacing * 0.5;
	const bank = Math.max(1e-3, road.bank);
	rasterize(samples, core + road.bank, spacing, 0, x0, z0, x1, z1, (x, z, d, y) => {
		const i = z * side + x;
		let w = 1;
		if (d > core) {
			const t = (d - core) / bank;
			w = 1 - t * t * (3 - 2 * t);
		}
		const target = Math.min(maxStored, Math.max(0, y - offset));
		heights[i] += (target - heights[i]) * w;
	});
}

/** Pave a road into ground map bytes (blue channel) in the texel region. */
function paveGround(road, samples, data, side, texel, x0, z0, x1, z1, origin = 0) {
	const core = Math.max(road.width / 2, texel * 0.5);
	// Texel centres sit at origin + (i + 0.5) * texel.
	rasterize(samples, core + road.shoulder, texel, 0.5 + origin / texel, x0, z0, x1, z1, (x, z, d) => {
		const i = (z * side + x) * 4 + 2;
		if (d <= core) data[i] = (road.centerline && lineValue(d / texel, road.paved)) || road.paved;
		else if (data[i] < 3) data[i] = SHOULDER_PAVED;
	});
}

export { ROAD_DEFAULTS, SHOULDER_PAVED, lineValue, sampleRoad, sampleBounds, unionRect, rasterize, roadReach, gradeHeights, paveGround };
