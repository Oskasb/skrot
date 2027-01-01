// Makes the small branches that trees carry (world:Tree small_branches, client/js/game/world/woods/SmallBranches.js):
// a limb with a fork and clusters of leaves, light enough for many on a tree. Run again after a change here:
//
//   node tools/content/props/treeBranches.mjs
//
// then make new pictures of the trees in the props tool. A branch is 1 long, grows from the origin along +y, and is made
// to lean towards +z: its -z side is then the upper one, which the limb bends and the leaves turn to.

import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { Mesh, saveTreeModels } from './proxyMesh.mjs';

const LEAVES = [0.747, 0.815, 0.933, 0.624]; // of skrot_atlas: [u0, v0, u1, v1], v0 at the bottom
const BARK = [0.503, 0.755, 0.56, 0.692];
const LIMB_SIDES = 3;
const DOME = 0.22;          // how far the corners of a cluster hang below its middle, of its width

const BRANCHES = {
	leafy_branch_small_1: {
		limbs: [
			{ path: [[0, -0.03, 0], [0.03, 0.34, 0.02], [-0.02, 0.66, -0.05], [0.02, 0.96, -0.2]], radius: [0.04, 0.012] },
			{ path: [[0.02, 0.38, 0.01], [0.24, 0.62, -0.06]], radius: [0.02, 0.008] },
		],
		leaves: [
			{ at: [0.02, 0.98, -0.2], up: [0.1, 0.75, -0.65], width: 0.62, turn: 0.3 },
			{ at: [0.3, 0.68, -0.06], up: [0.55, 0.45, -0.7], width: 0.55, turn: 1.9 },
			{ at: [-0.24, 0.72, -0.1], up: [-0.55, 0.4, -0.7], width: 0.56, turn: 3.6 },
			{ at: [0.02, 0.62, -0.26], up: [-0.05, 0.15, -1], width: 0.5, turn: 5 },
		],
	},
	leafy_branch_small_2: {
		limbs: [
			{ path: [[0, -0.03, 0], [-0.04, 0.3, 0.03], [0.04, 0.6, -0.02], [0.1, 0.84, -0.16]], radius: [0.042, 0.012] },
			{ path: [[-0.01, 0.42, 0.02], [-0.25, 0.74, -0.1]], radius: [0.022, 0.008] },
		],
		leaves: [
			{ at: [0.14, 0.9, -0.18], up: [0.35, 0.65, -0.65], width: 0.6, turn: 1.1 },
			{ at: [-0.26, 0.82, -0.12], up: [-0.45, 0.6, -0.65], width: 0.64, turn: 2.8 },
			{ at: [0.24, 0.52, -0.08], up: [0.6, 0.2, -0.75], width: 0.46, turn: 4.4 },
		],
	},
};

const vec = (values) => new Vector3(...values);

function add(mesh, points, normals, uvs, triangles) {
	const first = mesh.position.length / 3;
	points.forEach((p, i) => {
		mesh.position.push(...p.toArray());
		mesh.normal.push(...normals[i].toArray());
		mesh.uv.push(...uvs[i]);
	});
	for (const i of triangles) mesh.index.push(first + i);
}

/** A round limb along a path, thinner towards its end. */
function addLimb(mesh, { path, radius }) {
	const middles = path.map(vec), points = [], normals = [], uvs = [], triangles = [];
	const [u0, v0, u1, v1] = BARK;
	middles.forEach((middle, i) => {
		const along = middles[Math.min(i + 1, middles.length - 1)].clone().sub(middles[Math.max(i - 1, 0)]).normalize();
		const side = new Vector3(0, 0, 1).cross(along).normalize(), other = along.clone().cross(side);
		const part = i / (middles.length - 1);
		for (let k = 0; k <= LIMB_SIDES; k++) {
			const angle = k / LIMB_SIDES * Math.PI * 2;
			const out = side.clone().multiplyScalar(Math.cos(angle)).addScaledVector(other, Math.sin(angle));
			points.push(middle.clone().addScaledVector(out, radius[0] + (radius[1] - radius[0]) * part));
			normals.push(out);
			uvs.push([u0 + (u1 - u0) * k / LIMB_SIDES, v0 + (v1 - v0) * part]);
		}
	});
	const ring = LIMB_SIDES + 1;
	for (let i = 0; i < middles.length - 1; i++) for (let k = 0; k < LIMB_SIDES; k++) {
		const a = i * ring + k, b = a + 1, c = a + ring, d = c + 1;
		triangles.push(a, b, d, a, d, c);
	}
	add(mesh, points, normals, uvs, triangles);
}

/** A cluster of leaves: a square that hangs down around its middle, seen from both sides. */
function addLeaves(mesh, { at, up, width, turn }) {
	const top = vec(up).normalize(), middle = vec(at);
	const right = new Vector3(0, 1, 0).cross(top).normalize(), ahead = top.clone().cross(right);
	const [u0, v0, u1, v1] = LEAVES;
	const points = [middle.clone().addScaledVector(top, DOME * width * 0.5)], normals = [top.clone()], uvs = [[(u0 + u1) / 2, (v0 + v1) / 2]];
	[[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
		const angle = turn + (i + 0.5) * Math.PI / 2;
		const out = right.clone().multiplyScalar(Math.cos(angle)).addScaledVector(ahead, Math.sin(angle));
		points.push(middle.clone().addScaledVector(out, width * Math.SQRT1_2).addScaledVector(top, -DOME * width * 0.5));
		normals.push(top.clone().addScaledVector(out, 0.7).normalize());
		uvs.push([u0 + (u1 - u0) * u, v0 + (v1 - v0) * v]);
	});
	const front = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1];
	add(mesh, points, normals, uvs, front);
	add(mesh, points, normals.map((n) => n.clone().negate()), uvs, [...front].reverse());
}

const models = new Map(Object.entries(BRANCHES).map(([name, { limbs, leaves }]) => {
	const mesh = new Mesh();
	for (const limb of limbs) addLimb(mesh, limb);
	for (const cluster of leaves) addLeaves(mesh, cluster);
	return [name, mesh];
}));
saveTreeModels(models, 'batch_trees_leafy');
