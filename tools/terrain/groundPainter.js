// Ground painting: the terrain's ground map (an RGBA image, 2 texels per height texel) controls what grows and how the
// ground looks. One channel is painted at a time, toward a target value (0..255).
//
//   R  biome         shader: value < 128 texture rows 0-2, 128..254 rows 3-5, 255 rows 6-8;
//                    plants: plant list floor(v / 255 * 1.8), i.e. 0 below 142, 1 from 142
//   G  vegetation    shader: ground tile floor(v / 255 * 7.92) (0..7); plants: list index floor(v / 255 * 7.9)
//                    (plants grow at every level where the ground is not paved or steep); forests: a forest
//                    section where v > 51 (0.2), trees only where v > 127 (0.5)
//   B  paved         shader: paved tile floor(v / 255 * 7.92), 0 = natural ground; any value >= 3 (0.01) keeps
//                    plants away
//
// The brush has its own shape, in ground texels: size (1 = the single texel under the cursor), round or square,
// a hard core (the fraction of the extent at full weight, falling off smoothly to the rim), flow (how far each
// 1/60 s step moves toward the value; 100% sets it) and noise (breaks the weight up with a pattern that stays put
// for the whole stroke). A stroke keeps the original bytes of the texels it touched, for undo; values are eased in
// float per texel so low flow still moves 8-bit values.

const TEXTURE_REFRESH_S = 0.4;

const LAYERS = {
	biome: { channel: 0, label: 'Biome', css: '#d9a441' },
	vegetation: { channel: 1, label: 'Vegetation', css: '#4caf50' },
	paved: { channel: 2, label: 'Paved', css: '#5b8def' },
};

/** What a value of a layer means to the game. */
function describeValue(layer, v) {
	const f = v / 255;
	if (layer === 'biome') {
		const rows = v === 255 ? '6–8' : v >= 128 ? '3–5' : '0–2';
		return `ground texture rows ${rows} · plant list ${Math.floor(f * 1.8)}`;
	}
	if (layer === 'vegetation') {
		const parts = [`ground tile ${Math.floor(f * 8 * 0.99)}`, `plant list ${Math.floor(f * 7.9)}`];
		parts.push(f > 0.5 ? 'forest trees' : f > 0.2 ? 'forest area, trees need > 127' : 'no forest (> 51)');
		return parts.join(' · ');
	}
	const tile = Math.floor(f * 8 * 0.99);
	return tile === 0 ? (f >= 0.01 ? 'natural ground texture, plants blocked' : 'natural ground, plants allowed') : `paved tile ${tile} · plants blocked`;
}

/** A stable pseudo-random number in [0, 1) per texel and stroke. */
function hash01(x, z, seed) {
	let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + seed) >>> 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
	h = (h ^ (h >>> 16)) >>> 0;
	return h / 4294967296;
}

class GroundPainter {
	constructor(ground) {
		this.ground = ground; // getTerrainEditAccess().ground
		this.layer = 'vegetation';
		this.value = 200;
		this.size = 24; // texels across
		this.shape = 'round'; // 'round' | 'square'
		this.core = 0.5; // 0..1 of the extent at full weight
		this.flow = 0.15; // 0..1 per 1/60 s step
		this.noise = 0; // 0..1
		this.stroke = null;
		this.dirty = false;
	}

	get channel() {
		return LAYERS[this.layer].channel;
	}

	/** Channel value (0..255) at a world point, or null outside the map. */
	sample(point, layer = this.layer) {
		const { data, side, texelSize } = this.ground;
		const o = this.ground.origin || 0;
		const x = Math.floor((point.x - o) / texelSize), z = Math.floor((point.z - o) / texelSize);
		if (x < 0 || z < 0 || x >= side || z >= side) return null;
		return data[(z * side + x) * 4 + LAYERS[layer].channel];
	}

	/** World-space extent of the brush (half its size), for drawing the cursor. */
	get worldRadius() {
		return Math.max(0.5, this.size / 2) * this.ground.texelSize;
	}

	beginStroke() {
		this.stroke = {
			seed: (Math.random() * 0xffffffff) >>> 0, // noise pattern for this stroke
			original: new Map(), // byte index -> value before the stroke
			eased: new Map(), // byte index -> float value during the stroke
			minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity,
			sinceTexture: 0,
		};
	}

	apply(point, dt) {
		const s = this.stroke;
		if (!s) return;
		const { data, side, texelSize } = this.ground;
		const o = this.ground.origin || 0; // texel i covers [o + i * size, o + (i + 1) * size]
		const cx = (point.x - o) / texelSize, cz = (point.z - o) / texelSize;
		const half = this.size / 2;
		let x0, x1, z0, z1;
		if (this.size <= 1) {
			x0 = x1 = Math.floor(cx);
			z0 = z1 = Math.floor(cz);
		} else {
			x0 = Math.floor(cx - half); x1 = Math.ceil(cx + half);
			z0 = Math.floor(cz - half); z1 = Math.ceil(cz + half);
		}
		x0 = Math.max(0, x0); z0 = Math.max(0, z0); x1 = Math.min(side - 1, x1); z1 = Math.min(side - 1, z1);
		if (x1 < x0 || z1 < z0) return;
		const inner = Math.min(0.999, this.core);
		const square = this.shape === 'square';
		const channel = this.channel;
		const target = this.value;
		// Flow is per 1/60 s step, so the result does not depend on the frame rate.
		const step = this.flow >= 1 ? 1 : 1 - Math.pow(1 - this.flow, dt * 60);
		for (let z = z0; z <= z1; z++) {
			for (let x = x0; x <= x1; x++) {
				let w = 1;
				if (this.size > 1) {
					const dx = Math.abs(x + 0.5 - cx), dz = Math.abs(z + 0.5 - cz);
					const d = (square ? Math.max(dx, dz) : Math.hypot(dx, dz)) / half;
					if (d > 1) continue;
					const t = d <= inner ? 0 : (d - inner) / (1 - inner);
					w = 1 - t * t * (3 - 2 * t);
				}
				if (this.noise > 0) w *= 1 - this.noise * hash01(x, z, s.seed);
				if (w <= 0) continue;
				const i = (z * side + x) * 4 + channel;
				if (!s.original.has(i)) s.original.set(i, data[i]);
				let v = s.eased.has(i) ? s.eased.get(i) : data[i];
				v += (target - v) * Math.min(1, step * w);
				s.eased.set(i, v);
				data[i] = Math.round(v);
			}
		}
		s.minX = Math.min(s.minX, x0); s.minZ = Math.min(s.minZ, z0);
		s.maxX = Math.max(s.maxX, x1); s.maxZ = Math.max(s.maxZ, z1);
		s.sinceTexture += dt;
		const upload = s.sinceTexture >= TEXTURE_REFRESH_S;
		if (upload) s.sinceTexture = 0;
		this.ground.commit(x0, z0, x1, z1, upload);
		this.dirty = true;
	}

	/** Ends the stroke; returns it for the undo history (null if nothing changed). */
	endStroke() {
		const s = this.stroke;
		this.stroke = null;
		if (!s || s.original.size === 0) return null;
		s.eased = null;
		this.ground.commit(s.minX, s.minZ, s.maxX, s.maxZ, true);
		return s;
	}

	/** Swap a stroke's stored bytes with the current ones (undo and redo). */
	swap(s) {
		const data = this.ground.data;
		for (const [i, v] of s.original) {
			const current = data[i];
			data[i] = v;
			s.original.set(i, current);
		}
		this.ground.commit(s.minX, s.minZ, s.maxX, s.maxZ, true);
		this.dirty = true;
	}
}

export { GroundPainter, LAYERS, describeValue };
