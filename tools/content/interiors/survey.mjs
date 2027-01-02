// Measures the inside of a vehicle's model before rooms are made in it. In the vehicle's axes, metres.
//
//   node tools/content/interiors/survey.mjs <model id> levels  [--x a,b] [--y a,b] [--z a,b]       horizontal faces by height
//   node tools/content/interiors/survey.mjs <model id> plan <y> --out plan.png [--x ..] [--z ..]   cut at a height, from above
//   node tools/content/interiors/survey.mjs <model id> section x|z <at> --out s.png [...]          upright cut
//
// Cuts: red walls of the model, blue glass. A plan also shades what can be stood on below it, within --under (2 m):
// lighter is higher. --physical <id> [--all] draws the boxes of a physical document over it in green. --scale: pixels per m.

import { Drawing } from './drawing.mjs';
import { readDoc, readModel, triangleNormal } from './shipMesh.mjs';
import { boxCut, boxesOf } from './boxes.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const range = (name, fallback) => { const value = option(name); return value ? value.split(',').map(Number) : fallback; };
const [modelId, what, ...rest] = args;
const parts = readModel(modelId);

const bounds = { x: [1e9, -1e9], y: [1e9, -1e9], z: [1e9, -1e9] };
for (const { file, triangles } of parts) {
	if (/hull/.test(file)) continue;
	triangles.forEach((v, i) => { const b = bounds['xyz'[i % 3]]; b[0] = Math.min(b[0], v); b[1] = Math.max(b[1], v); });
}
const X = range('x', bounds.x), Y = range('y', bounds.y), Z = range('z', bounds.z);
const within = (p, t) => [0, 3, 6].some((o) => p[t + o] >= X[0] && p[t + o] <= X[1] && p[t + o + 1] >= Y[0] && p[t + o + 1] <= Y[1] && p[t + o + 2] >= Z[0] && p[t + o + 2] <= Z[1]);

function levels() {
	const byHeight = new Map();
	for (const { triangles: p } of parts) for (let t = 0; t < p.length; t += 9) {
		const n = triangleNormal(p, t);
		if (Math.abs(n.y) < 0.98 || !within(p, t)) continue;
		const y = ((p[t + 1] + p[t + 4] + p[t + 7]) / 3).toFixed(2);
		if (!byHeight.has(y)) byHeight.set(y, { up: 0, down: 0, lo: [1e9, 1e9], hi: [-1e9, -1e9] });
		const level = byHeight.get(y);
		level[n.y > 0 ? 'up' : 'down'] += n.area;
		for (const o of [0, 3, 6]) [p[t + o], p[t + o + 2]].forEach((v, k) => { level.lo[k] = Math.min(level.lo[k], v); level.hi[k] = Math.max(level.hi[k], v); });
	}
	const least = Number(option('area', 3));
	for (const [y, { up, down, lo, hi }] of [...byHeight].sort((a, b) => a[0] - b[0])) {
		if (up + down >= least) console.log(`y ${y.padStart(6)}  up ${up.toFixed(1).padStart(6)} m2  down ${down.toFixed(1).padStart(6)} m2  x ${lo[0].toFixed(1)} .. ${hi[0].toFixed(1)}  z ${lo[1].toFixed(1)} .. ${hi[1].toFixed(1)}`);
	}
}

/** axis: the one cut across. u, v: the axes drawn. */
function cut(axis, at, u, v, uRange, vRange) {
	const k = 'xyz'.indexOf(axis), iu = 'xyz'.indexOf(u), iv = 'xyz'.indexOf(v);
	const drawing = new Drawing(uRange, vRange, Number(option('scale', 40)));
	const under = Number(option('under', 2));
	if (axis === 'y') {
		const floors = [];
		for (const { triangles: p } of parts) for (let t = 0; t < p.length; t += 9) {
			const y = (p[t + 1] + p[t + 4] + p[t + 7]) / 3;
			if (y < at && y > at - under && Math.abs(triangleNormal(p, t).y) > 0.6) floors.push([y, p, t]);
		}
		floors.sort((a, b) => a[0] - b[0]);
		for (const [y, p, t] of floors) { const c = 150 + 90 * (1 - (at - y) / under); drawing.fill([0, 3, 6].map((o) => [p[t + o + iu], p[t + o + iv]]), [c, c, c * 0.8]); }
	}
	drawing.grid();
	if (option('physical')) {
		for (const box of boxesOf(readDoc(option('physical')))) {
			const outline = boxCut(box, axis, at);
			if (outline.length > 2) { const points = outline.map((q) => [q[iu], q[iv]]); drawing.fill(points, [0, 190, 70], 0.35); points.forEach((q, i) => drawing.line(q, points[(i + 1) % points.length], [0, 130, 40])); }
		}
	}
	for (const { triangles: p, glass } of parts) for (let t = 0; t < p.length; t += 9) {
		const crossing = [];
		for (let i = 0; i < 3; i++) {
			const a = t + i * 3, b = t + ((i + 1) % 3) * 3, da = p[a + k] - at, db = p[b + k] - at;
			if ((da < 0) !== (db < 0)) { const f = da / (da - db); crossing.push([p[a + iu] + (p[b + iu] - p[a + iu]) * f, p[a + iv] + (p[b + iv] - p[a + iv]) * f]); }
		}
		if (crossing.length === 2) drawing.line(...crossing, glass ? [0, 90, 255] : [210, 20, 20], 2);
	}
	drawing.labels();
	drawing.save(option('out'));
	console.log(`${option('out')}: ${u} ${uRange.map((n) => n.toFixed(1)).join(' .. ')}, ${v} ${vRange.map((n) => n.toFixed(1)).join(' .. ')}`);
}

if (what === 'levels') levels();
else if (what === 'plan') cut('y', Number(rest[0]), 'x', 'z', X, Z);
else if (what === 'section') rest[0] === 'x' ? cut('x', Number(rest[1]), 'z', 'y', Z, Y) : cut('z', Number(rest[1]), 'x', 'y', X, Y);
else throw new Error('levels, plan or section');
