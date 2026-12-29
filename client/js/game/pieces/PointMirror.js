// Mirrored point pairs. A Point document with "mirror": "<id>" owns a left/right pair: the partner point is not stored
// but derived from it by reflecting across the vehicle's X = 0 plane (vehicles face +Z, so X is left/right).
//
//   pos       x negated
//   rot       Euler XYZ (a, b, c) -> (a, -b, -c): reflecting a rotation keeps the X component, flips Y and Z
//   bone      _l <-> _r suffix (also _L <-> _R)
//   sample    dynamic name _L <-> _R suffix; factor * mirror_factor, where mirror_factor defaults to the
//             reflection of a local rotation (rotateX 1, rotateY / rotateZ -1). A sample sets mirror_factor to
//             override it, e.g. 1 on rudders whose rotateY deflection should point the same way on both sides.
//
// Used by the client (AssetInstance builds the derived point at load) and by tools (windtunnel editor, migration).

const SUFFIX_SWAP = { L: 'R', R: 'L', l: 'r', r: 'l' };

/** WING_L -> WING_R, wing_flex_r -> wing_flex_l; names without a side suffix are kept. */
function mirrorName(name) {
	return typeof name === 'string' ? name.replace(/_([LRlr])$/, (m, side) => '_' + SUFFIX_SWAP[side]) : name;
}

/** The factor multiplier a sample gets on the mirrored side. */
function sampleMirrorFactor(sample) {
	if (typeof sample.mirror_factor === 'number') return sample.mirror_factor;
	return sample.axis === 'rotateX' ? 1 : -1;
}

function mirrorSample(sample) {
	const out = { dynamic: mirrorName(sample.dynamic), axis: sample.axis, factor: sample.factor * sampleMirrorFactor(sample) };
	if (Object.is(out.factor, -0)) out.factor = 0;
	return out;
}

/**
 * The derived partner of a point config (runtime data: id is the point id). Returns a new object; the result has
 * no "mirror" (it is not an owner) and records its owner in "mirror_of".
 */
function mirrorPointConfig(config) {
	const out = {};
	for (const key in config) {
		if (key === 'mirror') continue;
		out[key] = config[key];
	}
	out.id = config.mirror;
	if (config.entry_id !== undefined) out.entry_id = config.mirror;
	out.mirror_of = config.id;
	if (Array.isArray(config.pos)) out.pos = [negate(config.pos[0]), config.pos[1], config.pos[2]];
	if (Array.isArray(config.rot)) out.rot = [config.rot[0], negate(config.rot[1]), negate(config.rot[2])];
	if (config.bone) out.bone = mirrorName(config.bone);
	if (Array.isArray(config.sample)) out.sample = config.sample.map(mirrorSample);
	return out;
}

function negate(v) {
	return v === 0 ? 0 : -v;
}

export { mirrorName, sampleMirrorFactor, mirrorSample, mirrorPointConfig };
