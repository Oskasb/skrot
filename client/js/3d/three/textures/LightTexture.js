// A vehicle's lights texture, drawn on the GPU: lamps and cockpit screens (urn:skrot:visuals:LightTexture).
//
// A compute pass writes every texel of a StorageTexture, which replaces the atlas in the lights material:
//   - lamps: a lamp index map (built once from the lamp rectangles) gives each texel its lamp; the texel is the atlas
//     texel (the lamp lit) times that lamp's intensity. Texels outside every lamp are black.
//   - displays: each instrument draws sprites of the atlas into its screen, added together, times the screen's
//     intensity. The node graph is built from the data, so every instrument becomes straight shader code.
// Per frame only a few uniforms change (lamp intensities, flight values, screen intensities); the pass runs only when
// one of them did (screens with instruments change with every flight value).
//
// Texel rows: the pass works in atlas pixels (origin top left, y down) and reads and writes the same texel rows the
// atlas has on the GPU (rows flipped when the atlas was uploaded with flipY), so the drawn texture matches the mesh's
// UVs exactly like the atlas did.

import { DataTexture, LinearFilter, NearestFilter, RGBAFormat, StorageTexture, UnsignedByteType } from 'three';
import {
	Fn, If, clamp, cos, float, floor, int, instanceIndex, ivec2, max, min, mod, pow, round, select, sin, textureLoad,
	textureStore, uint, uniform, uniformArray, vec2, vec3, vec4, hash, log2
} from 'three/tsl';

const DEG = 180 / Math.PI;
export const LIGHT_TEXTURE_VALUES = ['pitch', 'roll', 'heading', 'altitude', 'speed', 'climb', 'aoa'];

function hexColor(hex) {
	const n = parseInt(hex.slice(1), 16);
	return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

class LightTexture {

	/**
	 * @param {object} config  the LightTexture document's data
	 * @param {Texture} atlas  the loaded atlas texture (image ready)
	 */
	constructor(config, atlas) {
		this.config = config;
		const size = config.size;
		this.size = size;
		this.flip = atlas.flipY === true;

		this.texture = new StorageTexture(size, size);
		this.texture.type = UnsignedByteType;
		this.texture.format = RGBAFormat;
		this.texture.minFilter = LinearFilter;
		this.texture.magFilter = LinearFilter;
		this.texture.generateMipmaps = false;
		this.texture.name = `light_texture:${config.id}`;

		// Lamps: index map (0 = no lamp) and intensities.
		this.lampIndex = new Map();
		config.lamps.forEach((lamp, i) => this.lampIndex.set(lamp.id, i + 1));
		this.intensities = new Array(config.lamps.length + 1).fill(0);
		this.lampUniform = uniformArray(this.intensities.slice(), 'float');
		this.indexMap = this.buildIndexMap(config.lamps);

		// Flight values and screen intensities.
		this.values = Object.fromEntries(LIGHT_TEXTURE_VALUES.map((k) => [k, uniform(0)]));
		this.time = uniform(0);
		this.displayIntensity = {};
		for (const d of config.displays || []) this.displayIntensity[d.id] = uniform(d.intensity ?? 0.7);

		this.dirty = true;
		this.hasScreens = (config.displays || []).some((d) => d.instruments.length || d.background);
		this.compute = this.buildCompute(atlas);
	}

	/** Lamp index per texel, in the atlas's GPU row order. Later lamps win where rectangles overlap. */
	buildIndexMap(lamps) {
		const size = this.size;
		const data = new Uint8Array(size * size * 4);
		lamps.forEach((lamp, i) => {
			const [x0, y0, w, h] = lamp.rect;
			for (let y = Math.max(0, Math.floor(y0)); y < Math.min(size, Math.ceil(y0 + h)); y++) {
				const row = this.flip ? size - 1 - y : y;
				for (let x = Math.max(0, Math.floor(x0)); x < Math.min(size, Math.ceil(x0 + w)); x++) {
					data[(row * size + x) * 4] = i + 1;
				}
			}
		});
		const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
		tex.magFilter = NearestFilter;
		tex.minFilter = NearestFilter;
		tex.generateMipmaps = false;
		tex.needsUpdate = true;
		return tex;
	}

	buildCompute(atlas) {
		const size = this.size, flip = this.flip, config = this.config;
		const v = this.values;

		const rowOf = (y) => (flip ? float(size - 1).sub(y) : y);
		const atlasAt = (x, y) => textureLoad(atlas, ivec2(int(clamp(x, 0, size - 1)), int(clamp(rowOf(y), 0, size - 1))));

		/** rgb (premultiplied by the atlas alpha) of sprite rect at a position relative to its top-left corner. */
		const sprite = (local, rect, ox = 0, oy = 0) => {
			const [rx, ry, rw, rh] = rect;
			const inside = local.x.greaterThanEqual(0).and(local.y.greaterThanEqual(0)).and(local.x.lessThan(rw)).and(local.y.lessThan(rh));
			const c = atlasAt(floor(clamp(local.x, 0, rw - 1)).add(float(rx).add(ox)), floor(clamp(local.y, 0, rh - 1)).add(float(ry).add(oy)));
			return select(inside, c.rgb.mul(c.a), vec3(0));
		};
		/** Sprite centred at a point (local = position relative to that point). */
		const spriteCentered = (local, rect, stretch = 1) => sprite(vec2(local.x.div(stretch).add(rect[2] / 2), local.y.add(rect[3] / 2)), rect);

		const rotate = (p, angle) => {
			const c = cos(angle), s = sin(angle);
			return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
		};

		/** A whole number drawn with glyphs: digit k of n at x = k * advance. */
		const number = (rel, value, glyphs, advance, maxDigits) => {
			const n = clamp(floor(log2(max(value, 1)).div(Math.log2(10)).add(1e-4)).add(1), 1, maxDigits);
			const k = floor(rel.x.div(advance));
			const digit = mod(floor(value.div(pow(10, n.sub(1).sub(k)))), 10);
			const local = vec2(rel.x.sub(k.mul(advance)), rel.y);
			const glyph = sprite(local, [glyphs.origin[0], glyphs.origin[1], glyphs.size[0], glyphs.size[1]], digit.mul(glyphs.step), 0);
			return select(k.greaterThanEqual(0).and(k.lessThan(n)), glyph, vec3(0));
		};

		const instrument = (inst, px) => {
			const value = v[inst.value].mul(inst.factor ?? 1);
			switch (inst.type) {
				case 'ruler': {
					const c = vec2(...inst.center);
					const arrowAt = c.add(vec2(inst.arrowX, value.mul(-inst.pixelsPerUnit)));
					return spriteCentered(px.sub(c), inst.scale).add(spriteCentered(px.sub(arrowAt), inst.arrow));
				}
				case 'rose': {
					const local = rotate(px.sub(vec2(...inst.center)), value.negate());
					return spriteCentered(local, inst.sprite);
				}
				case 'digits': {
					const shown = round(max(value, 0));
					const out = number(px.sub(vec2(...inst.at)), shown, inst.glyphs, inst.advance, inst.digits ?? 5);
					return inst.hideBelow !== undefined ? select(value.lessThan(inst.hideBelow), vec3(0), out) : out;
				}
				case 'tape': {
					const rel = px.sub(vec2(...inst.at));
					const degrees = value.mul(DEG);
					const offset = degrees.mul(inst.spacing / inst.degreesPerTick);
					const j = round(rel.x.add(offset).div(inst.spacing));
					const tickX = j.mul(inst.spacing).sub(offset);
					const [, , tw, th] = inst.tick;
					const tick = sprite(vec2(rel.x.sub(tickX).add(tw / 2), rel.y.add(th)), inst.tick);
					// Label: the tick's heading in tens of degrees, two digits, centred over the tick.
					const label = mod(mod(j.mul(inst.degreesPerTick), 360).add(360), 360).div(10);
					const gw = inst.advance + inst.glyphs.size[0];
					const labelTop = -th - (inst.labelGap ?? 1) - inst.glyphs.size[1];
					const lrel = vec2(rel.x.sub(tickX).add(gw / 2), rel.y.sub(labelTop));
					const tens = floor(label.div(10)), ones = mod(floor(label), 10);
					const g = inst.glyphs, rect = [g.origin[0], g.origin[1], g.size[0], g.size[1]];
					const lk = floor(lrel.x.div(inst.advance));
					const glyph = select(lk.equal(0), sprite(lrel, rect, tens.mul(g.step)),
						select(lk.equal(1), sprite(vec2(lrel.x.sub(inst.advance), lrel.y), rect, ones.mul(g.step)), vec3(0)));
					const visible = rel.x.abs().lessThanEqual(inst.width / 2);
					return select(visible, tick.add(glyph), vec3(0));
				}
				case 'ladder': {
					const c = vec2(...inst.center);
					const local = rotate(px.sub(c), v.roll);
					const pitchPx = value.mul(inst.pixelsPerRadian);
					const k = round(local.y.sub(pitchPx).div(inst.spacing));
					const rungY = pitchPx.add(k.mul(inst.spacing));
					const shown = rungY.abs().lessThanEqual(inst.spacing * inst.rungs / 2);
					const rungLocal = vec2(local.x, local.y.sub(rungY));
					const rung = select(k.equal(0), spriteCentered(rungLocal, inst.flat, inst.flatStretch ?? 1),
						select(k.lessThan(0), spriteCentered(rungLocal, inst.up), spriteCentered(rungLocal, inst.down)));
					let out = select(shown, rung, vec3(0));
					if (inst.ground) out = out.add(select(local.y.greaterThan(pitchPx), vec3(...hexColor(inst.ground.color)).mul(inst.ground.amount), vec3(0)));
					for (const m of inst.marks || []) out = out.add(spriteCentered(px.sub(c.add(vec2(...m.at))), m.sprite, m.stretch ?? 1));
					return out;
				}
				default:
					return vec3(0);
			}
		};

		const tex = this.texture, indexMap = this.indexMap, lamps = this.lampUniform, time = this.time;
		const displayIntensity = this.displayIntensity;

		return Fn(() => {
			const ix = int(instanceIndex.mod(uint(size)));
			const iy = int(instanceIndex.div(uint(size)));
			const px = vec2(float(ix).add(0.5), float(iy).add(0.5));
			const row = flip ? int(size - 1).sub(iy) : iy;

			// Lamps.
			const lamp = int(round(textureLoad(indexMap, ivec2(ix, row)).r.mul(255)));
			const base = textureLoad(atlas, ivec2(ix, row));
			const color = base.rgb.mul(lamps.element(lamp)).toVar();
			const alpha = select(lamp.greaterThan(0), base.a, float(0)).toVar();

			// Screens.
			for (const d of config.displays || []) {
				const [x0, y0, w, h] = d.rect;
				const inside = px.x.greaterThanEqual(x0).and(px.x.lessThan(x0 + w)).and(px.y.greaterThanEqual(y0)).and(px.y.lessThan(y0 + h));
				If(inside, () => {
					let content = vec3(0);
					if (d.background) {
						const b = d.background;
						const flicker = hash(float(ix).add(float(iy).mul(size)).add(time.mul(9137.0)));
						content = content.add(vec3(...hexColor(b.color)).mul(float(b.min).add(flicker.mul(b.max - b.min))));
					}
					for (const inst of d.instruments) content = content.add(instrument(inst, px));
					color.addAssign(content.mul(displayIntensity[d.id]));
					alpha.assign(max(alpha, 1));
				});
			}

			textureStore(tex, ivec2(ix, row), vec4(min(color, vec3(1)), alpha)).toWriteOnly();
		})().compute(size * size, [64]);
	}

	/** Lamp intensity 0..1 (or above, for a brighter lamp). Unknown ids are ignored. */
	setLamp(id, intensity) {
		const i = this.lampIndex.get(id);
		if (i === undefined) return;
		const value = Math.round(Math.max(0, intensity) * 100) / 100;
		if (this.intensities[i] === value) return;
		this.intensities[i] = value;
		this.lampUniform.array[i] = value;
		this.dirty = true;
	}

	getLamp(id) {
		const i = this.lampIndex.get(id);
		return i === undefined ? 0 : this.intensities[i];
	}

	setDisplayIntensity(id, value) {
		const u = this.displayIntensity[id];
		if (u && u.value !== value) { u.value = value; this.dirty = true; }
	}

	/** Flight values: {pitch, roll, heading, altitude, speed, climb, aoa} (radians, metres, m/s). */
	setValues(values) {
		for (const k of LIGHT_TEXTURE_VALUES) {
			if (values[k] !== undefined && this.values[k].value !== values[k]) { this.values[k].value = values[k]; this.dirty = true; }
		}
	}

	/** Runs the pass when something changed; with screens in sight, every frame. */
	update(renderer, time, screensInSight = true) {
		this.time.value = time % 1000;
		if (!this.dirty && !(this.hasScreens && screensInSight)) return;
		this.dirty = false;
		renderer.compute(this.compute);
	}

	dispose() {
		this.texture.dispose();
		this.indexMap.dispose();
		this.compute.dispose();
	}
}

export { LightTexture };
