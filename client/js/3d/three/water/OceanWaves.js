// Ocean waves and shading, driven by a world:Ocean document (data/schemas/world/Ocean.schema.json).
//
// The surface is a sum of up to MAX_WAVES Gerstner waves. Wave i has wavelength  wavelength * lengthFalloff^i  and
// amplitude  amplitude * amplitudeFalloff^i, travels at deep-water speed (omega = sqrt(g k), times speed) and runs at
// direction + spread * SPREAD[i], where SPREAD steps by the golden ratio and the phases by the golden angle. With a
// non-integer falloff no two waves share a period, so the sum never lines up into a repeating tile; on top of that
// low-frequency noise varies the amplitude over wave groups that drift slowly. Detail waves (shorter, more spread)
// only add to the normals, computed analytically, and fade out with distance.
//
// Water depth below sea level comes from the terrain height texture; it blends the shallow and deep colours and drives
// the shore foam. Crest foam forms where the waves are high.

import { Color } from "../../../../../libs/three/Three.Core.js";
import {
    clamp, cos, float, max, mix, mx_noise_float, sin, smoothstep, sqrt, time, uniform, vec2, vec3,
} from "../../../../../libs/three/Three.TSL.js";

const MAX_WAVES = 8;
const GRAVITY = 9.81;
const GOLDEN = 0.6180339887;
const GOLDEN_ANGLE = 2.3999632297;
// Direction offsets in [-1, 1], stepping by the golden ratio so they never repeat a pattern.
const SPREAD = Array.from({ length: MAX_WAVES }, (_, i) => ((i * GOLDEN) % 1) * 2 - 1);
const DETAIL_SPREAD = Array.from({ length: MAX_WAVES }, (_, i) => (((i + 0.5) * GOLDEN * 1.7) % 1) * 2 - 1);

const OCEAN_DEFAULTS = {
    colors: { deep: '#123a5c', shallow: '#2f8592', foam: '#e6eff2' },
    depth: { shallow: 2, deep: 40 },
    surface: { roughness: 0.3, metalness: 0.55 },
    waves: { count: 6, amplitude: 1.2, wavelength: 180, lengthFalloff: 0.71, amplitudeFalloff: 0.68, direction: 30, spread: 70, speed: 1, steepness: 0.45, groupSize: 900, groupStrength: 0.6 },
    detail: { count: 6, wavelength: 24, strength: 0.6, speed: 1, fadeDistance: 900 },
    foam: { shoreDepth: 1.5, shore: 0.8, crest: 0.35, crestHeight: 0.75, scale: 14 },
};

/** The uniforms the ocean shader reads (one set per ocean). */
function createOceanUniforms() {
    return {
        deep: uniform(new Color()), shallow: uniform(new Color()), foam: uniform(new Color()),
        depthShallow: uniform(2), depthDeep: uniform(40),
        roughness: uniform(0.3), metalness: uniform(0.55),
        waveCount: uniform(6), amplitude: uniform(1), wavelength: uniform(180), lengthFalloff: uniform(0.7), amplitudeFalloff: uniform(0.7),
        direction: uniform(0), spread: uniform(1), speed: uniform(1), steepness: uniform(0.4), groupSize: uniform(900), groupStrength: uniform(0.5),
        amplitudeSum: uniform(1),
        detailCount: uniform(6), detailWavelength: uniform(24), detailStrength: uniform(0.6), detailSpeed: uniform(1), detailFade: uniform(900),
        shoreDepth: uniform(1.5), shoreFoam: uniform(0.8), crestFoam: uniform(0.3), crestHeight: uniform(0.75), foamScale: uniform(14),
    };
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
    let sum = 0;
    for (let i = 0; i < Math.min(MAX_WAVES, w.count); i++) sum += w.amplitude * Math.pow(w.amplitudeFalloff, i);
    u.amplitudeSum.value = Math.max(sum, 1e-3);
    const d = p.detail;
    u.detailCount.value = d.count;
    u.detailWavelength.value = d.wavelength;
    u.detailStrength.value = d.strength;
    u.detailSpeed.value = d.speed;
    u.detailFade.value = d.fadeDistance;
    const f = p.foam;
    u.shoreDepth.value = Math.max(f.shoreDepth, 0.01);
    u.shoreFoam.value = f.shore;
    u.crestFoam.value = f.crest;
    u.crestHeight.value = f.crestHeight;
    u.foamScale.value = f.scale;
    return p;
}

/**
 * The waves at a point of the ocean plane (local x / y; the plane lies with local y = -world z): height, slopes
 * (dh/dx, dh/dy) and the Gerstner horizontal displacement. TSL; call inside a Fn.
 */
function oceanWaves(u, x, y) {
    let h = float(0), dx = float(0), dy = float(0), px = float(0), py = float(0);
    // Wave groups: slow noise that varies the amplitude.
    const n = mx_noise_float(vec3(x.div(u.groupSize), y.div(u.groupSize), time.mul(0.015)));
    const group = float(1).sub(u.groupStrength.mul(float(0.5).sub(n.mul(0.5))));
    for (let i = 0; i < MAX_WAVES; i++) {
        const active = clamp(u.waveCount.sub(i), 0, 1);
        const lambda = u.wavelength.mul(u.lengthFalloff.pow(i));
        const k = float(Math.PI * 2).div(lambda);
        const amp = u.amplitude.mul(u.amplitudeFalloff.pow(i)).mul(active).mul(group);
        const angle = u.direction.add(u.spread.mul(SPREAD[i]));
        const ddx = cos(angle), ddy = sin(angle).negate(); // world (cos, sin) -> local y = -z
        const omega = sqrt(k.mul(GRAVITY)).mul(u.speed);
        const theta = k.mul(ddx.mul(x).add(ddy.mul(y))).sub(omega.mul(time)).add(i * GOLDEN_ANGLE);
        const s = sin(theta), c = cos(theta);
        h = h.add(amp.mul(s));
        const ak = amp.mul(k).mul(c);
        dx = dx.add(ak.mul(ddx));
        dy = dy.add(ak.mul(ddy));
        // Gerstner: points move towards the crests, sharpening them (kept below looping).
        const q = u.steepness.div(max(k.mul(u.amplitudeSum), 1e-3));
        px = px.add(q.mul(amp).mul(ddx).mul(c));
        py = py.add(q.mul(amp).mul(ddy).mul(c));
    }
    return { height: h, slopeX: dx, slopeY: dy, shiftX: px, shiftY: py };
}

/** Detail wave slopes at a point (local x / y), faded by distance. TSL. */
function oceanDetail(u, x, y, distance) {
    let dx = float(0), dy = float(0);
    const fade = clamp(float(1).sub(distance.div(u.detailFade)), 0, 1).pow(1.5);
    const vary = mx_noise_float(vec3(x.div(170), y.div(170), time.mul(0.04))).mul(0.35).add(0.85);
    for (let j = 0; j < MAX_WAVES; j++) {
        const active = clamp(u.detailCount.sub(j), 0, 1);
        const lambda = u.detailWavelength.mul(Math.pow(0.73, j));
        const k = float(Math.PI * 2).div(lambda);
        const angle = u.direction.add(float(Math.PI * 0.8).mul(DETAIL_SPREAD[j]));
        const ddx = cos(angle), ddy = sin(angle).negate();
        const omega = sqrt(k.mul(GRAVITY)).mul(u.detailSpeed);
        const theta = k.mul(ddx.mul(x).add(ddy.mul(y))).sub(omega.mul(time)).add(j * GOLDEN_ANGLE + 1.3);
        const slope = u.detailStrength.mul(0.12 * Math.pow(0.86, j)).mul(active).mul(cos(theta));
        dx = dx.add(slope.mul(ddx));
        dy = dy.add(slope.mul(ddy));
    }
    return { slopeX: dx.mul(fade).mul(vary), slopeY: dy.mul(fade).mul(vary) };
}

/**
 * Water colour and foam amount at a point: depth below sea level (m, >= 0), the wave height there (m) and the point
 * (local x / y) for the foam noise. TSL.
 */
function oceanColor(u, depth, waveHeight, x, y) {
    const water = mix(u.shallow, u.deep, smoothstep(u.depthShallow, u.depthDeep, depth));
    const patches = mx_noise_float(vec3(x.div(u.foamScale), y.div(u.foamScale), time.mul(0.25))).mul(0.5).add(0.5);
    const shore = float(1).sub(smoothstep(0, u.shoreDepth, depth)).mul(u.shoreFoam).mul(patches.mul(0.7).add(0.3));
    const crestLevel = waveHeight.div(u.amplitudeSum);
    const crest = smoothstep(u.crestHeight, 1, crestLevel).mul(u.crestFoam).mul(patches);
    const foam = clamp(shore.add(crest), 0, 1);
    return { color: mix(water, u.foam, foam), foam };
}

export { MAX_WAVES, OCEAN_DEFAULTS, createOceanUniforms, oceanParams, applyOceanParams, oceanWaves, oceanDetail, oceanColor };
