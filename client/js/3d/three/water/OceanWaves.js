// Ocean waves and shading, driven by a world:Ocean document (data/schemas/world/Ocean.schema.json).
//
// The surface is a sum of up to MAX_WAVES Gerstner waves. Wave i has wavelength  wavelength * lengthFalloff^i  and
// amplitude  amplitude * amplitudeFalloff^i, travels at deep-water speed (omega = sqrt(g k), times speed) and runs at
// direction + spread * SPREAD[i], where SPREAD steps by the golden ratio and the phases by the golden angle. With a
// non-integer falloff no two waves share a period, so the sum never lines up into a repeating tile; on top of that
// low-frequency noise varies the amplitude over wave groups that drift slowly. Irregularity shifts each wave's phase by
// a slowly drifting noise field - a different mix of two noise fields per wave, scaled by its wavelength - so the
// waves line up differently from place to place and their crests do not form a regular lattice. Detail waves (shorter, more spread)
// only add to the normals, computed analytically, and fade out with distance.
//
// Water depth below sea level comes from the terrain height texture; it blends the shallow and deep colours and drives
// the shore foam. Crest foam forms where the waves are high.
//
// Optional texture layers (oceanTextureColor / oceanTextureSlope) repeat one tile of the ground atlas - the colour
// texture and normal map the ocean material loads - over the water: each is sampled twice, the second layer larger,
// turned and scrolling another way, and blended so the tile does not repeat visibly. A tile is repeated with fract(),
// so the samples use explicit gradients of the continuous coordinate (no mip seams at the repeat edges). The normal
// map also has a macro layer - the same tile at a much larger repeat size - that fades in with distance instead of out,
// so the surface keeps its shading from high up and far out.
//
// The same waves run on the CPU (oceanSurfaceHeight) for buoyancy: the shader reads the ocean's own time uniform, set
// from the game time each frame, and the wave groups use a JavaScript port of the MaterialX Perlin noise the shader
// uses, so floating bodies follow the visible surface.

import { Color, Vector2, Vector4 } from "../../../../../libs/three/Three.Core.js";
import {
    clamp, cos, dFdx, dFdy, float, fract, If, int, Loop, max, mix, mx_noise_float, sin, smoothstep, uniform, uniformArray, vec2, vec3,
} from "../../../../../libs/three/Three.TSL.js";
import {GROUND_TILES, GROUND_TILE_PAD} from "../terrain/GroundAtlas.js"; // the ground atlas the ocean samples (world:GroundAtlas)

const MAX_WAVES = 8;
const GRAVITY = 9.81;
const GOLDEN = 0.6180339887;
const GOLDEN_ANGLE = 2.3999632297;
// Direction offsets in [-1, 1], stepping by the golden ratio so they never repeat a pattern.
const SPREAD = Array.from({ length: MAX_WAVES }, (_, i) => ((i * GOLDEN) % 1) * 2 - 1);
const DETAIL_SPREAD = Array.from({ length: MAX_WAVES }, (_, i) => (((i + 0.5) * GOLDEN * 1.7) % 1) * 2 - 1);

// Fallback for a missing or partial world:Ocean doc: the values of ocean_default.json (a partial doc fills in from here).
const OCEAN_DEFAULTS = {
    colors: {deep: '#0c365a', shallow: '#2379a4', foam: '#a3d1e0'},
    depth: {shallow: 4.5, deep: 195},
    surface: {roughness: 0.21, metalness: 0.86},
    waves: {count: 4, amplitude: 1.05, wavelength: 145, lengthFalloff: 0.69, amplitudeFalloff: 0.68, direction: 45, spread: 73, speed: 0.95, steepness: 0.39, groupSize: 520, groupStrength: 0.83, irregularity: 0.83, irregularitySize: 270},
    detail: {count: 3, wavelength: 56, strength: 0.35, speed: 0.4, fadeDistance: 1110},
    foam: {shoreDepth: 6.8, shore: 0.52, crest: 0.55, crestHeight: 0.14, scale: 8, shoreSurge: 0.6, motion: 1},
    textures: {colorTile: [3, 7], colorScale: 60, colorStrength: 0.35, colorScrollSpeed: 0.4, colorScrollDirection: 20, normalTile: [3, 7], normalScale: 30, normalStrength: 0.8, normalScrollSpeed: 0.6, normalScrollDirection: 40, fadeDistance: 1500, normalMacroScale: 600, normalMacroStrength: 0.6, normalMacroFadeIn: 600},
};

// Irregularity: how each wave mixes the two noise fields (an angle per wave, stepping by a golden-angle multiple).
const WARP_MIX = Array.from({ length: MAX_WAVES }, (_, i) => i * GOLDEN_ANGLE * 1.3 + 0.4);
const WARP_OFFSET = [31.7, -17.3, 5.1]; // the second noise field: the first one, moved away

const LAYER2_SCALE = 2.618; // second texture layer: larger by the golden ratio squared ...
const LAYER2_TURN = 0.646; // ... turned 37 degrees ...
const LAYER2_SCROLL_TURN = 1.05; // ... and scrolling 60 degrees to the side, at 0.73 of the speed

const waveArray = () => uniformArray(Array.from({ length: MAX_WAVES }, () => new Vector4()), 'vec4');

/** The uniforms the ocean shader reads (one set per ocean), and the wave parameters the CPU waves read. */
function createOceanUniforms() {
    // Start values come from OCEAN_DEFAULTS (applyOceanParams below).
    const u = {
        time: uniform(0), // game time (s): set by the ocean each frame, read by the CPU waves too
        deep: uniform(new Color()), shallow: uniform(new Color()), foam: uniform(new Color()),
        depthShallow: uniform(0), depthDeep: uniform(0),
        roughness: uniform(0), metalness: uniform(0),
        waveCount: uniform(0), amplitude: uniform(0), wavelength: uniform(0), lengthFalloff: uniform(0), amplitudeFalloff: uniform(0),
        direction: uniform(0), spread: uniform(0), speed: uniform(0), steepness: uniform(0), groupSize: uniform(0), groupStrength: uniform(0),
        amplitudeSum: uniform(0),
        irregularity: uniform(0), irregularitySize: uniform(0),
        detailCount: uniform(0), detailWavelength: uniform(0), detailStrength: uniform(0), detailSpeed: uniform(0), detailFade: uniform(0),
        shoreDepth: uniform(0), shoreFoam: uniform(0), crestFoam: uniform(0), crestHeight: uniform(0), foamScale: uniform(0),
        shoreSurge: uniform(0), foamMotion: uniform(0),
        colorTile: uniform(new Vector2()), colorScale: uniform(0), colorStrength: uniform(0), colorScroll: uniform(new Vector2()), colorScroll2: uniform(new Vector2()),
        normalTile: uniform(new Vector2()), normalScale: uniform(0), normalStrength: uniform(0), normalScroll: uniform(new Vector2()), normalScroll2: uniform(new Vector2()),
        textureFade: uniform(0),
        // Worked out per wave from the parameters above (setWaveArrays), so the shader does not do it for every pixel.
        waves: waveArray(),       // wave vector x, y (rad/m); omega (rad/s); amplitude (m)
        waveShape: waveArray(),   // phase; share of warp noise A and B in the phase; Gerstner shift per amplitude and wave vector
        detailWaves: waveArray(), // wave vector x, y; omega; slope over wave number
        normalMacroScale: uniform(0), normalMacroStrength: uniform(0), normalMacroFadeIn: uniform(0),
    };
    applyOceanParams(u, null);
    return u;
}

/** Merge a (partial) world:Ocean data object over the defaults. */
function oceanParams(data) {
    const out = JSON.parse(JSON.stringify(OCEAN_DEFAULTS));
    for (const group of Object.keys(out)) if (data && data[group]) Object.assign(out[group], data[group]);
    return out;
}

/** Set the uniforms from world:Ocean data. */
function applyOceanParams(u, data) {
    const p = oceanParams(data);
    u.deep.value.set(p.colors.deep);
    u.shallow.value.set(p.colors.shallow);
    u.foam.value.set(p.colors.foam);
    u.depthShallow.value = p.depth.shallow;
    u.depthDeep.value = Math.max(p.depth.deep, p.depth.shallow + 0.01);
    u.roughness.value = p.surface.roughness;
    u.metalness.value = p.surface.metalness;
    const w = p.waves;
    u.waveCount.value = w.count;
    u.amplitude.value = w.amplitude;
    u.wavelength.value = w.wavelength;
    u.lengthFalloff.value = w.lengthFalloff;
    u.amplitudeFalloff.value = w.amplitudeFalloff;
    u.direction.value = (w.direction * Math.PI) / 180;
    u.spread.value = (w.spread * Math.PI) / 180;
    u.speed.value = w.speed;
    u.steepness.value = w.steepness;
    u.groupSize.value = w.groupSize;
    u.groupStrength.value = w.groupStrength;
    u.irregularity.value = w.irregularity;
    u.irregularitySize.value = w.irregularitySize;
    let sum = 0;
    for (let i = 0; i < Math.min(MAX_WAVES, w.count); i++) sum += w.amplitude * Math.pow(w.amplitudeFalloff, i);
    u.amplitudeSum.value = Math.max(sum, 1e-3);
    const d = p.detail;
    u.detailCount.value = d.count;
    u.detailWavelength.value = d.wavelength;
    u.detailStrength.value = d.strength;
    u.detailSpeed.value = d.speed;
    u.detailFade.value = d.fadeDistance;
    setWaveArrays(u, w, d);
    const f = p.foam;
    u.shoreDepth.value = Math.max(f.shoreDepth, 0.01);
    u.shoreFoam.value = f.shore;
    u.crestFoam.value = f.crest;
    u.crestHeight.value = f.crestHeight;
    u.foamScale.value = f.scale;
    u.shoreSurge.value = f.shoreSurge;
    u.foamMotion.value = f.motion;
    const t = p.textures;
    // Scroll velocities in plane coordinates (local y = -world z); the second layer's is turned and slower.
    const scroll = (speed, deg, turn, factor) => {
        const a = (deg * Math.PI) / 180 + turn;
        return new Vector2(Math.cos(a) * speed * factor, -Math.sin(a) * speed * factor);
    };
    u.colorTile.value.set(t.colorTile[0], t.colorTile[1]);
    u.colorScale.value = t.colorScale;
    u.colorStrength.value = t.colorStrength;
    u.colorScroll.value.copy(scroll(t.colorScrollSpeed, t.colorScrollDirection, 0, 1));
    u.colorScroll2.value.copy(scroll(t.colorScrollSpeed, t.colorScrollDirection, LAYER2_SCROLL_TURN, 0.73));
    u.normalTile.value.set(t.normalTile[0], t.normalTile[1]);
    u.normalScale.value = t.normalScale;
    u.normalStrength.value = t.normalStrength;
    u.normalScroll.value.copy(scroll(t.normalScrollSpeed, t.normalScrollDirection, 0, 1));
    u.normalScroll2.value.copy(scroll(t.normalScrollSpeed, t.normalScrollDirection, LAYER2_SCROLL_TURN, 0.73));
    u.textureFade.value = t.fadeDistance;
    u.normalMacroScale.value = t.normalMacroScale;
    u.normalMacroStrength.value = t.normalMacroStrength;
    u.normalMacroFadeIn.value = Math.max(t.normalMacroFadeIn, 1);
    return p;
}

/** The per-wave constants of the shader: w, d are the waves and detail groups of a world:Ocean document. */
function setWaveArrays(u, w, d) {
    const warpPhase = w.irregularity * Math.PI * 2;
    for (let i = 0; i < MAX_WAVES; i++) {
        const k = (Math.PI * 2) / (w.wavelength * Math.pow(w.lengthFalloff, i));
        const angle = u.direction.value + u.spread.value * SPREAD[i];
        const amplitude = w.amplitude * Math.pow(w.amplitudeFalloff, i) * Math.min(1, Math.max(0, w.count - i));
        // World (cos, sin) -> local y = -z.
        u.waves.array[i].set(k * Math.cos(angle), -k * Math.sin(angle), Math.sqrt(k * GRAVITY) * w.speed, amplitude);
        // Gerstner: points move towards the crests, sharpening them (kept below looping).
        const q = w.steepness / Math.max(k * u.amplitudeSum.value, 1e-3);
        u.waveShape.array[i].set(i * GOLDEN_ANGLE, Math.cos(WARP_MIX[i]) * warpPhase, Math.sin(WARP_MIX[i]) * warpPhase, q / k);

        const dk = (Math.PI * 2) / (d.wavelength * Math.pow(0.73, i));
        const dAngle = u.direction.value + Math.PI * 0.8 * DETAIL_SPREAD[i];
        const slope = d.strength * 0.12 * Math.pow(0.86, i) * Math.min(1, Math.max(0, d.count - i));
        u.detailWaves.array[i].set(dk * Math.cos(dAngle), -dk * Math.sin(dAngle), Math.sqrt(dk * GRAVITY) * d.speed, slope / dk);
    }
}

/** TSL: how many waves to add up for a count uniform (at most MAX_WAVES). */
function waveLoopEnd(count) {
    return int(clamp(count, 0, MAX_WAVES).ceil());
}

/**
 * The slow noise the waves read at a point (local x / y): vec3(amplitude of the wave group, warp noise A, B). It changes
 * over hundreds of metres, so it may be interpolated between vertices a few metres apart. TSL.
 */
function oceanWaveNoise(u, x, y) {
    // Wave groups: slow noise that varies the amplitude.
    const n = mx_noise_float(vec3(x.div(u.groupSize), y.div(u.groupSize), u.time.mul(0.015)));
    const group = float(1).sub(u.groupStrength.mul(float(0.5).sub(n.mul(0.5))));
    // Irregularity: two drifting noise fields; each wave's phase moves by its own mix of them.
    const wx = x.div(u.irregularitySize), wy = y.div(u.irregularitySize), wt = u.time.mul(0.02);
    const warpA = mx_noise_float(vec3(wx, wy, wt));
    const warpB = mx_noise_float(vec3(wx.add(WARP_OFFSET[0]), wy.add(WARP_OFFSET[1]), wt.add(WARP_OFFSET[2])));
    return vec3(group, warpA, warpB);
}

/**
 * The waves at a point of the ocean plane (local x / y; the plane lies with local y = -world z): height, slopes
 * (dh/dx, dh/dy) and the Gerstner horizontal displacement. noise: oceanWaveNoise there. TSL; call inside a Fn.
 */
function oceanWaves(u, x, y, noise) {
    const h = float(0).toVar(), slope = vec2(0).toVar(), shift = vec2(0).toVar();
    const slow = vec3(noise).toVar(); // before the loop, not in it
    const group = slow.x, warpA = slow.y, warpB = slow.z;
    Loop({ start: int(0), end: waveLoopEnd(u.waveCount), type: 'int', condition: '<' }, ({ i }) => {
        const wave = u.waves.element(i), shape = u.waveShape.element(i);
        const amp = wave.w.mul(group);
        const theta = wave.x.mul(x).add(wave.y.mul(y)).sub(wave.z.mul(u.time)).add(shape.x)
            .add(warpA.mul(shape.y)).add(warpB.mul(shape.z)).toVar();
        h.addAssign(amp.mul(sin(theta)));
        const along = wave.xy.mul(amp.mul(cos(theta))).toVar();
        slope.addAssign(along);
        shift.addAssign(along.mul(shape.w));
    });
    return { height: h, slopeX: slope.x, slopeY: slope.y, shiftX: shift.x, shiftY: shift.y };
}

/** Detail wave slopes at a point (local x / y), faded by distance. TSL. */
function oceanDetail(u, x, y, distance) {
    const slope = vec2(0).toVar();
    const fade = clamp(float(1).sub(distance.div(u.detailFade)), 0, 1).pow(1.5).toVar();
    If(fade.greaterThan(0), () => {
        const vary = mx_noise_float(vec3(x.div(170), y.div(170), u.time.mul(0.04))).mul(0.35).add(0.85).toVar();
        Loop({ start: int(0), end: waveLoopEnd(u.detailCount), type: 'int', condition: '<' }, ({ i }) => {
            const wave = u.detailWaves.element(i);
            const theta = wave.x.mul(x).add(wave.y.mul(y)).sub(wave.z.mul(u.time)).add(float(i).mul(GOLDEN_ANGLE).add(1.3));
            slope.addAssign(wave.xy.mul(wave.w.mul(cos(theta))));
        });
        slope.mulAssign(fade.mul(vary));
    });
    return { slopeX: slope.x, slopeY: slope.y };
}

/**
 * Water colour and foam amount at a point: depth below sea level (m, >= 0), the wave height there (m) and the point
 * (local x / y) for the foam noise. TSL.
 */
function oceanColor(u, depth, waveHeight, x, y, tint = null) {
    let water = mix(u.shallow, u.deep, smoothstep(u.depthShallow, u.depthDeep, depth));
    if (tint) water = mix(water, tint.rgb, tint.amount);
    // Shore foam surges with the waves: strongest as a crest arrives, weaker in the troughs (shoreSurge sets how much).
    const crestLevel = waveHeight.div(u.amplitudeSum);
    const phase = clamp(crestLevel.mul(0.5).add(0.5), 0, 1);
    const surge = mix(float(1), smoothstep(0.15, 0.85, phase).mul(1.4), u.shoreSurge);
    const shore = float(1).sub(smoothstep(0, u.shoreDepth, depth)).mul(u.shoreFoam).mul(surge).toVar();
    const crest = smoothstep(u.crestHeight, 1, crestLevel).mul(u.crestFoam).toVar();
    const foam = float(0).toVar();
    // Most of the water has no foam: only the rest looks up the noise.
    If(shore.add(crest).greaterThan(0), () => {
        // Foam patches: two noise layers at different sizes, drifting different ways at different speeds, so the
        // pattern keeps shifting gently (foam motion 0 holds it still).
        const t = u.time.mul(u.foamMotion);
        const s1 = u.foamScale, s2 = u.foamScale.mul(0.47);
        const p1 = mx_noise_float(vec3(x.div(s1).add(t.mul(0.05)), y.div(s1).sub(t.mul(0.02)), t.mul(0.25)));
        const p2 = mx_noise_float(vec3(x.div(s2).sub(t.mul(0.07)), y.div(s2).add(t.mul(0.04)), t.mul(0.41).add(7.3)));
        const patches = clamp(p1.mul(0.65).add(p2.mul(0.35)).mul(0.6).add(0.5), 0, 1);
        foam.assign(clamp(shore.mul(patches.mul(0.7).add(0.3)).add(crest.mul(patches)), 0, 1));
    });
    return { color: mix(water, u.foam, foam), foam };
}

/**
 * One atlas tile repeated over plane coordinates (x, y): repeat size `scale` (m), scrolling by `scroll` (m/s),
 * turned by `turn` (radians). Returns the texture sample (TSL vec4).
 */
function atlasLayer(u, tex, tile, x, y, scale, scroll, turn) {
    const c = Math.cos(turn), s = Math.sin(turn);
    const px = x.sub(scroll.x.mul(u.time)), py = y.sub(scroll.y.mul(u.time));
    const coord = vec2(px.mul(c).sub(py.mul(s)), px.mul(s).add(py.mul(c))).div(scale);
    const inner = float(1).sub(GROUND_TILE_PAD.mul(2));
    const span = inner.div(GROUND_TILES);
    const uvNode = tile.add(fract(coord).mul(inner).add(GROUND_TILE_PAD)).div(GROUND_TILES);
    // Gradients of the continuous coordinate: fract() jumps at the repeat edges, the mip level must not.
    return tex.sample(uvNode).grad(dFdx(coord).mul(span), dFdy(coord).mul(span));
}

/** How much the textures show at a distance (m). */
function textureFade(u, distance) {
    return clamp(float(1).sub(distance.div(u.textureFade)), 0, 1);
}

/** The colour texture at a point: rgb, and how much of it to blend into the water colour. TSL. */
function oceanTextureColor(u, tex, x, y, distance) {
    const a = atlasLayer(u, tex, u.colorTile, x, y, u.colorScale, u.colorScroll, 0);
    const b = atlasLayer(u, tex, u.colorTile, x, y, u.colorScale.mul(LAYER2_SCALE), u.colorScroll2, LAYER2_TURN);
    return { rgb: mix(a.rgb, b.rgb, 0.5), amount: u.colorStrength.mul(textureFade(u, distance)) };
}

/** The normal map's xy at a repeat size, from two blended layers (the second larger and turned, turned back). TSL. */
function normalPair(u, tex, x, y, scale) {
    const a = atlasLayer(u, tex, u.normalTile, x, y, scale, u.normalScroll, 0).xy.mul(2).sub(1);
    const bRaw = atlasLayer(u, tex, u.normalTile, x, y, scale.mul(LAYER2_SCALE), u.normalScroll2, LAYER2_TURN).xy.mul(2).sub(1);
    // The second layer's normals are in its turned frame: turn them back.
    const c = Math.cos(-LAYER2_TURN), s = Math.sin(-LAYER2_TURN);
    const b = vec2(bRaw.x.mul(c).sub(bRaw.y.mul(s)), bRaw.x.mul(s).add(bRaw.y.mul(c)));
    return a.add(b).mul(0.5);
}

/**
 * The normal map at a point, as extra slope (dh/dx, dh/dy) in plane coordinates: the near layer fading out with
 * distance, and the macro layer (much larger repeat) fading in, for the view from high up and far out. TSL.
 */
function oceanTextureSlope(u, tex, x, y, distance) {
    const near = normalPair(u, tex, x, y, u.normalScale).mul(u.normalStrength).mul(textureFade(u, distance));
    const macroWeight = smoothstep(0, u.normalMacroFadeIn, distance).mul(u.normalMacroStrength);
    const macro = normalPair(u, tex, x, y, u.normalMacroScale).mul(macroWeight);
    const n = near.add(macro);
    // A normal (nx, ny, 1) means a slope of (-nx, -ny).
    return { slopeX: n.x.negate(), slopeY: n.y.negate() };
}

// ---------------------------------------------------------------------------------------------- CPU waves

// MaterialX Perlin noise (libs/three/nodes/materialx/MaterialXNoise.js: mx_perlin_noise_float on a vec3), in JavaScript.
const rotl32 = (x, k) => ((x << k) | (x >>> (32 - k))) >>> 0;
function bjfinal(a, b, c) {
    c = (c ^ b) >>> 0; c = (c - rotl32(b, 14)) >>> 0;
    a = (a ^ c) >>> 0; a = (a - rotl32(c, 11)) >>> 0;
    b = (b ^ a) >>> 0; b = (b - rotl32(a, 25)) >>> 0;
    c = (c ^ b) >>> 0; c = (c - rotl32(b, 16)) >>> 0;
    a = (a ^ c) >>> 0; a = (a - rotl32(c, 4)) >>> 0;
    b = (b ^ a) >>> 0; b = (b - rotl32(a, 14)) >>> 0;
    c = (c ^ b) >>> 0; c = (c - rotl32(b, 24)) >>> 0;
    return c;
}
function hashInt3(x, y, z) {
    const seed = (0xdeadbeef + (3 << 2) + 13) >>> 0;
    return bjfinal((seed + (x >>> 0)) >>> 0, (seed + (y >>> 0)) >>> 0, (seed + (z >>> 0)) >>> 0);
}
function gradient(hash, x, y, z) {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return (h & 1 ? -u : u) + (h & 2 ? -v : v);
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function perlinNoise3(px, py, pz) {
    const X = Math.floor(px), Y = Math.floor(py), Z = Math.floor(pz);
    const fx = px - X, fy = py - Y, fz = pz - Z;
    const u = fade(fx), v = fade(fy), w = fade(fz);
    const g = (dx, dy, dz) => gradient(hashInt3(X + dx, Y + dy, Z + dz), fx - dx, fy - dy, fz - dz);
    const s1 = 1 - u, t1 = 1 - v, r1 = 1 - w;
    const r = r1 * (t1 * (g(0, 0, 0) * s1 + g(1, 0, 0) * u) + v * (g(0, 1, 0) * s1 + g(1, 1, 0) * u))
        + w * (t1 * (g(0, 0, 1) * s1 + g(1, 0, 1) * u) + v * (g(0, 1, 1) * s1 + g(1, 1, 1) * u));
    return 0.982 * r;
}

/** The large waves at a plane point (local x / y) and time, as the shader's oceanWaves computes them. */
function wavesAt(u, x, y, t) {
    const v = (k) => u[k].value;
    const n = perlinNoise3(x / v('groupSize'), y / v('groupSize'), t * 0.015);
    const group = 1 - v('groupStrength') * (0.5 - n * 0.5);
    const wx = x / v('irregularitySize'), wy = y / v('irregularitySize'), wt = t * 0.02;
    const warpA = perlinNoise3(wx, wy, wt);
    const warpB = perlinNoise3(wx + WARP_OFFSET[0], wy + WARP_OFFSET[1], wt + WARP_OFFSET[2]);
    const warpPhase = v('irregularity') * Math.PI * 2;
    let h = 0, sx = 0, sy = 0;
    for (let i = 0; i < MAX_WAVES; i++) {
        const active = Math.min(1, Math.max(0, v('waveCount') - i));
        if (!active) continue;
        const k = (Math.PI * 2) / (v('wavelength') * Math.pow(v('lengthFalloff'), i));
        const amp = v('amplitude') * Math.pow(v('amplitudeFalloff'), i) * active * group;
        const angle = v('direction') + v('spread') * SPREAD[i];
        const dx = Math.cos(angle), dy = -Math.sin(angle);
        const omega = Math.sqrt(k * GRAVITY) * v('speed');
        const warp = (warpA * Math.cos(WARP_MIX[i]) + warpB * Math.sin(WARP_MIX[i])) * warpPhase;
        const theta = k * (dx * x + dy * y) - omega * t + i * GOLDEN_ANGLE + warp;
        const c = Math.cos(theta);
        h += amp * Math.sin(theta);
        const q = v('steepness') / Math.max(k * v('amplitudeSum'), 1e-3);
        sx += q * amp * dx * c;
        sy += q * amp * dy * c;
    }
    return { height: h, shiftX: sx, shiftY: sy };
}

let activeOcean = null; // the uniforms of the ocean in the scene

/** The ocean whose waves oceanSurfaceHeight reports (called by the ocean when it is set up). */
function registerOcean(u) {
    activeOcean = u;
}

/**
 * Height (m, relative to sea level 0) of the ocean surface at a world x / z, now: the shader's waves, with the
 * Gerstner sideways shift undone (the surface point that ends up above x / z) - 0 without an ocean.
 */
function oceanSurfaceHeight(worldX, worldZ, t = activeOcean ? activeOcean.time.value : 0) {
    if (!activeOcean) return 0;
    const tx = worldX, ty = -worldZ; // plane coordinates: local y = -world z
    let x = tx, y = ty;
    for (let k = 0; k < 3; k++) {
        const w = wavesAt(activeOcean, x, y, t);
        x = tx - w.shiftX;
        y = ty - w.shiftY;
    }
    return wavesAt(activeOcean, x, y, t).height;
}

export { MAX_WAVES, OCEAN_DEFAULTS, createOceanUniforms, oceanParams, applyOceanParams, oceanWaveNoise, oceanWaves, oceanDetail, oceanColor, oceanTextureColor, oceanTextureSlope, registerOcean, oceanSurfaceHeight, perlinNoise3 };
