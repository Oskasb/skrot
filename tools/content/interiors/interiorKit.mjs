// Makes rooms in a vehicle: collision boxes for its physical document, and one model of what the vehicle's own lacks
// (stairs, walls, furniture). Everything is in the vehicle's axes, in metres: +Z the bow, +X port. See enterprise.mjs.
//
//   solid()            collision only: where the vehicle's model has the floor, wall or block already
//   room()             collision walls along the outline of a room the model has, with doorways
//   slab()             a box that is both seen and solid, with a doorway in it if wanted
//   flight()           stairs: steps to see, a ramp to walk on
//   solidAround()      the same with a shaft left free in it
//   put()              furniture of the airport's tower (towerModels.mjs) and of a bridge (shipModels.mjs), solid unless
//                      told otherwise
//
// Each box has a "part", the room or block it belongs to: what the next run replaces, and what the check reports.

import fs from 'node:fs';
import path from 'node:path';
import { Euler } from '../../../libs/three/math/Euler.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { formatJson } from '../jsonFormat.js';
import { Kit } from '../props/modelKit.mjs';
import { Mesh, writeGlb } from '../props/proxyMesh.mjs';
import { models as towerModels } from '../props/towerModels.mjs';
import { findFile, ROOT } from './shipMesh.mjs';
import { models as shipModels } from './shipModels.mjs';

const models = { ...towerModels, ...shipModels };

export const PORT = 0, STARBOARD = Math.PI, AFT = Math.PI / 2, BOW = -Math.PI / 2; // what furniture faces

const WALL = 0.25;      // m: how thick collision walls are; thinner ones let a fast body through
const STEP = 0.18;      // m: about the height of a step
const TILE = 2;         // m of a surface that a tile of the atlas covers
const round = (v) => Math.round(v * 1000) / 1000 || 0;

export class Interior {
	constructor() {
		this.boxes = [];
		this.seen = new Mesh();
		this.openings = [];  // to cut in the vehicle's model: [lowest corner, highest corner]
		this.part = '';
	}

	/** What follows belongs to this room or block. */
	in(part) {
		this.part = part;
		return this;
	}

	box(pos, scale, rot = [0, 0, 0], part = this.part) {
		if (scale.some((v) => v <= 0)) throw new Error(`${this.part}: a box of ${scale}`);
		this.boxes.push({ shape: 'box', part, scale: scale.map(round), rot: rot.map((v) => Math.round(v * 1e5) / 1e5 || 0), pos: pos.map(round) });
		return this;
	}

	solid(lo, hi) {
		return this.box(lo.map((v, k) => (v + hi[k]) / 2), lo.map((v, k) => hi[k] - v));
	}

	/** A solid block with an upright shaft through it: [[x0, z0], [x1, z1]], which may reach past its sides. */
	solidAround(lo, hi, [[x0, z0], [x1, z1]]) {
		const part = (a, b) => { if (b[0] - a[0] > 0.01 && b[1] - a[1] > 0.01) this.solid([a[0], lo[1], a[1]], [b[0], hi[1], b[1]]); };
		part([lo[0], lo[2]], [hi[0], z0]);
		part([lo[0], z1], [hi[0], hi[2]]);
		part([lo[0], z0], [x0, Math.min(z1, hi[2])]);
		part([x1, z0], [hi[0], Math.min(z1, hi[2])]);
		return this;
	}

	/**
	 * Collision walls along a room's outline, [[x, z], ...] as measured on its inner faces, from y0 to y1. They stand
	 * outside of it. doors: {at: [x, z] on a wall, width, height}.
	 */
	room(outline, y0, y1, doors = []) {
		const area = outline.reduce((sum, [x, z], i) => { const [u, v] = outline[(i + 1) % outline.length]; return sum + x * v - u * z; }, 0);
		outline.forEach((a, i) => {
			const b = outline[(i + 1) % outline.length];
			const length = Math.hypot(b[0] - a[0], b[1] - a[1]), dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
			const out = area > 0 ? [dir[1], -dir[0]] : [-dir[1], dir[0]];
			const yaw = Math.atan2(-dir[1], dir[0]);
			const piece = (from, to, low, high) => {
				if (to - from < 0.01 || high - low < 0.01) return;
				const mid = (from + to) / 2;
				this.box([a[0] + dir[0] * mid + out[0] * WALL / 2, (low + high) / 2, a[1] + dir[1] * mid + out[1] * WALL / 2], [to - from, high - low, WALL], [0, yaw, 0]);
			};
			let from = 0;
			const here = doors.map((door) => ({ ...door, along: (door.at[0] - a[0]) * dir[0] + (door.at[1] - a[1]) * dir[1], off: Math.abs((door.at[0] - a[0]) * out[0] + (door.at[1] - a[1]) * out[1]) }))
				.filter(({ along, off }) => off < 0.2 && along > 0 && along < length).sort((p, q) => p.along - q.along);
			for (const { along, width, height } of here) {
				piece(from, along - width / 2, y0, y1);
				piece(along - width / 2, along + width / 2, y0 + height, y1);
				from = along + width / 2;
			}
			piece(from, length, y0, y1);
		});
		return this;
	}

	/** What is drawn, from a Kit in the vehicle's axes. */
	draw(kit) {
		const { seen } = this;
		for (const { points, uvs, normal } of kit.faces) {
			const first = seen.position.length / 3;
			points.forEach((p, i) => { seen.position.push(p.x, p.y, p.z); seen.normal.push(normal.x, normal.y, normal.z); seen.uv.push(...uvs[i]); });
			for (let i = 2; i < points.length; i++) seen.index.push(first, first + i - 1, first + i);
		}
		return this;
	}

	/** A box to see, its tiles at their own size. */
	drawBox(lo, hi, tiles) {
		const size = lo.map((v, k) => hi[k] - v), times = (v) => Math.max(1, Math.round(v / TILE));
		const [x, y, z] = size.map(times);
		return this.draw(new Kit().box(lo.map((v, k) => (v + hi[k]) / 2), size, tiles, { px: [z, y], nx: [z, y], pz: [x, y], nz: [x, y], py: [x, z], ny: [x, z] }));
	}

	/** A box to see and to walk into. door: [[from, to] along its length, top], from its own bottom upwards. */
	slab(lo, hi, tiles, door = null) {
		if (door) {
			const [[from, to], top] = door, k = hi[0] - lo[0] > hi[2] - lo[2] ? 0 : 2;
			const part = (a, b, y) => { const p = [...lo], q = [...hi]; p[k] = a; q[k] = b; p[1] = y; if (b > a && q[1] > y) this.slab(p, q, tiles); };
			part(lo[k], from, lo[1]);
			part(to, hi[k], lo[1]);
			part(from, to, top);
			return this;
		}
		return this.solid(lo, hi).drawBox(lo, hi, tiles);
	}

	/**
	 * Stairs along x, from [x0, y0] up to [x1, y1], between z0 and z1. What is walked on is a ramp through the middle of
	 * the steps, so nothing catches the feet.
	 */
	flight([x0, y0], [x1, y1], [z0, z1], { step = 'indoorGrey', edge = 'dark' } = {}) {
		const count = Math.round((y1 - y0) / STEP), rise = (y1 - y0) / count, tread = (x1 - x0) / count, width = z1 - z0, mid = (z0 + z1) / 2;
		const kit = new Kit();
		for (let i = 0; i < count; i++) {
			const x = x0 + (i + 0.5) * tread, top = y0 + (i + 1) * rise;
			kit.box([x, top - rise / 2 - 0.1, mid], [Math.abs(tread), rise + 0.2, width], { all: step, py: step });
			kit.box([x0 + i * tread + Math.sign(tread) * 0.02, top + 0.003, mid], [0.05, 0.008, width], { all: edge });
		}
		this.draw(kit);
		const from = [x0, y0 + rise / 2], to = [x1 - tread / 2, y1], run = to[0] - from[0];
		const length = Math.hypot(run, to[1] - from[1]), slope = Math.atan2(to[1] - from[1], Math.abs(run)) * Math.sign(run), thick = 0.2;
		const down = [Math.sin(slope) * thick / 2, -Math.cos(slope) * thick / 2];
		return this.box([(from[0] + to[0]) / 2 + down[0], (from[1] + to[1]) / 2 + down[1], mid], [length, thick, width], [0, 0, slope]);
	}

	/** A model of towerModels.mjs or shipModels.mjs with its foot there. size: other than its own (null: keep). solid: false for what is flat or on the wall. */
	put(name, pos, facing = PORT, { size = [], solid = true } = {}) {
		const model = models[name];
		if (!model) throw new Error(`No model ${name}; there are ${Object.keys(models).join(', ')}`);
		const scale = model.size.map((v, k) => size[k] ?? v), turn = new Euler(0, facing, 0);
		const middle = new Vector3(...model.centre.map((v, k) => v * scale[k] / model.size[k])).applyEuler(turn).add(new Vector3(...pos));
		const { seen } = this, first = seen.position.length / 3, { mesh } = model, v = new Vector3();
		for (let i = 0; i < mesh.position.length; i += 3) {
			seen.position.push(...v.set(mesh.position[i] * scale[0], mesh.position[i + 1] * scale[1], mesh.position[i + 2] * scale[2]).applyEuler(turn).add(middle).toArray());
			seen.normal.push(...v.set(mesh.normal[i] / scale[0], mesh.normal[i + 1] / scale[1], mesh.normal[i + 2] / scale[2]).applyEuler(turn).normalize().toArray());
		}
		seen.uv.push(...mesh.uv);
		seen.index.push(...mesh.index.map((i) => i + first));
		return solid ? this.box(middle.toArray(), scale, [0, facing, 0], `${this.part}_furniture`) : this;
	}

	/** An opening through the vehicle's own model, and a frame around it. axis: the way through it, "x" or "z". */
	opening(axis, [lo, hi], tile = 'indoorSteel') {
		this.openings.push([lo, hi]);
		const k = axis === 'x' ? 2 : 0, t = 0.08;
		const bar = (a, b, y0, y1) => { const p = [...lo], q = [...hi]; p[k] = a; q[k] = b; p[1] = y0; q[1] = y1; this.drawBox(p, q, tile); };
		bar(lo[k] - t, lo[k], lo[1], hi[1] + t);
		bar(hi[k], hi[k] + t, lo[1], hi[1] + t);
		bar(lo[k], hi[k], hi[1], hi[1] + t);
		return this;
	}

	/** Replaces the parts made before in a physical document, and the children named in "instead" (hulls that fill the rooms). */
	savePhysical(id, instead = []) {
		const file = findFile(`${id}.json`), text = fs.readFileSync(file, 'utf8'), doc = JSON.parse(text);
		const [shape] = doc.data.shapes;
		shape.children = [...shape.children.filter((child) => !child.part && !instead.includes(child.asset)), ...this.boxes];
		const out = formatJson(doc);
		fs.writeFileSync(file, text.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out);
		console.log(`${id}: ${this.boxes.length} boxes, ${shape.children.length} shapes in all`);
	}

	/** Writes what is drawn as a model. folder: below data/assets/models. */
	saveModel(name, folder) {
		if (this.seen.position.length / 3 > 65535) throw new Error(`${name}: too many vertices for one model`);
		console.log(`${name}: ${writeGlb(name, this.seen, path.join(ROOT, 'data/assets/models', folder))} triangles`);
	}
}
