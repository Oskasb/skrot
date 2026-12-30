// Ground painting: the terrain's ground map (an RGBA image, 2 texels per height texel) controls what grows and how the
// ground looks. One channel is painted at a time, toward a target value (0..255).
//
//   R  biome         shader: value < 128 texture rows 0-2, 128..254 rows 3-5, 255 rows 6-8;
//                    plants: plant list floor(v / 255 * 1.8), i.e. 0 below 142, 1 from 142
//   G  vegetation    shader: ground tile floor(v / 255 * 7.92) (0..7); plants: list index floor(v / 255 * 7.9);
//                    forests: area where v > 51 (0.2), trees and plants only where v > 127 (0.5)
//   B  paved         shader: paved tile floor(v / 255 * 7.92), 0 = natural ground; any value >= 3 (0.01) keeps
//                    plants away
//
// A stroke keeps the original bytes of the texels it touched, for undo; values are eased in float per texel so slow
// strengths still move 8-bit values.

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
		parts.push(f > 0.5 ? 'trees and plants' : f > 0.2 ? 'forest area, no trees or plants yet (> 127)' : 'no forest (> 51)');
		return parts.join(' · ');
	}
	const tile = Math.floor(f * 8 * 0.99);
	return tile === 0 ? (f >= 0.01 ? 'natural ground texture, plants blocked' : 'natural ground, plants allowed') : `paved tile ${tile} · plants blocked`;
}

class GroundPainter {
	constructor(ground) {
		this.ground = ground; // getTerrainEditAccess().ground
		this.layer = 'vegetation';
		this.value = 200;
		this.radius = 120;
		this.strength = 40;
		this.hardness = 0.5;
		this.stroke = null;
		this.dirty = false;
	}

	get channel() {
		return LAYERS[this.layer].channel;
	}

	/** Channel value (0..255) at a world point, or null outside the map. */
	sample(point, layer = this.layer) {
		const { data, side, texelSize } = this.ground;
		const x = Math.floor(point.x / texelSize), z = Math.floor(point.z / texelSize);
		if (x < 0 || z < 0 || x >= side || z >= side) return null;
		return data[(z * side + x) * 4 + LAYERS[layer].channel];
	}

	beginStroke() {
		this.stroke = {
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
		const cx = point.x / texelSize, cz = point.z / texelSize;
		const r = this.radius / texelSize;
		const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(side - 1, Math.ceil(cx + r));
		const z0 = Math.max(0, Math.floor(cz - r)), z1 = Math.min(side - 1, Math.ceil(cz + r));
		if (x1 < x0 || z1 < z0) return;
		const inner = Math.min(0.999, this.hardness);
		const channel = this.channel;
		const target = this.value;
		const rate = this.strength * 0.05 * dt;
		for (let z = z0; z <= z1; z++) {
			for (let x = x0; x <= x1; x++) {
				const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz) / r;
				if (d >= 1) continue;
				const t = d <= inner ? 0 : (d - inner) / (1 - inner);
				const w = 1 - t * t * (3 - 2 * t);
				const i = (z * side + x) * 4 + channel;
				if (!s.original.has(i)) s.original.set(i, data[i]);
				let v = s.eased.has(i) ? s.eased.get(i) : data[i];
				v += (target - v) * Math.min(1, rate * w);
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
