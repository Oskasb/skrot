// Surfaces: axis-aligned paved areas laid on the ground map's texel grid (runways, aprons), and the road type presets.
//
// Runway details are pixel art in the ground map's blue channel (a texel is 2.5 m on the main island, and a white line one
// texel wide shows about 1 m wide: with 18 texels a runway is the usual 45 m), so a surface is a rectangle of ground texels
// [x0..x1] x [z0..z1] along the bitmap axes; a runway runs along its longer side. The patterns follow
// real runways (the shader picks the paved tile with
// floor(v / 255 * 7.92) and samples the map with linear filtering, so the exact values shape how thick a white line
// renders):
//
//   shoulders        SHOULDER along both long sides of the runway proper (outside the rectangle, not beside pads);
//                    higher paved values already there (a joining taxiway) are kept
//   overrun pads     chevrons pointing at the threshold, inside the rectangle at each end (`overrun` texels, the
//                    first row next to the threshold blank); one texel wider than the runway on each side when it
//                    has shoulders (`padWiden` sets how far)
//   each end         a blank row, threshold bars (12 rows), 3 blank rows, the designator (3 x 7 glyphs, read by a
//                    pilot landing over that end), 5 blank rows; then touchdown markings 150, 300 and 450 m into the
//                    body (blocks, two stripes, one stripe; 9 rows each), nearer on a short runway
//   body             edge lines one texel inside each long side (with `edgeLinesAtEnds`, also through the end
//                    markings from the 5th threshold row), a centre line dashed 12 on / 8 off
//   crossings        ranges along the runway ([first, last] texel along its axis) left as the map has them, so a
//                    crossing runway or taxiway keeps its markings through the intersection
//
// Ends: index 0 is the end at the lower coordinate (-Z or -X), index 1 the higher one (+Z or +X). Designators and
// overrun lengths are per end.
//
// Terrain under a surface (`grade`): smoothed like a smoothing brush, not flattened. Inside the surface (and its
// shoulders) the base terrain is blended toward a blurred copy of itself (box blur of `smooth` metres, applied
// twice), by `strength`; over `bank` metres beyond, the blend fades out with a smoothstep. With -Z as north, the default designators are 18 / 36 (runway along
// Z) and 09 / 27 (along X).

import { lineValue } from './roads.js';

const ASPHALT = 202;
const SHOULDER = 172;
const LINE = 232;
const EDGE = 233;
const DIGIT = 243;
const SHOULDER_PAVED = 10; // natural look, plants kept away

const THRESHOLD_ROWS = 12;
const DASH_ON = 12, DASH_OFF = 8; // centre line (texels)
const TOUCHDOWN = [{ at: 60, stripes: 3 }, { at: 120, stripes: 2 }, { at: 180, stripes: 1 }]; // rows into the body
const TOUCHDOWN_ROWS = 9;
const CHEVRON_PERIOD = 12; // rows from one chevron to the next

const ROAD_TYPES = [
	{ id: 'asphalt', label: 'Asphalt road', paved: ASPHALT, centerline: false },
	{ id: 'taxiway', label: 'Taxiway (centre line)', paved: ASPHALT, centerline: true },
	{ id: 'stones', label: 'Stone road', paved: 110, centerline: false },
	{ id: 'cobbles', label: 'Cobbles', paved: 75, centerline: false },
	{ id: 'gravel', label: 'Gravel', paved: 140, centerline: false },
	{ id: 'dirt', label: 'Dirt track', paved: 40, centerline: false },
];

const SURFACE_TYPES = {
	runway: { label: 'Runway', shoulder: 3 },
	apron: { label: 'Apron', shoulder: 0 },
};

const SURFACE_DEFAULTS = {
	type: 'runway', name: '', designators: ['', ''], thresholds: true, centerline: true, edgeLines: true, touchdown: true,
	overrun: [0, 0], shoulder: 3, grade: true, smooth: 60, strength: 1, bank: 40,
};

// 3 x 7 glyphs, top row first ('#' = white).
const GLYPHS = {
	0: ['###', '#.#', '#.#', '#.#', '#.#', '#.#', '###'],
	1: ['.#.', '##.', '.#.', '.#.', '.#.', '.#.', '###'],
	2: ['###', '#.#', '..#', '.##', '##.', '#..', '###'],
	3: ['###', '..#', '..#', '.##', '..#', '..#', '###'],
	4: ['#.#', '#.#', '#.#', '###', '..#', '..#', '..#'],
	5: ['###', '#..', '#..', '###', '..#', '..#', '###'],
	6: ['###', '#..', '#..', '###', '#.#', '#.#', '###'],
	7: ['###', '..#', '..#', '.#.', '.#.', '.#.', '.#.'],
	8: ['###', '#.#', '#.#', '###', '#.#', '#.#', '###'],
	9: ['###', '#.#', '#.#', '###', '..#', '..#', '###'],
	L: ['#..', '#..', '#..', '#..', '#..', '#..', '###'],
	R: ['##.', '#.#', '#.#', '##.', '#.#', '#.#', '#.#'],
	C: ['###', '#..', '#..', '#..', '#..', '#..', '###'],
};

/** The runway's long axis: 'z' or 'x'. */
function surfaceAxis(s) {
	return s.x1 - s.x0 > s.z1 - s.z0 ? 'x' : 'z';
}

/** Designators painted at each end (the set ones, or the defaults for the axis). */
function designatorsOf(s) {
	const auto = surfaceAxis(s) === 'z' ? ['18', '36'] : ['09', '27'];
	return [0, 1].map((e) => (s.designators && s.designators[e]) || auto[e]);
}

/** Names of the ends for the editor. */
function endNames(s) {
	return surfaceAxis(s) === 'z' ? ['-Z end', '+Z end'] : ['-X end', '+X end'];
}

/**
 * The surface's pattern in a local frame: across a = -M..W-1+M (the runway is 0..W-1; M beside it are the widened pads)
 * and along s = 0..L-1 from end 1 (+Z / +X), a counted from the left of a pilot landing over end 1.
 * Returns {W, L, M, P: [pad rows at end 0, at end 1], get(a, s)} (0 = leave the map as it is).
 */
function surfacePattern(surface) {
	const axis = surfaceAxis(surface);
	const W = axis === 'z' ? surface.x1 - surface.x0 + 1 : surface.z1 - surface.z0 + 1;
	const L = axis === 'z' ? surface.z1 - surface.z0 + 1 : surface.x1 - surface.x0 + 1;
	const runway = surface.type === 'runway';
	// Pads reach into the shoulders: padWiden texels each side (default 1 when the runway has shoulders).
	const M = runway ? Math.max(0, Math.round(surface.padWiden ?? ((surface.shoulder || 0) > 0 ? 1 : 0))) : 0;
	const S = W + 2 * M; // row stride
	const data = new Uint8Array(S * L);
	for (let r = 0; r < L; r++) data.fill(ASPHALT, r * S + M, r * S + M + W);
	const inside = (a, s) => a >= -M && a < W + M && s >= 0 && s < L;
	const set = (a, s, v) => { if (inside(a, s)) data[s * S + a + M] = v; };
	const get = (a, s) => (inside(a, s) ? data[s * S + a + M] : 0);
	const P = [0, 0];
	if (!runway) {
		if (surface.edgeLines && W > 2 && L > 2) {
			for (let a = 0; a < W; a++) { set(a, 0, EDGE); set(a, L - 1, EDGE); }
			for (let s = 0; s < L; s++) { set(0, s, EDGE); set(W - 1, s, EDGE); }
		}
		return { W, L, M, P, get };
	}
	const c = (W - 1) / 2;
	const names = designatorsOf(surface);
	// Write as seen from end e: (a, s) in that end's frame; end 0's frame is end 1's turned half a turn.
	const put = (e, a, s, v) => (e === 1 ? set(a, s, v) : set(W - 1 - a, L - 1 - s, v));
	const mirrored = (e, a, s, v) => { put(e, a, s, v); put(e, W - 1 - a, s, v); };
	// Threshold bars: two texels wide with one between, from 2 inside the edge to beside the centre line.
	const barCols = [];
	for (let a = 2; a < c - 1; a++) if ((a - 2) % 3 < 2) barCols.push(a);
	const bodyStart = [0, 0];
	for (const e of [1, 0]) {
		const pad = Math.max(0, Math.min(L, (surface.overrun && surface.overrun[e]) || 0));
		P[e] = pad;
		// Overrun pad: chevrons at 45 degrees, apex toward the runway.
		for (let s = 0; s < pad; s++) {
			const d = pad - 1 - s; // 0 next to the threshold: blank
			for (let a = -M; a < W + M; a++) {
				// Rows behind the apex of the nearest chevron that this column has reached.
				const behind = d - 1 - Math.abs(a - c);
				const nearest = Math.max(0, Math.round(behind / CHEVRON_PERIOD)) * CHEVRON_PERIOD;
				put(e, a, s, (d > 0 && lineValue(Math.abs(behind - nearest) * Math.SQRT1_2, ASPHALT)) || ASPHALT);
			}
		}
		let s0 = pad + 1; // a blank row at the runway end
		const endStart = s0;
		const thresholds = surface.thresholds && barCols.length > 0;
		if (thresholds) {
			for (let s = s0; s < s0 + THRESHOLD_ROWS; s++) for (const a of barCols) mirrored(e, a, s, LINE);
			s0 += THRESHOLD_ROWS + 3;
		}
		const text = names[e].toUpperCase().split('').filter((ch) => GLYPHS[ch]);
		const textW = text.length * 4 - 1;
		if (text.length && textW <= W - 2) {
			const a0 = Math.round((W - textW) / 2);
			text.forEach((ch, i) => {
				GLYPHS[ch].forEach((row, gy) => {
					for (let gx = 0; gx < 3; gx++) if (row[gx] === '#') put(e, a0 + i * 4 + gx, s0 + 6 - gy, DIGIT);
				});
			});
			s0 += 7;
		}
		s0 += 5;
		bodyStart[e] = s0;
		// Edge lines through the end markings (from the 5th threshold row).
		if (surface.edgeLines && surface.edgeLinesAtEnds && W >= 5) {
			for (let s = endStart + (thresholds ? 4 : 0); s < s0; s++) mirrored(e, 1, s, EDGE);
		}
		if (surface.touchdown && W >= 13) {
			// Stripes of two texels, the inner ones a fifth of the width from the centre line; the first mark is solid.
			const inner = Math.floor(c - W / 10) - 1;
			for (const mark of TOUCHDOWN) {
				const from = s0 + Math.round(mark.at * Math.min(1, L / 800)); // 800 rows: 2 km
				if (from + TOUCHDOWN_ROWS > L / 2) break;
				for (let s = from; s < from + TOUCHDOWN_ROWS; s++) {
					if (mark.stripes === 3) {
						for (let a = inner - 3; a <= inner; a++) if (a > 2) mirrored(e, a, s, LINE);
						continue;
					}
					for (let k = 0; k < mark.stripes; k++) for (const a of [inner - k * 3, inner - k * 3 - 1]) if (a > 2) mirrored(e, a, s, LINE);
				}
			}
		}
	}
	// Body: between the two ends' markings.
	const from = bodyStart[1], to = L - 1 - bodyStart[0];
	for (let s = from; s <= to; s++) {
		if (surface.edgeLines && W >= 5) { set(1, s, EDGE); set(W - 2, s, EDGE); }
		// Dashes counted from the nearer end. With an even width the line lies half a texel beside the middle: two would
		// make it three times as wide.
		const k = (s < L / 2 ? s - from : to - s) - DASH_OFF / 2;
		if (surface.centerline && k >= 0 && k % (DASH_ON + DASH_OFF) < DASH_ON) set(Math.floor(c), s, LINE);
	}
	return { W, L, M, P, get };
}

/** Ground texel of local pattern coordinates (a across, s along from end 1). */
function texelOf(surface, axis, a, s) {
	// End 1 of a Z runway is +Z: a pilot landing over it heads -Z with +X on the right.
	// End 1 of an X runway is +X: heading -X, the right is -Z.
	return axis === 'z' ? [surface.x0 + a, surface.z1 - s] : [surface.x1 - s, surface.z1 - a];
}

/** Pave a surface into ground map bytes (blue channel) inside the texel region. */
function paveSurface(surface, data, side, x0, z0, x1, z1) {
	const axis = surfaceAxis(surface);
	const { W, L, M, P, get } = surfacePattern(surface);
	// Crossings: texels whose coordinate along the runway falls in one of them are left alone.
	const crossings = surface.type === 'runway' && Array.isArray(surface.crossings) ? surface.crossings : [];
	const crossed = (x, z) => {
		const along = axis === 'z' ? z : x;
		return crossings.some((r) => along >= Math.min(r[0], r[1]) && along <= Math.max(r[0], r[1]));
	};
	const write = (x, z, v, keepHigher = false) => {
		if (crossings.length && crossed(x, z)) return;
		if (keepHigher && x >= 0 && z >= 0 && x < side && z < side && data[(z * side + x) * 4 + 2] > v) return;
		if (x >= x0 && x <= x1 && z >= z0 && z <= z1 && x >= 0 && z >= 0 && x < side && z < side) data[(z * side + x) * 4 + 2] = v;
	};
	for (let s = 0; s < L; s++) {
		for (let a = -M; a < W + M; a++) {
			const v = get(a, s);
			if (!v) continue;
			const [x, z] = texelOf(surface, axis, a, s);
			write(x, z, v);
		}
	}
	const sh = Math.max(0, Math.round(surface.shoulder || 0));
	if (!sh) return;
	if (surface.type === 'runway') {
		// Along the runway proper; the pads have none (their first column reaches into the shoulder).
		for (let s = P[1]; s < L - P[0]; s++) {
			for (let k = 1; k <= sh; k++) {
				for (const a of [-k, W - 1 + k]) {
					if (get(a, s)) continue;
					const [x, z] = texelOf(surface, axis, a, s);
					write(x, z, SHOULDER, true); // keep paving that joins (taxiways)
				}
			}
		}
		return;
	}
	for (let z = surface.z0 - sh; z <= surface.z1 + sh; z++) {
		for (let x = surface.x0 - sh; x <= surface.x1 + sh; x++) {
			if (x >= surface.x0 && x <= surface.x1 && z >= surface.z0 && z <= surface.z1) continue;
			write(x, z, SHOULDER, true);
		}
	}
}

/** World rect of a surface's texels (plus `grow` metres). */
function surfaceRect(surface, texel, grow = 0, origin = 0) {
	// Ground texel i covers [origin + i * texel, origin + (i + 1) * texel].
	return {
		minX: origin + surface.x0 * texel - grow, minZ: origin + surface.z0 * texel - grow,
		maxX: origin + (surface.x1 + 1) * texel + grow, maxZ: origin + (surface.z1 + 1) * texel + grow,
	};
}

/** World rect a surface affects. */
function surfaceFootprint(surface, texel, spacing, origin = 0) {
	return surfaceRect(surface, texel, (surface.shoulder || 0) * texel + spacing + (surface.grade ? surface.bank : 0), origin);
}

/** Blur (box of radius k texels, rows then columns) a w x h block. */
function boxBlur(src, w, h, k) {
	const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
	for (let z = 0; z < h; z++) {
		let sum = 0, n = 0;
		for (let x = -k; x < w; x++) {
			const add = x + k, sub = x - k - 1;
			if (add < w) { sum += src[z * w + add]; n++; }
			if (sub >= 0) { sum -= src[z * w + sub]; n--; }
			if (x >= 0) tmp[z * w + x] = sum / n;
		}
	}
	for (let x = 0; x < w; x++) {
		let sum = 0, n = 0;
		for (let z = -k; z < h; z++) {
			const add = z + k, sub = z - k - 1;
			if (add < h) { sum += tmp[add * w + x]; n++; }
			if (sub >= 0) { sum -= tmp[sub * w + x]; n--; }
			if (z >= 0) out[z * w + x] = sum / n;
		}
	}
	return out;
}

/**
 * Smooth the terrain under a surface into stored heights (world - offset): blend toward the blurred base terrain
 * (`base`, the same units), fully inside the surface and its shoulders, fading out over the bank.
 */
function gradeSurface(surface, heights, base, side, spacing, texel, maxStored, x0, z0, x1, z1, origin = 0) {
	if (!surface.grade) return;
	const strength = Math.max(0, Math.min(1, surface.strength ?? 1));
	if (strength === 0) return;
	const flat = surfaceRect(surface, texel, (surface.shoulder || 0) * texel + spacing * 0.5, origin);
	const bank = Math.max(1e-3, surface.bank);
	const k = Math.max(1, Math.round((surface.smooth ?? 60) / spacing));
	// Texels the blend reaches, inside the region.
	const gx0 = Math.max(x0, Math.floor((flat.minX - bank) / spacing)), gx1 = Math.min(x1, Math.ceil((flat.maxX + bank) / spacing));
	const gz0 = Math.max(z0, Math.floor((flat.minZ - bank) / spacing)), gz1 = Math.min(z1, Math.ceil((flat.maxZ + bank) / spacing));
	if (gx1 < gx0 || gz1 < gz0) return;
	// Blur the base over that area plus two blur radii (two passes), so the result does not depend on the region.
	const pad = 2 * k;
	const bx0 = Math.max(0, gx0 - pad), bx1 = Math.min(side - 1, gx1 + pad);
	const bz0 = Math.max(0, gz0 - pad), bz1 = Math.min(side - 1, gz1 + pad);
	const w = bx1 - bx0 + 1, h = bz1 - bz0 + 1;
	const block = new Float32Array(w * h);
	for (let z = 0; z < h; z++) block.set(base.subarray((bz0 + z) * side + bx0, (bz0 + z) * side + bx1 + 1), z * w);
	const smooth = boxBlur(boxBlur(block, w, h, k), w, h, k);
	for (let z = gz0; z <= gz1; z++) {
		const wz = z * spacing;
		for (let x = gx0; x <= gx1; x++) {
			const wx = x * spacing;
			const dx = Math.max(flat.minX - wx, 0, wx - flat.maxX), dz = Math.max(flat.minZ - wz, 0, wz - flat.maxZ);
			const d = Math.hypot(dx, dz);
			if (d > bank) continue;
			const t = d / bank;
			const wgt = (d === 0 ? 1 : 1 - t * t * (3 - 2 * t)) * strength;
			const target = Math.min(maxStored, Math.max(0, smooth[(z - bz0) * w + (x - bx0)]));
			const i = z * side + x;
			heights[i] += (target - heights[i]) * wgt;
		}
	}
}

export {
	ROAD_TYPES, SURFACE_TYPES, SURFACE_DEFAULTS, SHOULDER_PAVED,
	surfaceAxis, designatorsOf, endNames, surfacePattern, paveSurface, surfaceRect, surfaceFootprint, gradeSurface,
};
