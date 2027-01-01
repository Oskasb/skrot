// Makes a first simpler version of a building or structure from its shapes: a few boxes that cover the same outline.
//
// Boxes are joined while their sides still cover the sides of the box around them, so stacked floors become one tower
// and a ring of walls one block, but two walls of a corner or a gate stay apart. What is small next to the whole is
// left out. A joined box takes the material that most of its sides have, and windows when enough of them are glass.

import { Euler } from '../../libs/three/math/Euler.js';
import { Matrix4 } from '../../libs/three/math/Matrix4.js';
import { Quaternion } from '../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../libs/three/math/Vector3.js';

const COVERED = 0.7;        // part of each side that must be covered to join boxes
const SHELL = [0.05, 1];    // how deep behind a side still covers it: part of the box, and at least this many m
const SMALLEST = 0.015;     // a part's largest face against the whole's: smaller ones are left out
const MAX_PARTS = 16;
const GLASS_SHARE = 0.25;   // of its sides, for a box with windows
const RASTER = 24;
const FLOORS = [1, 2, 4, 8, 12]; // the proxy models with windows (tools/content/props/proxyModels.mjs)

const SCREEN_SIZE = { structure: 0.1, building: 0.055, tree: 0.1 };

/** What a model of the structure batch looks like: {wedge, material, glass: window material or null, floors}. */
function lookOf(model) {
	if (model.includes('wedge')) return { wedge: true };
	const windows = model.match(/window_(\w+)$/);
	if (windows) return { material: windows[1] === 'wood' ? 'wood' : 'metal', glass: windows[1], floors: 1 };
	const proxy = model.match(/^proxy_(?:windows|panes)_(\w+)_(\d+)$/);
	if (proxy) return { material: proxy[1] === 'wood' ? 'wood' : 'metal', glass: proxy[1], floors: +proxy[2] };
	return { material: model.replace(/^(proxy_)?box_/, ''), glass: null, floors: 0 };
}

// ------------------------------------------------------------------------------------------------ parts

/** A shape as a box along the axes of its frame (none: the prop's own), or a wedge, which is never joined. */
function partOf(shape) {
	const look = lookOf(shape.model);
	const turn = new Quaternion().setFromEuler(new Euler(...shape.rot));
	const centre = new Vector3(...shape.pos);
	let size = new Vector3(...shape.scale);
	if (look.wedge) return { wedge: shape, area: largestFace(size), frame: 'wedge' };
	const m = new Matrix4().makeRotationFromQuaternion(turn).elements;
	const rows = [0, 1, 2].map((r) => [0, 1, 2].map((c) => Math.abs(m[c * 4 + r])));
	const aligned = rows.every((row) => row.every((v) => v < 0.01 || v > 0.99));
	let upright = true;
	if (aligned) {
		upright = rows[1][1] > 0.99;
		size = new Vector3(...rows.map((row) => row[0] * size.x + row[1] * size.y + row[2] * size.z));
		turn.identity();
	}
	centre.applyQuaternion(turn.clone().invert());
	const half = size.clone().multiplyScalar(0.5);
	const box = { min: centre.clone().sub(half), max: centre.clone().add(half) };
	const side = 2 * (size.x + size.z) * size.y;
	const floors = [];
	if (look.glass && upright) {
		for (let i = 0; i < look.floors; i++) floors.push(box.min.y + (i + 0.5) / look.floors * size.y);
	}
	return {
		...box, turn, frame: aligned ? '' : turn.toArray().map((v) => v.toFixed(3)).join(), members: [box],
		sides: { [look.material]: side }, glass: look.glass && upright ? { [look.glass]: side } : {}, floors, area: largestFace(size),
	};
}

function largestFace(size) {
	return Math.max(size.x * size.y, size.y * size.z, size.x * size.z);
}

function addShares(a, b) {
	const sum = { ...a };
	for (const key in b) sum[key] = (sum[key] || 0) + b[key];
	return sum;
}

function join(a, b) {
	const min = a.min.clone().min(b.min), max = a.max.clone().max(b.max);
	return {
		min, max, turn: a.turn, frame: a.frame, members: [...a.members, ...b.members],
		sides: addShares(a.sides, b.sides), glass: addShares(a.glass, b.glass), floors: [...a.floors, ...b.floors],
		area: largestFace(max.clone().sub(min)),
	};
}

// ------------------------------------------------------------------------------------------------ joining

/** Whether the members of a box cover each of its four sides, from close behind it. */
function coversSides({ min, max, members }) {
	for (const [axis, along] of [['x', 'z'], ['z', 'x']]) {
		const depth = Math.max((max[axis] - min[axis]) * SHELL[0], SHELL[1]);
		for (const far of [false, true]) {
			const close = members.filter((m) => (far ? max[axis] - m.max[axis] : m.min[axis] - min[axis]) <= depth);
			let covered = 0;
			for (let i = 0; i < RASTER; i++) {
				const s = min[along] + (i + 0.5) / RASTER * (max[along] - min[along]);
				const column = close.filter((m) => m.min[along] <= s && m.max[along] >= s);
				for (let j = 0; j < RASTER; j++) {
					const y = min.y + (j + 0.5) / RASTER * (max.y - min.y);
					if (column.some((m) => m.min.y <= y && m.max.y >= y)) covered++;
				}
			}
			if (covered < COVERED * RASTER * RASTER) return false;
		}
	}
	return true;
}

const volume = ({ min, max }) => (max.x - min.x) * (max.y - min.y) * (max.z - min.z);

/** Joins pairs of the same frame, those that add the least empty space first, until none covers its box. */
function joinPairs(parts) {
	const done = parts.filter((p) => p.wedge);
	const open = parts.filter((p) => !p.wedge);
	const candidates = [];
	const consider = (a) => {
		for (const b of open) {
			if (a === b || a.frame !== b.frame) continue;
			const joined = join(a, b);
			candidates.push({ a, b, joined, waste: volume(joined) - volume(a) - volume(b), covers: null });
		}
	};
	for (let i = open.length - 1; i > 0; i--) {
		const a = open.pop();
		consider(a);
		done.push(a);
	}
	open.push(...done.filter((p) => !p.wedge));
	const wedges = done.filter((p) => p.wedge);
	for (;;) {
		candidates.sort((x, y) => x.waste - y.waste);
		const next = candidates.find((c) => (c.covers ??= coversSides(c.joined)));
		if (!next) return [...open, ...wedges];
		for (const used of [next.a, next.b]) {
			open.splice(open.indexOf(used), 1);
			for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i].a === used || candidates[i].b === used) candidates.splice(i, 1);
		}
		consider(next.joined);
		open.push(next.joined);
	}
}

/** One box for all upright parts when they close it on every side, as the walls of a floor do. */
function joinRing(parts) {
	const ring = parts.filter((p) => p.frame === '');
	if (ring.length < 2) return parts;
	const joined = ring.reduce(join);
	return coversSides(joined) ? [joined, ...parts.filter((p) => p.frame !== '')] : parts;
}

/** Leaves out what is small next to the whole. */
function dropSmall(parts) {
	const largest = Math.max(...parts.map((p) => p.area));
	return parts.filter((p) => p.area >= largest * SMALLEST).sort((a, b) => b.area - a.area).slice(0, MAX_PARTS);
}

// ------------------------------------------------------------------------------------------------ result

const largestShare = (shares) => Object.entries(shares).sort((a, b) => b[1] - a[1])[0];
const round = (v) => Math.round(v * 1000) / 1000 || 0;

function shapeOf(part) {
	if (part.wedge) {
		const { batched, pos, rot, scale } = part.wedge;
		return { batched, pos: pos.map(round), rot: rot.map((v) => Math.round(v * 1e5) / 1e5 || 0), scale: scale.map(round) };
	}
	const size = part.max.clone().sub(part.min);
	const centre = part.max.clone().add(part.min).multiplyScalar(0.5).applyQuaternion(part.turn);
	const rot = new Euler().setFromQuaternion(part.turn);
	const total = Object.values(part.sides).reduce((a, b) => a + b, 0);
	const glass = largestShare(part.glass);
	let batched = `batched_proxy_box_${largestShare(part.sides)[0]}`;
	if (glass && glass[1] >= GLASS_SHARE * total) {
		const floors = new Set(part.floors.map((y) => Math.round(y))).size;
		const model = [...FLOORS].sort((a, b) => Math.abs(Math.log(a / floors)) - Math.abs(Math.log(b / floors)))[0];
		batched = `batched_proxy_windows_${glass[0]}_${model}`;
	}
	return { batched, pos: centre.toArray().map(round), rot: [rot.x, rot.y, rot.z].map((v) => Math.round(v * 1e5) / 1e5 || 0), scale: size.toArray().map(round) };
}

/**
 * The shapes of a simpler version.
 * @param shapes [{batched, model, pos, rot, scale}] of the prop, placed in it
 * @param kind 'structure', or 'building', whose shapes are best those of its structures' own simpler versions
 */
function generateLod(shapes, kind) {
	if (!shapes.length) return [];
	let parts = shapes.map(partOf);
	// Only for a structure: the buildings of a compound close a box too, around their yard.
	if (kind === 'structure') parts = joinRing(parts);
	parts = dropSmall(joinPairs(parts));
	if (kind === 'structure') parts = joinRing(parts);
	return parts.map(shapeOf);
}

export { generateLod, SCREEN_SIZE };
