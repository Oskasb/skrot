// Surfaces: axis-aligned paved areas laid on the ground map's texel grid (runways, aprons), and the road type presets.
//
// Runway details are pixel art in the ground map's blue channel, so a surface is a rectangle of ground texels
// [x0..x1] x [z0..z1] along the bitmap axes; a runway runs along its longer side. The patterns follow the hand-made
// runway in terrainmap_w01_20 (the values below are the ones it uses; the shader picks the paved tile with
// floor(v / 255 * 7.92) and samples the map with linear filtering, so the exact values shape how thick a white line
// renders):
//
//   shoulders        SHOULDER on both long sides (outside the rectangle)
//   overrun pads     chevrons pointing at the threshold, inside the rectangle at each end (`overrun` texels)
//   each end         a blank row, threshold bars (13 rows), 2 blank rows, the designator (3 x 7 glyphs, read by a
//                    pilot landing over that end), then touchdown bars
//   body             edge lines one texel inside each long side, a dashed centre line
//
// Ends: index 0 is the end at the lower coordinate (-Z or -X), index 1 the higher one (+Z or +X). Designators,
// overrun lengths and end heights are per end. With -Z as north, the default designators are 18 / 36 (runway along
// Z) and 09 / 27 (along X).

const ASPHALT = 202;
const SHOULDER = 172;
const LINE = 232;
const EDGE = 233;
const DIGIT = 243;
const CHEVRON = 247;
const CHEVRON_FLANK = 193;
const SHOULDER_PAVED = 10; // natural look, plants kept away

const THRESHOLD_ROWS = 13;
const DASH = 5; // centre line dash and gap (texels)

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
	overrun: [0, 0], shoulder: 3, grade: true, bank: 40, heights: [0, 0],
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
 * The surface's pattern in a local frame: W across x L along, `get(a, s)` with s = 0 at end 1 (+Z / +X) and a from
 * the left of a pilot landing over end 1. Returns {W, L, data: Uint8Array(W * L)} (0 = leave the map as it is).
 */
function surfacePattern(surface) {
	const axis = surfaceAxis(surface);
	const W = axis === 'z' ? surface.x1 - surface.x0 + 1 : surface.z1 - surface.z0 + 1;
	const L = axis === 'z' ? surface.z1 - surface.z0 + 1 : surface.x1 - surface.x0 + 1;
	const data = new Uint8Array(W * L).fill(ASPHALT);
	const set = (a, s, v) => { if (a >= 0 && a < W && s >= 0 && s < L) data[s * W + a] = v; };
	if (surface.type !== 'runway') {
		if (surface.edgeLines && W > 2 && L > 2) {
			for (let a = 0; a < W; a++) { set(a, 0, EDGE); set(a, L - 1, EDGE); }
			for (let s = 0; s < L; s++) { set(0, s, EDGE); set(W - 1, s, EDGE); }
		}
		return { W, L, data };
	}
	const c = (W - 1) / 2;
	const overrun = [surface.overrun?.[0] || 0, surface.overrun?.[1] || 0];
	const names = designatorsOf(surface);
	// Write as seen from end e: (a, s) from that end's frame; end 0 is end 1's frame turned half a turn.
	const put = (e, a, s, v) => (e === 1 ? set(a, s, v) : set(W - 1 - a, L - 1 - s, v));
	const bodyStart = [0, 0]; // first body row from each end (after pad, threshold, designator)
	for (const e of [1, 0]) {
		const P = Math.max(0, Math.min(L, overrun[e]));
		// Overrun pad: chevrons, apex toward the runway.
		const half = Math.floor(W / 2);
		const period = half + 3;
		for (let s = 0; s < P; s++) {
			const d = P - 1 - s; // 0 next to the threshold
			if (d === 0) continue;
			const k = (d - 1) % period;
			for (let a = 0; a < W; a++) {
				const dc = Math.round(Math.abs(a - c));
				if (k <= half && dc === k) put(e, a, s, CHEVRON);
				else if (dc === k + 2 || dc === k - 2) put(e, a, s, CHEVRON_FLANK);
			}
		}
		let s0 = P + 1; // a blank row at the runway end
		if (surface.thresholds && W >= 7) {
			for (let s = s0; s < s0 + THRESHOLD_ROWS; s++) {
				for (let a = 2; a <= W - 3; a += 2) if (Math.abs(a - c) > 1.5) put(e, a, s, LINE);
			}
			s0 += THRESHOLD_ROWS + 2;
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
			s0 += 7 + 3;
		}
		bodyStart[e] = s0;
		if (surface.touchdown && W >= 13) {
			for (let i = 0; i < 3; i++) {
				const s = s0 + 4 + i * 10;
				if (s >= L / 2) break;
				for (let a = 3; a <= 5; a++) { put(e, a, s, LINE); put(e, W - 1 - a, s, LINE); }
			}
		}
	}
	// Body: between the two ends' markings.
	const from = bodyStart[1], to = L - 1 - bodyStart[0];
	for (let s = from; s <= to; s++) {
		if (surface.edgeLines && W >= 5) { set(1, s, EDGE); set(W - 2, s, EDGE); }
		if (surface.centerline && Math.floor((s - from) / DASH) % 2 === 0) {
			set(Math.floor(c), s, LINE);
			if (W % 2 === 0) set(Math.ceil(c), s, LINE);
		}
	}
	return { W, L, data };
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
	const { W, L, data: pat } = surfacePattern(surface);
	const inRegion = (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1 && x >= 0 && z >= 0 && x < side && z < side;
	for (let s = 0; s < L; s++) {
		for (let a = 0; a < W; a++) {
			const [x, z] = texelOf(surface, axis, a, s);
			if (inRegion(x, z)) data[(z * side + x) * 4 + 2] = pat[s * W + a];
		}
	}
	// Shoulders: dark asphalt along the long sides of a runway, all round an apron.
	const sh = Math.max(0, Math.round(surface.shoulder || 0));
	if (!sh) return;
	const runway = surface.type === 'runway';
	for (let z = surface.z0 - sh; z <= surface.z1 + sh; z++) {
		for (let x = surface.x0 - sh; x <= surface.x1 + sh; x++) {
			const inside = x >= surface.x0 && x <= surface.x1 && z >= surface.z0 && z <= surface.z1;
			if (inside || !inRegion(x, z)) continue;
			if (runway) {
				const alongOutside = axis === 'z' ? z < surface.z0 || z > surface.z1 : x < surface.x0 || x > surface.x1;
				if (alongOutside) continue;
			}
			data[(z * side + x) * 4 + 2] = SHOULDER;
		}
	}
}

/** World rect of a surface's texels (plus `grow` metres). */
function surfaceRect(surface, texel, grow = 0) {
	return {
		minX: surface.x0 * texel - grow, minZ: surface.z0 * texel - grow,
		maxX: (surface.x1 + 1) * texel + grow, maxZ: (surface.z1 + 1) * texel + grow,
	};
}

/** World rect a surface affects. */
function surfaceFootprint(surface, texel, spacing) {
	return surfaceRect(surface, texel, (surface.shoulder || 0) * texel + spacing + (surface.grade ? surface.bank : 0));
}

/** Level a surface into stored heights (world - offset): a plane between the end heights, banked into the terrain. */
function gradeSurface(surface, heights, side, spacing, texel, offset, maxStored, x0, z0, x1, z1) {
	if (!surface.grade) return;
	const flat = surfaceRect(surface, texel, (surface.shoulder || 0) * texel + spacing * 0.5);
	const bank = Math.max(1e-3, surface.bank);
	const axis = surfaceAxis(surface);
	const [h0, h1] = surface.heights;
	const a0 = axis === 'z' ? flat.minZ : flat.minX, a1 = axis === 'z' ? flat.maxZ : flat.maxX;
	const gx0 = Math.max(x0, Math.floor((flat.minX - bank) / spacing)), gx1 = Math.min(x1, Math.ceil((flat.maxX + bank) / spacing));
	const gz0 = Math.max(z0, Math.floor((flat.minZ - bank) / spacing)), gz1 = Math.min(z1, Math.ceil((flat.maxZ + bank) / spacing));
	for (let z = gz0; z <= gz1; z++) {
		const wz = z * spacing;
		for (let x = gx0; x <= gx1; x++) {
			const wx = x * spacing;
			const dx = Math.max(flat.minX - wx, 0, wx - flat.maxX), dz = Math.max(flat.minZ - wz, 0, wz - flat.maxZ);
			const d = Math.hypot(dx, dz);
			if (d > bank) continue;
			const t = d / bank;
			const w = d === 0 ? 1 : 1 - t * t * (3 - 2 * t);
			const along = Math.min(1, Math.max(0, ((axis === 'z' ? wz : wx) - a0) / Math.max(1e-3, a1 - a0)));
			const target = Math.min(maxStored, Math.max(0, h0 + (h1 - h0) * along - offset));
			const i = z * side + x;
			heights[i] += (target - heights[i]) * w;
		}
	}
}

export {
	ROAD_TYPES, SURFACE_TYPES, SURFACE_DEFAULTS, SHOULDER_PAVED, LINE as CENTERLINE,
	surfaceAxis, designatorsOf, endNames, surfacePattern, paveSurface, surfaceRect, surfaceFootprint, gradeSurface,
};
