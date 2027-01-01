// The shape of an atoll from a few design numbers: a reef ring round a lagoon, islets on the ring, passes through it, and
// the worn-down rock of the old volcano in the lagoon. Pure: heights and ground at a position, nothing is written.
//
// Positions are [x, z] in the terrain's frame (m), heights m above the sea. Angles are degrees from +x towards +z, so 90
// is the south side of the map. A place on the ring is (angle, across): across is metres from the middle of the ring,
// outwards positive.

const RAD = Math.PI / 180;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Signed difference of two angles in degrees, -180..180. */
const turn = (a, b) => ((a - b + 540) % 360 + 360) % 360 - 180;

function hash(x, z, seed) {
	let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1274126177)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise, 0..1, with features `size` metres wide. */
function noise(x, z, size, seed) {
	const fx = x / size, fz = z / size, ix = Math.floor(fx), iz = Math.floor(fz);
	const tx = smooth(0, 1, fx - ix), tz = smooth(0, 1, fz - iz);
	return mix(mix(hash(ix, iz, seed), hash(ix + 1, iz, seed), tx), mix(hash(ix, iz + 1, seed), hash(ix + 1, iz + 1, seed), tx), tz);
}

/** Several sizes of it, 0..1. */
function fractal(x, z, size, seed, octaves = 4) {
	let sum = 0, total = 0;
	for (let i = 0, a = 1; i < octaves; i++, a *= 0.5) {
		sum += noise(x, z, size / 2 ** i, seed + i * 17) * a;
		total += a;
	}
	return sum / total;
}

class AtollShape {
	constructor(design) {
		this.design = design;
	}

	/** Distance of the middle of the ring from the centre. */
	radius(angle) {
		const { radius, seed } = this.design;
		const a = angle * RAD;
		return radius * (1 + 0.075 * Math.cos(2 * a + 0.4) + 0.035 * Math.sin(3 * a + seed) + 0.012 * Math.sin(7 * a + 2 * seed));
	}

	/** Outward direction at an angle. */
	outward(angle) {
		return [Math.cos(angle * RAD), Math.sin(angle * RAD)];
	}

	place(angle, across) {
		const r = this.radius(angle) + across, [ux, uz] = this.outward(angle), { centre } = this.design;
		return [centre[0] + ux * r, centre[1] + uz * r];
	}

	ringOf(x, z) {
		const { centre } = this.design;
		const dx = x - centre[0], dz = z - centre[1];
		const angle = Math.atan2(dz, dx) / RAD;
		return { angle, across: Math.hypot(dx, dz) - this.radius(angle) };
	}

	/** How far (m) a place on the ring is inside an islet's shore; negative outside. */
	insideIslet(islet, angle, across, rough = 0) {
		const along = Math.abs(turn(angle, islet.angle)) / islet.half;
		const half = islet.width / 2;
		const offset = islet.offset || 0;
		if (along >= 1.3) return -1000;
		// Towards its ends it narrows and then runs out.
		const width = half * Math.sqrt(Math.max(0, 1 - along ** 3));
		const end = (1 - along) * islet.half * RAD * this.design.radius;
		return Math.min(width - Math.abs(across - offset), end) + rough;
	}

	/** Ground height at a position. */
	heightAt(x, z) {
		const d = this.design;
		const { angle, across } = this.ringOf(x, z);
		const wobble = (fractal(x, z, 420, d.seed) - 0.5) * 2;

		// The sea bed: a shallow flat on the ring, steep to the ocean, gentle to the lagoon.
		const reef = d.reef * (0.62 + 0.75 * fractal(x, z, 1500, d.seed + 41, 2)); // wide and narrow stretches
		const ring = across + wobble * 110;
		let y = -1.4 - fractal(x, z, 90, d.seed + 3) * 1.3;
		if (ring > d.reef / 2) y -= (d.seaDepth - 2) * smooth(0, 900, ring - d.reef / 2) ** 0.8;
		const lagoon = -ring - reef / 2;
		if (lagoon > 0) {
			const heads = smooth(0.66, 0.8, fractal(x, z, 260, d.seed + 5, 3)) * smooth(250, 600, lagoon); // coral heads
			const floor = -3 * smooth(0, 160, lagoon) - (d.lagoonDepth - 3) * smooth(130, 1100, lagoon) - 1;
			y = mix(y + floor, -1.8, heads);
		}
		for (const pass of d.passes) {
			const from = Math.abs(turn(angle, pass.angle)) * RAD * d.radius + wobble * 30;
			const channel = 1 - smooth(pass.width * 0.3, pass.width * 0.75, from);
			if (channel > 0 && lagoon < 500) y = Math.min(y, mix(y, -pass.depth, channel * (1 - smooth(150, 500, lagoon))));
		}

		const coves = (fractal(x, z, 620, d.seed + 47, 3) - 0.5) * 2;
		for (const islet of d.islets) {
			const inside = this.insideIslet(islet, angle, across, (coves * 0.34 + wobble * 0.12) * islet.width * (islet.rough ?? 1));
			if (inside < -90) continue;
			const dunes = (fractal(x, z, 130, d.seed + 9, 3) - 0.5) * 2.4 * smooth(50, 120, inside);
			// A long beach, then up to the plateau. 0 is the waterline.
			const rise = inside < 0 ? inside * 0.045 : mix(0, 2.4, smooth(0, 55, inside) * 0.5 + clamp01(inside / 55) * 0.5) + (islet.height - 2.4) * smooth(35, 130, inside);
			y = Math.max(y, rise + dunes);
		}
		y = Math.max(y, this.rockHeight(x, z));
		for (const flat of d.flats) {
			const outside = Math.hypot(Math.max(flat.minX - x, 0, x - flat.maxX), Math.max(flat.minZ - z, 0, z - flat.maxZ));
			y = mix(flat.y, y, smooth(0, flat.blend, outside));
		}
		return Math.max(-200, y);
	}

	rockHeight(x, z) {
		const { rock, seed } = this.design;
		const dx = x - rock.pos[0], dz = z - rock.pos[1];
		const reach = Math.hypot(dx * 0.86 + dz * 0.3, dz * 1.12 - dx * 0.1);
		if (reach > rock.radius * 2) return -1000;
		const edge = (fractal(x, z, 420, seed + 21) - 0.5) * rock.radius * 0.75;
		const t = 1 - (reach + edge) / rock.radius; // 1 in the middle, 0 at the waterline
		if (t < 0) return t * rock.radius * 0.05;
		const a = Math.atan2(dz, dx);
		const gullies = Math.abs(Math.sin(a * 3.5 + fractal(x, z, 200, seed + 25) * 2.5));
		const slope = smooth(0.42, 1, t) ** 1.15 * (0.78 + 0.22 * gullies);
		const foot = 2.4 * clamp01(t / 0.12) + 2.6 * smooth(0.1, 0.3, t); // a flat skirt to live on
		return foot + (rock.height - 5) * slope + (fractal(x, z, 60, seed + 27) - 0.5) * 9 * slope;
	}

	/** Ground map values [biome, vegetation, paved] at a position of a height; clearings: [{pos, radius}]. */
	groundAt(x, z, y, clearings) {
		const { seed, rock, flats } = this.design;
		if (y < 1.5) return [0, 0, 0];
		const patches = fractal(x, z, 150, seed + 31), grain = noise(x, z, 9, seed + 37);
		const edge = y + (patches - 0.5) * 2.4 + (grain - 0.5) * 0.8;
		let green = 0;
		if (edge > 2.3) green = 36 + 34 * smooth(2.3, 4, edge);             // tufts in the sand
		if (edge > 3.7) green = 95 + 30 * smooth(3.7, 4.6, edge);           // scrub
		const glade = fractal(x, z, 210, seed + 53, 2);
		if (glade > 0.66 && y < 12) green = glade > 0.72 ? 0 : 50;           // sand between the trees
		if (edge > 4.3 && patches > 0.36 && glade < 0.6) green = 135 + 75 * patches;       // forest
		let biome = 0;
		const inland = Math.hypot(x - rock.pos[0], z - rock.pos[1]);
		if (inland < rock.radius * 1.2 && y > 14 + (grain - 0.5) * 5) {
			biome = 170;
			if (patches < (y > 40 ? 0.54 : 0.45)) green = 0;                                   // bare rock
		}
		let open = 0, mown = false;
		for (const c of clearings) open = Math.max(open, 1 - smooth(c.radius * 0.75, c.radius, Math.hypot(x - c.pos[0], z - c.pos[1]) + (patches - 0.5) * 50));
		for (const f of flats) {
			const outside = Math.hypot(Math.max(f.minX - x, 0, x - f.maxX), Math.max(f.minZ - z, 0, z - f.maxZ));
			open = Math.max(open, 1 - smooth(f.blend * 0.5, f.blend, outside));
			if (outside < f.blend * 0.75) mown = true;
		}
		if (open > 0.5 && green > 70) green = 44 + 50 * smooth(0.45, 0.7, patches);
		if (mown) green = Math.min(green, 48); // too little for palms (forest_palms ground): none along the runway
		return [biome, Math.round(green), 0];
	}

	/** The shore of an islet as an outline of whole metres. */
	isletOutline(islet, grow = 20) {
		const points = [];
		const offset = islet.offset || 0;
		const steps = 10;
		for (const side of [1, -1]) {
			for (let i = 0; i <= steps; i++) {
				const t = (i / steps * 2 - 1) * side;
				const width = islet.width / 2 * Math.sqrt(Math.max(0, 1 - Math.abs(t) ** 3)) + grow;
				points.push(this.place(islet.angle + t * islet.half, offset + width * side));
			}
		}
		return points.map((p) => p.map(Math.round));
	}
}

export { AtollShape, fractal, hash, smooth, turn };
