// Shared by the two shape lists (collisionEditor.js, splashEditor.js).

import { Vector3 } from 'three';

const round = (v) => Math.round(v * 1000) / 1000 || 0;

const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const FACES = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
const corner = (i) => new Vector3(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5);

/** A box of size 1: line segments (pairs of points) and triangles (triples). */
const BOX = {
	segments: EDGES.flat().map(corner),
	triangles: FACES.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]).map(corner),
};

/**
 * A slider with a number field: [label, slider min, slider max, step, value, onSet(value), least?, most?]. Numbers
 * beyond the slider's ends can be typed; least and most are hard limits.
 */
function numberRow([label, lo, hi, step, value, onSet, least = -Infinity, most = Infinity], onEdited) {
	const row = document.createElement('label');
	row.className = 'le-row';
	row.innerHTML = `<span>${label}</span><input type="range" min="${lo}" max="${hi}" step="${step}"><input type="number" step="${step}">`;
	const [range, num] = row.querySelectorAll('input');
	range.value = num.value = value;
	const set = (text, from) => {
		let v = parseFloat(text);
		if (!isFinite(v)) return;
		v = Math.min(most, Math.max(least, v));
		if (from !== range) range.value = v;
		if (+num.value !== v || from !== num) num.value = v;
		onSet(v);
		onEdited();
	};
	range.addEventListener('input', () => set(range.value, range));
	num.addEventListener('change', () => set(num.value, num));
	return row;
}

export { BOX, numberRow, round };
