// Walks through a vehicle's rooms without the game: from the first point of its ROOMS list, as the pilot (movement_pilot)
// would, over the boxes of its physical document.
//
//   node tools/content/interiors/interiorCheck.mjs <vehicle id> [--draw folder]
//
//   - every room's point is reached on foot
//   - there is no edge to fall from. Boxes of the part "deck" lie in the hull's flight deck, which goes on around them
//   - what is seen and what is solid agree: no walking through walls, no invisible ones, feet on the floor
//
// --draw: a plan of each floor as PNG: green what can be walked on, grey the boxes, red the model. Exit code 1 when a room
// is not reached or something can be fallen from; differences between model and boxes are listed for a look.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { Drawing } from './drawing.mjs';
import { boxCut, boxMatrix, boxesOf } from './boxes.mjs';
import { readDoc, readModel } from './shipMesh.mjs';

const CELL = 0.1;             // m: the grid that is walked
const FALL = 0.35;            // m: a lower floor than this below is an edge
const REACH = 1.5;            // m: how far around the feet model and boxes are compared
const SEEN_MARGIN = 0.2;      // m they may differ by
const OUTSIDE = 'deck';       // part of the boxes that stand for the flight deck

const point = new Vector3();

class Box {
	constructor(child) {
		this.child = child;
		this.part = child.part;
		const { pos, rot } = child;
		this.half = child.scale.map((v) => v / 2);
		this.inverse = boxMatrix({ pos, rot, scale: [1, 1, 1] }).invert();
		const radius = Math.hypot(...this.half);
		this.pos = pos;
		this.radius = radius;
	}

	/** From a point to the box, 0 inside. */
	distance(x, y, z) {
		point.set(x, y, z).applyMatrix4(this.inverse);
		return Math.hypot(...[point.x, point.y, point.z].map((v, k) => Math.max(0, Math.abs(v) - this.half[k])));
	}

	/** Where a ray enters and leaves it, or null. */
	ray(origin, dir) {
		const o = point.fromArray(origin).applyMatrix4(this.inverse).toArray();
		const d = point.fromArray(dir).transformDirection(this.inverse).toArray();
		let near = -Infinity, far = Infinity;
		for (let k = 0; k < 3; k++) {
			if (Math.abs(d[k]) < 1e-9) { if (Math.abs(o[k]) > this.half[k]) return null; continue; }
			const a = (-this.half[k] - o[k]) / d[k], b = (this.half[k] - o[k]) / d[k];
			near = Math.max(near, Math.min(a, b));
			far = Math.min(far, Math.max(a, b));
		}
		return near <= far ? [near, far] : null;
	}
}

/** The nearest hit of a ray on triangles within a length. */
function rayTriangles(list, o, d, length) {
	let best = length;
	for (const { p, t } of list) {
		const ax = p[t], ay = p[t + 1], az = p[t + 2];
		const e = [p[t + 3] - ax, p[t + 4] - ay, p[t + 5] - az], f = [p[t + 6] - ax, p[t + 7] - ay, p[t + 8] - az];
		const h = [d[1] * f[2] - d[2] * f[1], d[2] * f[0] - d[0] * f[2], d[0] * f[1] - d[1] * f[0]];
		const det = e[0] * h[0] + e[1] * h[1] + e[2] * h[2];
		if (Math.abs(det) < 1e-9) continue;
		const s = [o[0] - ax, o[1] - ay, o[2] - az], u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
		if (u < 0 || u > 1) continue;
		const q = [s[1] * e[2] - s[2] * e[1], s[2] * e[0] - s[0] * e[2], s[0] * e[1] - s[1] * e[0]];
		const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
		if (v < 0 || u + v > 1) continue;
		const w = (f[0] * q[0] + f[1] * q[1] + f[2] * q[2]) / det;
		if (w > 1e-4 && w < best) best = w;
	}
	return best;
}

export function walkRooms(vehicleId) {
	const vehicle = readDoc(vehicleId), physical = readDoc(vehicle.physical), body = readDoc('movement_pilot').body;
	const group = vehicle.points.map(readDoc).find(({ entry_id }) => entry_id === 'ROOMS');
	if (!group) throw new Error(`${vehicleId} has no ROOMS points`);
	const rooms = readDoc(group.file).items.map(readDoc);
	const boxes = boxesOf(physical).map((child) => new Box(child));

	const near = (x, y, z, reach) => boxes.filter((b) => Math.hypot(b.pos[0] - x, b.pos[1] - y, b.pos[2] - z) < b.radius + reach);
	/** The highest floor at a place that is at most "up" above y: {y, part}. */
	const floorAt = (x, y, z, up, list) => {
		let best = null;
		for (const box of list) {
			const hit = box.ray([x, y + up, z], [0, -1, 0]);
			if (!hit || hit[1] < 0) continue;
			const top = y + up - Math.max(0, hit[0]);
			if (best === null || top > best.y) best = { y: top, part: box.part, inside: hit[0] < 0 };
		}
		return best;
	};
	const fits = (x, y, z, list) => {
		const low = y + body.step_height + body.radius, high = y + body.height - body.radius;
		for (let i = 0; i <= 6; i++) if (list.some((b) => b.distance(x, low + (high - low) * i / 6, z) < body.radius - 0.005)) return false;
		return true;
	};

	const key = (i, j, y) => `${i},${j},${Math.round(y / 0.5)}`;
	const reached = new Map(), edges = [];
	const start = rooms[0].pos, queue = [];
	const visit = (i, j, y) => {
		const x = i * CELL, z = j * CELL, list = near(x, y + 1, z, 1.5);
		const floor = floorAt(x, y, z, body.step_height, list);
		if (floor?.inside) return 'wall';
		if (!floor || floor.y < y - FALL) return fits(x, y, z, list) ? 'edge' : 'wall';
		const at = key(i, j, floor.y);
		if (reached.has(at)) return 'known';
		if (!fits(x, floor.y, z, list)) return 'wall';
		const cell = { i, j, x, y: floor.y, z, part: floor.part };
		reached.set(at, cell);
		queue.push(cell);
		return 'floor';
	};
	if (visit(Math.round(start[0] / CELL), Math.round(start[2] / CELL), start[1]) !== 'floor') throw new Error(`No room to stand at ${rooms[0].entry_id}`);
	while (queue.length) {
		const { i, j, y, part } = queue.pop();
		if (reached.size > 200000) throw new Error('The way leads out of the rooms: more than 2000 m2 reached');
		for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (visit(i + di, j + dj, y) === 'edge' && part !== OUTSIDE) edges.push([(i + di) * CELL, y, (j + dj) * CELL]);
	}
	const cells = [...reached.values()];
	const missing = rooms.filter(({ pos }) => !cells.some((c) => Math.abs(c.x - pos[0]) < CELL && Math.abs(c.z - pos[2]) < CELL && Math.abs(c.y - pos[1]) < 0.15)).map((r) => r.entry_id);
	return { vehicle, rooms, boxes, cells, edges, missing };
}

/** The way on foot between two rooms (their ids), well clear of walls where there is room: [[x, y, z], ...], about a metre apart. */
export function routeBetween({ rooms, cells }, from, to) {
	const at = new Map(cells.map((c) => [`${c.i},${c.j}`, []]));
	for (const c of cells) at.get(`${c.i},${c.j}`).push(c);
	const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
	const next = (c) => SIDES.map(([i, j]) => (at.get(`${c.i + i},${c.j + j}`) || []).find((n) => Math.abs(n.y - c.y) < FALL));
	let ring = cells.filter((c) => { c.clear = Infinity; c.cost = Infinity; c.before = null; return next(c).includes(undefined); });
	for (let d = 1; ring.length; d++) {
		for (const c of ring) c.clear = d;
		ring = [...new Set(ring.flatMap(next))].filter((c) => c && c.clear === Infinity);
	}
	const cellOf = (id) => { const { pos } = rooms.find((r) => r.entry_id === id); return cells.reduce((best, c) => (Math.hypot(c.x - pos[0], (c.y - pos[1]) * 3, c.z - pos[2]) < Math.hypot(best.x - pos[0], (best.y - pos[1]) * 3, best.z - pos[2]) ? c : best)); };
	const goal = cellOf(to), buckets = [[cellOf(from)]];
	buckets[0][0].cost = 0;
	for (let cost = 0; cost < buckets.length; cost++) for (const c of buckets[cost] || []) {
		if (c.cost !== cost) continue;
		for (const n of next(c)) {
			const total = n ? cost + 1 + Math.round(12 / n.clear) : Infinity;
			if (n && total < n.cost) { n.cost = total; n.before = c; (buckets[total] ||= []).push(n); }
		}
	}
	const way = [];
	for (let c = goal; c; c = c.before) way.unshift([c.x, c.y, c.z]);
	return way.filter((_, n) => n % 8 === 0 || n === way.length - 1);
}

/** Where the model and the boxes differ around what is walked on: [{kind, at, towards, by}], the largest of each square metre. */
export function compareSeen({ vehicle, boxes, cells }) {
	const triangles = readModel(vehicle.model).filter(({ file }) => !/hull/.test(file)).flatMap(({ triangles: p }) => Array.from({ length: p.length / 9 }, (_, n) => ({ p, t: n * 9 })));
	const found = new Map();
	const note = (kind, cell, y, towards, by) => {
		const at = `${kind} ${Math.round(cell.x)} ${Math.round(cell.y)} ${Math.round(cell.z)}`;
		if (!found.has(at) || found.get(at).by < by) found.set(at, { kind, at: [cell.x, y, cell.z], towards, by });
	};
	const sparse = cells.filter(({ i, j }) => i % 4 === 0 && j % 4 === 0);
	for (const cell of sparse) {
		const { x, y, z } = cell, reach = REACH + 2;
		const close = triangles.filter(({ p, t }) => [[0, x], [1, y + 1], [2, z]].every(([k, v]) => Math.min(p[t + k], p[t + 3 + k], p[t + 6 + k]) < v + reach && Math.max(p[t + k], p[t + 3 + k], p[t + 6 + k]) > v - reach));
		const around = boxes.filter((b) => Math.hypot(b.pos[0] - x, b.pos[1] - y, b.pos[2] - z) < b.radius + reach);
		const solid = (o, d, length) => around.reduce((best, b) => { const hit = b.ray(o, d); return hit && hit[1] > 0 ? Math.min(best, Math.max(0, hit[0])) : best; }, length);
		const down = [x, y + 0.6, z], floorSeen = 0.6 - rayTriangles(close, down, [0, -1, 0], 2);
		if (Math.abs(floorSeen) > 0.12 && cell.part !== OUTSIDE) note(floorSeen > 0 ? 'feet in the floor' : 'feet above the floor', cell, y, [0, -1, 0], Math.abs(floorSeen));
		for (const height of [0.6, 1.3]) for (let n = 0; n < 8; n++) {
			const d = [Math.round(Math.cos(n * Math.PI / 4) * 1e6) / 1e6, 0, Math.round(Math.sin(n * Math.PI / 4) * 1e6) / 1e6], o = [x + 0.011, y + height, z + 0.013];
			const seen = rayTriangles(close, o, d, REACH), wall = solid(o, d, REACH);
			if (wall - seen > SEEN_MARGIN) {
				// Past the edge of a doorway both are right: what counts is that there is a box at what is seen.
				const hit = o.map((v, k) => v + d[k] * seen), off = Math.min(...around.map((b) => b.distance(...hit)));
				if (off > SEEN_MARGIN) note('walks through', cell, y + height, d, off);
			} else if (seen - wall > SEEN_MARGIN + 0.3 && !around.some((b) => /_furniture$/.test(b.part) && b.distance(...o.map((v, k) => v + d[k] * (wall + 0.001))) < 0.001)) note('invisible wall', cell, y + height, d, seen - wall);
		}
	}
	return [...found.values()].sort((a, b) => b.by - a.by);
}

function draw({ vehicle, boxes, cells, rooms }, folder) {
	const parts = readModel(vehicle.model).filter(({ file }) => !/hull/.test(file));
	const X = [Math.min(...cells.map((c) => c.x)) - 2, Math.max(...cells.map((c) => c.x)) + 2], Z = [Math.min(...cells.map((c) => c.z)) - 2, Math.max(...cells.map((c) => c.z)) + 2];
	for (const { entry_id, pos } of rooms) {
		const d = new Drawing(X, Z, 36), at = pos[1] + 1;
		d.grid();
		for (const box of boxes) { const o = boxCut(box.child, 'y', at).map((q) => [q[0], q[2]]); if (o.length > 2) d.fill(o, [120, 120, 130], 0.5); }
		for (const c of cells) if (Math.abs(c.y - pos[1]) < 1.9) d.fill([[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => [c.x + (a - 0.5) * CELL, c.z + (b - 0.5) * CELL]), [40, 190, Math.max(0, Math.min(255, 90 + (c.y - pos[1]) * 90))], 0.7);
		for (const { triangles: p } of parts) for (let t = 0; t < p.length; t += 9) {
			const q = [];
			for (let i = 0; i < 3; i++) { const a = t + i * 3, b = t + (i + 1) % 3 * 3, da = p[a + 1] - at, db = p[b + 1] - at; if (da < 0 !== db < 0) { const f = da / (da - db); q.push([p[a] + (p[b] - p[a]) * f, p[a + 2] + (p[b + 2] - p[a + 2]) * f]); } }
			if (q.length === 2) d.line(q[0], q[1], [200, 20, 20]);
		}
		d.labels();
		const file = path.join(folder, `${entry_id.toLowerCase()}.png`);
		d.save(file);
		console.log(file);
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const id = process.argv[2], folder = process.argv[process.argv.indexOf('--draw') + 1];
	const walked = walkRooms(id);
	for (const { entry_id } of walked.rooms) console.log(`${entry_id}: ${walked.missing.includes(entry_id) ? 'NOT REACHED' : 'reached'}`);
	const area = {};
	for (const { part = 'other' } of walked.cells) area[part] = (area[part] || 0) + CELL * CELL;
	console.log('walked on, by the part below the feet: ' + Object.entries(area).map(([part, m2]) => `${part} ${m2.toFixed(0)} m2`).join(', '));
	console.log(`edges to fall from: ${walked.edges.length}` + walked.edges.slice(0, 8).map((e) => `\n  at ${e.map((v) => v.toFixed(1)).join(', ')}`).join(''));
	if (process.argv.includes('--draw')) draw(walked, folder);
	const differences = compareSeen(walked);
	console.log(`differences between model and boxes: ${differences.length}`);
	for (const { kind, at, towards, by } of differences.slice(0, 40)) console.log(`  ${kind} by ${by.toFixed(2)} m, at ${at.map((v) => v.toFixed(1)).join(', ')} towards ${towards.map((v) => v.toFixed(1)).join(', ')}`);
	if (walked.missing.length || walked.edges.length) process.exitCode = 1;
}
