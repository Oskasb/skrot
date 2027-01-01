// Makes the models of the palms (batch_trees_palm): leaning trunks of two components like every tree, and the fronds,
// which are its small branches (world:Tree small_branches). Run again after a change here:
//
//   node tools/content/props/palmTrees.mjs
//
// then make new pictures of the trees in the props tool. Lengths are in tree sizes. A trunk's upper component starts
// where the lower one ends, at JOINT. A frond is 1 long and grows along +y; it is made to lean towards +z, so -z is its
// upper side.

import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { JOINT } from '../../../client/js/game/world/woods/TrunkShape.js';
import { Mesh, saveTreeModels } from './proxyMesh.mjs';

// Of skrot_atlas: [u0, v0, u1, v1], v0 at the bottom.
const FROND = [0.874, 0.937, 0.919, 0.824];
const BARK = [0.872, 0.492, 0.955, 0.415];
const NUT = [0.12, 0.56, 0.19, 0.49];
const SIDES = 6;

// The middle of each trunk from the ground to the crown: [x, height], and its radius there. batch_trees_palm "trunks"
// has the straight primitives of both halves.
const PALMS = {
	tall: [[0, -0.03, 0.036], [0.004, 0.05, 0.024], [0.022, 0.25, 0.019], [0.05, 0.5, 0.017], [0.07, 0.75, 0.015], [0.08, 0.97, 0.013]],
	leaning: [[-0.01, -0.03, 0.042], [0.02, 0.05, 0.029], [0.13, 0.25, 0.023], [0.235, 0.5, 0.02], [0.3, 0.7, 0.018], [0.335, 0.88, 0.016]],
	young: [[0, -0.04, 0.06], [0.005, 0.07, 0.045], [0.015, 0.25, 0.036], [0.03, 0.5, 0.031], [0.035, 0.6, 0.028]],
};
const FRONDS = {
	palm_frond_1: { width: 0.36, droop: 0.34, side: 0.05 },
	palm_frond_2: { width: 0.33, droop: 0.52, side: -0.07 },
};
const FROND_PARTS = 5;

function add(mesh, points, normals, uvs, triangles) {
	const first = mesh.position.length / 3;
	points.forEach((p, i) => {
		mesh.position.push(...p.toArray());
		mesh.normal.push(...normals[i].toArray());
		mesh.uv.push(...uvs[i]);
	});
	for (const i of triangles) mesh.index.push(first + i);
}

/** A trunk through rings of [x, height, radius]; each piece shows the whole tile, like the rings old leaves leave. */
function addTrunk(mesh, rings) {
	const [u0, v0, u1, v1] = BARK;
	for (let i = 0; i < rings.length - 1; i++) {
		const points = [], normals = [], uvs = [], triangles = [];
		for (const [end, [x, y, radius]] of [rings[i], rings[i + 1]].entries()) {
			for (let k = 0; k <= SIDES; k++) {
				const angle = k / SIDES * Math.PI * 2, out = new Vector3(Math.cos(angle), 0, -Math.sin(angle));
				points.push(new Vector3(x, y, 0).addScaledVector(out, radius));
				normals.push(out);
				uvs.push([u0 + (u1 - u0) * k / SIDES, end ? v1 : v0]);
			}
		}
		for (let k = 0; k < SIDES; k++) triangles.push(k, k + 1, k + SIDES + 2, k, k + SIDES + 2, k + SIDES + 1);
		add(mesh, points, normals, uvs, triangles);
	}
}

/** Coconuts under the crown, and the bud the fronds come out of. */
function addCrown(mesh, [x, y, radius]) {
	const [u0, v0, u1, v1] = NUT;
	const nut = (middle, size, height) => {
		const points = [], normals = [], uvs = [], triangles = [];
		const corners = [[0, 1, 0], [1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 0, 1], [0, -1, 0]];
		for (const c of corners) {
			const out = new Vector3(...c);
			normals.push(out);
			points.push(new Vector3(out.x * size, out.y * height, out.z * size).add(middle));
			uvs.push([u0 + (u1 - u0) * (c[0] + 1) / 2, v0 + (v1 - v0) * (c[1] + 1) / 2]);
		}
		for (let k = 0; k < 4; k++) triangles.push(0, 1 + k, 1 + (k + 1) % 4, 5, 1 + (k + 1) % 4, 1 + k);
		add(mesh, points, normals, uvs, triangles);
	};
	nut(new Vector3(x, y, 0), radius * 1.5, radius * 3);
	for (let i = 0; i < 4; i++) {
		const angle = i * 1.7 + 0.4;
		nut(new Vector3(x + Math.cos(angle) * radius * 1.9, y - radius * (2 + i % 2), Math.sin(angle) * radius * 1.9), radius * 1.05, radius * 1.25);
	}
}

/** A frond: its rib bends down towards the tip, and both halves of it hang a little. */
function frond({ width, droop, side }) {
	const mesh = new Mesh();
	const [u0, v0, u1, v1] = FROND;
	const points = [], normals = [], uvs = [], triangles = [];
	for (let i = 0; i <= FROND_PARTS; i++) {
		const t = i / FROND_PARTS;
		const rib = new Vector3(side * t * t, t * (1 - 0.12 * t), droop * t ** 2.3 - 0.07 * Math.sin(Math.PI * t));
		const slope = (droop * 2.3 * t ** 1.3 - 0.07 * Math.PI * Math.cos(Math.PI * t));
		const up = new Vector3(0, slope, -1).normalize();
		for (const across of [-1, 0, 1]) {
			points.push(rib.clone().add(new Vector3(across * width / 2, 0, 0)).addScaledVector(up, across ? -width * 0.16 : 0));
			normals.push(up.clone().add(new Vector3(across * 0.35, 0, 0)).normalize());
			uvs.push([u0 + (u1 - u0) * (across + 1) / 2, v0 + (v1 - v0) * t]);
		}
		if (i === FROND_PARTS) break;
		const a = i * 3;
		for (const k of [a, a + 1]) triangles.push(k, k + 3, k + 4, k, k + 4, k + 1);
	}
	add(mesh, points, normals, uvs, triangles);
	add(mesh, points, normals.map((n) => n.clone().negate()), uvs, [...triangles].reverse());
	return mesh;
}

const models = new Map();
for (const [name, rings] of Object.entries(PALMS)) {
	const joint = rings.findIndex(([, y]) => y === JOINT);
	const lower = new Mesh(), upper = new Mesh();
	addTrunk(lower, rings.slice(0, joint + 1));
	const above = rings.slice(joint).map(([x, y, radius]) => [x, y - JOINT, radius]);
	addTrunk(upper, above);
	addCrown(upper, above[above.length - 1]);
	models.set(`palm_trunk_${name}`, lower);
	models.set(`palm_top_${name}`, upper);
}
for (const [name, shape] of Object.entries(FRONDS)) models.set(name, frond(shape));
saveTreeModels(models, 'batch_trees_palm');
