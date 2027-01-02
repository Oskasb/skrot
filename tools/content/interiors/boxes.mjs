// The boxes of a physical document: { pos, rot, scale } in the vehicle's axes, as physics builds them.

import { Euler } from '../../../libs/three/math/Euler.js';
import { Matrix4 } from '../../../libs/three/math/Matrix4.js';
import { Quaternion } from '../../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';

export const boxesOf = (physical) => physical.shapes.flatMap((shape) => shape.children || []).filter((child) => child.shape === 'box');

const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new Vector3(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5));
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

export function boxMatrix({ pos = [0, 0, 0], rot = [0, 0, 0], scale }) {
	return new Matrix4().compose(new Vector3(...pos), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(...scale));
}

/** The outline of a box where a plane across an axis ("x", "y", "z") cuts it: corners in order, none when it does not. */
export function boxCut(box, axis, at) {
	const k = 'xyz'.indexOf(axis), others = [0, 1, 2].filter((i) => i !== k);
	const corners = CORNERS.map((c) => c.clone().applyMatrix4(boxMatrix(box)).toArray());
	const points = [];
	for (const [a, b] of EDGES) {
		const da = corners[a][k] - at, db = corners[b][k] - at;
		if ((da < 0) !== (db < 0)) points.push(corners[a].map((v, i) => v + (corners[b][i] - v) * da / (da - db)));
	}
	const mid = others.map((i) => points.reduce((sum, p) => sum + p[i], 0) / (points.length || 1));
	const angle = (p) => Math.atan2(p[others[1]] - mid[1], p[others[0]] - mid[0]);
	return points.sort((a, b) => angle(a) - angle(b));
}
