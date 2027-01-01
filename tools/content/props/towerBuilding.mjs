// Makes building_tower_airport: a control tower to walk into. A ground floor with lobby, briefing room, pilots' lounge and
// equipment room, stairs up the shaft, and the control room with a gallery around it. Writes its models
// (towerModels.mjs), shapes, structures and the building. Run it again after a change here, then farModels.mjs:
//
//   node tools/content/props/towerBuilding.mjs && node tools/content/props/farModels.mjs
//
// In metres, y 0 is the ground, the entrance is towards -x. What was changed by hand in the props tool is overwritten.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Euler } from '../../../libs/three/math/Euler.js';
import { Quaternion } from '../../../libs/three/math/Quaternion.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { writeContent } from '../contentWrite.js';
import { saveColliders, saveModels } from './proxyMesh.mjs';
import { HOLE, PANE, RISE, RUN, glass, models } from './towerModels.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WORLD = 'data/json/assets/world/buildings';
const FOLDER = `${WORLD}/structures/towers/airport/tower`;
const ID = 'building_tower_airport';

const EAST = 0, WEST = Math.PI, NORTH = Math.PI / 2, SOUTH = -Math.PI / 2; // what a model faces: +x, -x, -z, +z

const FLOOR = 0.3;              // m: the ground floor
const CEILING = 4.8, ROOF = 5.3;
const HALF = 12, WALL = 0.3;    // of the ground floor's building
const SHAFT = 4.2, INNER = SHAFT - WALL;
const LEVEL = 2 * RISE, LEVELS = 9;
const CAB = FLOOR + LEVEL * LEVELS; // the control room's floor
const SLAB = 0.3;
const HEADER = CAB + 1 + PANE.height; // where its roof starts

// ------------------------------------------------------------------------------------------------ parts

const all = { ...models, ...glass };
const writes = [], overlaps = [];
const round = (v) => Math.round(v * 10000) / 10000 || 0;
const envelope = (schema, data) => ({ _meta: { $schema: `urn:skrot:${schema}`, lineage: { author: 'skrot', createdAt: '2027-01-01T12:00:00.000Z' }, status: 'DRAFT' }, data });
const write = (file, schema, data) => writes.push({ path: `${file}/${data.id}.json`, doc: envelope(schema, data) });

const turned = (rot, v) => new Vector3(...v).applyQuaternion(new Quaternion().setFromEuler(new Euler(...rot)));
const usedShapes = new Set();

class Structure {
	constructor(name, lods) {
		this.id = `structure_${name}`;
		this.lods = lods;
		this.entries = [];
	}

	/** Places a model with its foot there. size: of a unit box, or other than the model's own. */
	put(model, pos, { yaw = 0, tilt = 0, size = null, fixed = false } = {}) {
		const { size: own, centre, hull } = all[model];
		const scale = own.map((v, i) => size?.[i] ?? v);
		const rot = [0, yaw, tilt];
		const offset = turned(rot, centre.map((v, i) => v * scale[i] / own[i]));
		const shape = `shape_${model}${fixed ? '_fixed' : ''}`;
		if (!usedShapes.has(shape)) {
			usedShapes.add(shape);
			write(`${WORLD}/shapes`, 'world:BuildingShape', { id: shape, batched: `batched_${model}`, physical: fixed ? 'physical_static_box_1' : hull ? `physical_${model}` : 'physical_dynamic_box_1' });
			if (hull) write('data/json/assets/physical', 'physics:PhysicalShape', { id: `physical_${model}`, shape: 'mesh', asset: `collider_${model}`, scale: [1, 1, 1], convex: true, mass: 200, friction: 2.9 });
		}
		this.entries.push({ shape, pos: pos.map((v, i) => v + offset.getComponent(i)).map(round), rot: rot.map(round), scale: scale.map(round), hull });
		return this;
	}

	/** A box between two corners, its faces as the model has them (yaw 0 or 180 degrees), or turned: its +x side to yaw. */
	fill(model, [x0, y0, z0], [x1, y1, z1], { yaw = 0, ...more } = {}) {
		const across = Math.abs(Math.sin(yaw)) > 0.5;
		const size = across ? [z1 - z0, y1 - y0, x1 - x0] : [x1 - x0, y1 - y0, z1 - z0];
		return this.put(model, [(x0 + x1) / 2, y0, (z0 + z1) / 2], { yaw, size, ...more });
	}

	save() {
		const counts = {};
		const shapes = this.entries.map(({ shape, pos, rot, scale }) => {
			counts[shape] = (counts[shape] || 0) + 1;
			const id = `${this.id}__shapes_${shape}${counts[shape] > 1 ? `_${counts[shape]}` : ''}`;
			write(`${FOLDER}/${this.id}`, 'world:StructureShape', { id, entry_id: shape, pos, rot, scale });
			return id;
		});
		write(FOLDER, 'world:Structure', { id: this.id, shapes, lods: this.lods });
	}
}

const proxy = (batched, pos, scale, yaw = 0) => ({ batched: `batched_proxy_${batched}`, pos, rot: [0, yaw, 0], scale });
const HIDDEN_BELOW = (screen_size) => [{ screen_size, shapes: [] }]; // rooms: not seen from far away

const building = [];
const use = (structure, y = 0) => building.push({ structure, y });

// ------------------------------------------------------------------------------------------------ the ground floor's shell

const shellFar = [
	proxy('windows_metal_1', [0, 3, 0], [24, 6, 24]),
	proxy('box_metal', [-14.15, 3.1, 0], [4.3, 0.3, 7]),
	proxy('box_stone', [0, -0.35, 0], [24.6, 1.3, 24.6]),
];
const shell = new Structure('tower_ground_shell', [{ screen_size: 0.16, shapes: shellFar }]);
shell.fill('tower_floor', [-12.3, -1, -12.3], [12.3, FLOOR, 12.3], { fixed: true });
shell.fill('tower_floor', [-16.6, -1, -3.8], [-12.3, FLOOR / 2, 3.8], { fixed: true });

/** Walls with a strip of windows along a side: its outside towards yaw, from -half to half. */
function windowSide(yaw, half) {
	const at = (x, y, z) => { const p = turned([0, yaw, 0], [x, 0, z]); return [p.x, y, p.z]; };
	const length = 2 * half, bay = length / 5;
	shell.put('tower_band', at(HALF - WALL / 2, FLOOR, 0), { yaw, size: [WALL, 1.2, length] });
	shell.put('tower_band', at(HALF - WALL / 2, FLOOR + 3.6, 0), { yaw, size: [WALL, CEILING - FLOOR - 3.6, length] });
	for (let i = -2; i <= 2; i++) {
		shell.put('tower_frame_window', at(HALF - 0.1, FLOOR + 1.2, i * bay), { yaw, size: [null, null, bay] });
		shell.put('tower_glass', at(HALF - 0.18, FLOOR + 1.2, i * bay), { yaw, size: [0.03, 2.4, bay] });
	}
}
windowSide(NORTH, HALF);
windowSide(SOUTH, HALF);
windowSide(EAST, HALF - WALL);

const DOOR = 1.2, PORTAL = 2; // half the width of the way in, and of the whole entrance
const bay = (HALF - WALL - PORTAL) / 2;
for (const s of [-1, 1]) {
	for (const i of [0.5, 1.5]) {
		const z = s * (PORTAL + i * bay);
		shell.put('tower_frame_front', [-HALF + 0.1, FLOOR, z], { yaw: WEST, size: [null, null, bay] });
		shell.put('tower_glass', [-HALF + 0.18, FLOOR + 0.4, z], { yaw: WEST, size: [0.03, CEILING - FLOOR - 0.4, bay] });
	}
	// The sliding doors, open.
	const z = s * (DOOR + PORTAL) / 2;
	shell.put('tower_frame_door', [-HALF + 0.1, FLOOR, z], { yaw: WEST });
	shell.put('tower_glass', [-HALF + 0.18, FLOOR, z], { yaw: WEST, size: [0.03, 2.6, PORTAL - DOOR] });
	shell.fill('tower_steel', [-15.9, FLOOR / 2, s * 3.2 - 0.12], [-15.66, 3, s * 3.2 + 0.12]);
}
shell.fill('tower_wall', [-HALF, FLOOR + 2.6, -PORTAL], [-HALF + WALL, CEILING, PORTAL], { yaw: WEST });
shell.fill('tower_dark', [-16.3, 3, -3.5], [-HALF, 3.25, 3.5]);
shell.put('interior_sign_airport', [-16.1, 3.25, 0], { yaw: WEST });
shell.put('tower_lamp', [-14, 2.94, 0], { size: [0.6, 0.06, 2.4] });

// Roof
for (const s of [-1, 1]) {
	shell.fill('tower_roof_side', s < 0 ? [-12.3, CEILING, -12.3] : [SHAFT, CEILING, -12.3], s < 0 ? [-SHAFT, ROOF, 12.3] : [12.3, ROOF, 12.3], { yaw: s < 0 ? WEST : EAST });
	shell.fill('tower_roof_middle', s < 0 ? [-SHAFT, CEILING, -12.3] : [-SHAFT, CEILING, SHAFT], s < 0 ? [SHAFT, ROOF, -SHAFT] : [SHAFT, ROOF, 12.3]);
	shell.fill('tower_concrete', [-12.3, ROOF, s * 12.15 - 0.15], [12.3, ROOF + 0.7, s * 12.15 + 0.15]);
	shell.fill('tower_concrete', [s * 12.15 - 0.15, ROOF, -12], [s * 12.15 + 0.15, ROOF + 0.7, 12]);
}
shell.put('tower_aircon', [8, ROOF, -7.5]).put('tower_aircon', [8, ROOF, -4]).put('tower_aircon', [-8, ROOF, 8], { yaw: NORTH });
shell.put('tower_whip', [10.5, ROOF, 9]).put('tower_whip', [-10.5, ROOF, -10]);
use(shell);

// ------------------------------------------------------------------------------------------------ its rooms

const rooms = new Structure('tower_ground_rooms', HIDDEN_BELOW(0.3));
const DOORWAY = 2.3;
/** A partition along z (or x) with a doorway from a to b in it. */
function partition(along, at, from, to, a, b) {
	const t = 0.15;
	const piece = (p, q, y0, y1) => {
		const lo = along === 'z' ? [at, y0, p] : [p, y0, at], hi = along === 'z' ? [at + t, y1, q] : [q, y1, at + t];
		rooms.fill('tower_plaster', lo, hi);
	};
	piece(from, a, FLOOR, CEILING);
	piece(b, to, FLOOR, CEILING);
	piece(a, b, FLOOR + DOORWAY, CEILING);
}
const SIDE = HALF - WALL;
partition('z', -SHAFT, -SIDE, -SHAFT, -8.2, -6.8);
partition('z', -SHAFT, SHAFT, SIDE, 4.7, 6.1);
partition('x', -SHAFT, SHAFT, SIDE, 7.2, 8.6);
partition('x', SHAFT - 0.15, SHAFT, SIDE, 7.2, 8.6);
const on = (x, z, y = 0) => [x, FLOOR + y, z];
// Their doors stand open, against the wall.
rooms.put('interior_door', on(-3.99, -6.2), { yaw: EAST }).put('interior_door', on(-3.99, 6.7), { yaw: EAST });
rooms.put('interior_door', on(9.2, -4.23), { yaw: NORTH }).put('interior_door', on(9.2, 4.23), { yaw: SOUTH });
rooms.put('interior_sign_briefing', on(-4.24, -7.5, 2.5), { yaw: WEST }).put('interior_sign_lounge', on(-4.24, 5.4, 2.5), { yaw: WEST });
for (const [x, z] of [[-8.3, -8], [-8.3, -3.6], [-8.3, 3.6], [-8.3, 8], [-1, -8], [3.5, -8], [8.5, -8], [-1, 8], [3.5, 8], [8.5, 8], [8, -1.6], [8, 1.6]]) {
	rooms.put('tower_lamp', [x, CEILING - 0.06, z], { size: [0.5, 0.06, 2] });
}

// Lobby
rooms.put('interior_sign_tower', on(-4.24, -3.05, 2.5), { yaw: WEST });
rooms.put('interior_flight_board', on(-4.27, -0.35, 2.05), { yaw: WEST });
rooms.put('interior_bench', on(-4.6, -0.9), { yaw: WEST }).put('interior_bench', on(-4.6, 0.95), { yaw: WEST });
rooms.put('interior_elevator', on(-4.24, 2.9), { yaw: WEST });
rooms.put('interior_reception', on(-6.6, 8.6), { yaw: WEST }).put('interior_office_chair', on(-5.4, 8.5), { yaw: WEST });
rooms.put('interior_clock', on(-4.24, 8.6, 2.6), { yaw: WEST });
rooms.put('interior_monitor_data', on(-6.9, 9.6, 1.1), { yaw: EAST });
rooms.fill('tower_rug', on(-10.3, -11.2), on(-6.3, -6.2, 0.02));
rooms.put('interior_sofa', on(-8.3, -10.6, 0.02), { yaw: SOUTH }).put('interior_sofa', on(-8.3, -6.8, 0.02), { yaw: NORTH });
rooms.put('interior_coffee_table', on(-8.3, -8.7, 0.02), { yaw: NORTH });
rooms.put('interior_vending', on(-4.65, -5.4), { yaw: WEST });
rooms.put('interior_aircraft_model', on(-9.1, 4.6), { yaw: 2.6 });
rooms.put('interior_plant', on(-10.6, -10.8), { yaw: 1 }).put('interior_plant', on(-10.6, 10.6), { yaw: 2 }).put('interior_plant', on(-10.7, -2.9), { yaw: 3 });
rooms.put('interior_exit', on(-11.66, 0, 2.8), { yaw: EAST });
rooms.put('interior_poster', on(-4.24, -10, 1.3), { yaw: WEST });

// Briefing room: rows of chairs before the map, and a table to plan at
rooms.put('interior_map', on(-1.6, -4.24, 1), { yaw: NORTH }).put('interior_whiteboard', on(1.5, -4.24, 1.2), { yaw: NORTH });
rooms.put('interior_lectern', on(3.5, -5.3), { yaw: SOUTH });
for (let row = 0; row < 3; row++) for (let i = 0; i < 5; i++) rooms.put('interior_chair', on(-2 + i * 0.85, -7.4 - row * 1.15), { yaw: SOUTH });
rooms.fill('tower_rug', on(5.9, -11), on(10.9, -6, 0.02));
rooms.put('interior_map_table', on(8.4, -8.5, 0.02), { yaw: NORTH });
for (const [x, z, yaw] of [[7.7, -9.8, SOUTH], [9.1, -9.8, SOUTH], [7.7, -7.2, NORTH], [9.1, -7.2, NORTH]]) rooms.put('interior_chair', on(x, z, 0.02), { yaw });
rooms.put('interior_bookshelf', on(5.6, -4.4), { yaw: NORTH });

// Pilots' lounge
rooms.put('interior_kitchen', on(-0.6, 4.54), { yaw: SOUTH }).put('interior_fridge', on(1.75, 4.56), { yaw: SOUTH });
for (const [x, z] of [[-0.8, 8.4], [3, 8.4]]) {
	rooms.put('interior_table', on(x, z));
	for (const [dx, dz, yaw] of [[-0.95, 0, EAST], [0.95, 0, WEST], [0, -0.95, SOUTH], [0, 0.95, NORTH]]) rooms.put('interior_chair', on(x + dx, z + dz), { yaw });
}
rooms.fill('tower_rug', on(6.2, 5.8), on(11, 11, 0.02));
rooms.put('interior_sofa', on(8.6, 10.4, 0.02), { yaw: NORTH }).put('interior_sofa', on(10.5, 7.9, 0.02), { yaw: WEST }).put('interior_coffee_table', on(8.5, 8.6, 0.02), { yaw: NORTH });
rooms.put('interior_tv', on(5.7, 4.25, 1.3), { yaw: SOUTH });
rooms.put('interior_plant', on(5.2, 10.7), { yaw: 0.5 });
rooms.put('interior_poster', on(-4.01, 9.2, 1.3), { yaw: EAST });

// Equipment room
for (const z of [-2.9, -1, 0.9]) rooms.put('interior_lockers', on(4.46, z), { yaw: EAST });
rooms.put('interior_bench', on(6, -1.9), { yaw: EAST }).put('interior_bench', on(6, 0.1), { yaw: EAST });
for (const x of [9.9, 10.6, 11.3]) rooms.put('interior_rack', on(x, 3.68), { yaw: NORTH });
rooms.put('interior_bookshelf', on(10.5, -3.85), { yaw: SOUTH });
rooms.put('interior_extinguisher', on(4.4, 3.2));
use(rooms);

// ------------------------------------------------------------------------------------------------ the shaft

/** One turn of the stairs: from the landing on the side of -z up along +x, and back along -x. base: y 0. */
function shaftLevel(name, { entrance = false, top = false }) {
	const s = new Structure(name, [{ screen_size: 0.1, shapes: [proxy('box_stone', [0, LEVEL / 2, 0], [2 * SHAFT, LEVEL, 2 * SHAFT])] }]);
	const high = top ? LEVEL - SLAB : LEVEL;
	const Z = RUN / 2;
	const wall = entrance ? 'tower_wall_indoors' : 'tower_wall';
	if (!entrance) s.fill('tower_landing', [-INNER, -0.2, -INNER], [INNER, 0, -Z]);
	s.fill('tower_landing', [-INNER, RISE - 0.2, Z], [INNER, RISE, INNER]);
	s.put('tower_stairs', [2.7, 0, 0]).put('tower_stairs', [-2.7, RISE, 0], { yaw: Math.PI });
	s.fill('tower_plaster', [-1.5, 0, -Z], [1.5, high, Z]); // the elevator
	s.fill(wall, [INNER, 0, -SHAFT], [SHAFT, high, SHAFT], { yaw: EAST });
	s.fill(wall, [-INNER, 0, -SHAFT], [INNER, high, -INNER], { yaw: NORTH });
	if (entrance) {
		s.fill(wall, [-SHAFT, 0, -SHAFT], [-INNER, high, -3.75], { yaw: WEST });
		s.fill(wall, [-SHAFT, 0, -2.35], [-INNER, high, SHAFT], { yaw: WEST });
		s.fill(wall, [-SHAFT, DOORWAY, -3.75], [-INNER, high, -2.35], { yaw: WEST });
	} else {
		s.fill(wall, [-SHAFT, 0, -SHAFT], [-INNER, high, SHAFT], { yaw: WEST });
	}
	const window = [RISE + 0.9, LEVEL - SLAB];
	s.fill(wall, [-INNER, 0, INNER], [-1, high, SHAFT], { yaw: SOUTH });
	s.fill(wall, [1, 0, INNER], [INNER, high, SHAFT], { yaw: SOUTH });
	s.fill(wall, [-1, 0, INNER], [1, window[0], SHAFT], { yaw: SOUTH });
	if (!top) s.fill(wall, [-1, window[1], INNER], [1, high, SHAFT], { yaw: SOUTH });
	s.fill('tower_glass', [-1, window[0], INNER + 0.14], [1, window[1], INNER + 0.17]);
	s.put('tower_lamp', [0, RISE + 2.05, Z + 0.03], { yaw: SOUTH, size: [0.06, 0.16, 1.2] });
	s.put('tower_lamp', [0, top ? 2.6 : 3, -Z - 0.03], { yaw: NORTH, size: [0.06, 0.16, 1.2] });
	return s;
}
const first = shaftLevel('tower_shaft_entrance', { entrance: true });
const middle = shaftLevel('tower_shaft_level', {});
const last = shaftLevel('tower_shaft_top', { top: true });
for (let i = 0; i < LEVELS; i++) use(i === 0 ? first : i === LEVELS - 1 ? last : middle, FLOOR + i * LEVEL);

const signs = new Structure('tower_shaft_signs', HIDDEN_BELOW(0.5));
for (let i = 1; i < LEVELS; i++) signs.put(`interior_level_${i}`, [0, FLOOR + i * LEVEL + 1.7, -RUN / 2 - 0.02], { yaw: NORTH });
use(signs);

// ------------------------------------------------------------------------------------------------ the control room

const ring = (i) => i * Math.PI / 4; // the sides of the octagon; 0 is the one with the door, towards +x
const out = (i, r, y) => { const p = turned([0, ring(i), 0], [r, 0, 0]); return [p.x, y, p.z]; };

const cab = new Structure('tower_cab_shell', [{
	screen_size: 0.14, shapes: [
		proxy('box_stone', [0, CAB - 0.1, 0], [16, 0.9, 16]), proxy('box_stone', [0, CAB - 0.1, 0], [13.2, 0.88, 13.2], Math.PI / 4),
		proxy('panes_metal_1', [0, CAB + 1.95, 0], [12.9, 3.3, 12.9]), proxy('panes_metal_1', [0, CAB + 1.95, 0], [12.9, 3.3, 12.9], Math.PI / 4),
		proxy('box_metal', [0, HEADER + 0.25, 0], [14.8, 0.5, 14.8]), proxy('box_metal', [0, HEADER + 0.25, 0], [14.8, 0.49, 14.8], Math.PI / 4),
	],
}]);
for (const part of ['left', 'right', 'front', 'back']) cab.put(`tower_cab_floor_${part}`, [0, CAB - SLAB, 0]);
for (const yaw of [EAST, WEST, NORTH, SOUTH]) for (const z of [-2.8, 2.8]) {
	const p = turned([0, yaw, 0], [SHAFT, 0, z]);
	cab.put('tower_bracket', [p.x, CAB - SLAB - 2.6, p.z], { yaw });
}
const TAN = Math.tan(Math.PI / 8);
for (let i = 0; i < 8; i++) {
	const yaw = ring(i);
	cab.put('tower_concrete', out(i, 8.06, CAB - 0.6), { yaw, size: [0.12, 0.75, 2 * 8 * TAN] });
	cab.put('tower_railing', out(i, 7.85, CAB), { yaw });
	if (i > 0) cab.put('tower_wall', out(i, PANE.bottom + 0.1, CAB), { yaw, size: [0.2, 1, 2 * PANE.bottom * TAN] });
	// The glass stands on the sill and leans out.
	const foot = PANE.bottom + 0.06;
	for (const name of i > 0 ? ['full'] : ['left', 'right', 'over']) cab.put(`tower_pane_${name}`, out(i, foot, CAB + 1), { yaw, tilt: -PANE.tilt * Math.PI / 180 });
	// The posts in the corners
	const corner = yaw + Math.PI / 8;
	const p = turned([0, corner, 0], [foot / Math.cos(Math.PI / 8), 0, 0]), slant = Math.atan(Math.tan(PANE.tilt * Math.PI / 180) / Math.cos(Math.PI / 8));
	cab.put('tower_dark', [p.x, CAB + 1, p.z], { yaw: corner, tilt: -slant, size: [0.12, PANE.height / Math.cos(slant) - 0.02, 0.12] });
}
// The way out to the gallery
const half = PANE.bottom * TAN;
for (const s of [-1, 1]) {
	cab.fill('tower_wall', [PANE.bottom, CAB, s < 0 ? -half : 0.75], [PANE.bottom + 0.2, CAB + 1, s < 0 ? -0.75 : half]);
}
cab.put('tower_cab_roof', [0, HEADER, 0], { size: [14.8, 0.5, 14.8] });
use(cab);

const control = new Structure('tower_cab_room', HIDDEN_BELOW(0.2));
control.put('tower_cab_carpet', [0, CAB, 0]);
const screens = { 1: ['data', 'radar'], 2: ['radar', 'runway'], 3: ['data', 'runway'], 5: ['runway', 'data'], 6: ['radar', 'data'], 7: ['runway', 'radar'] };
for (const [side, pair] of Object.entries(screens)) {
	const i = +side, yaw = ring(i);
	control.put('tower_console', out(i, 5.65, CAB + 0.02), { yaw });
	pair.forEach((name, n) => {
		const p = turned([0, yaw, 0], [5.9, 0, n ? 0.75 : -0.75]);
		control.put(`interior_monitor_${name}`, [p.x, CAB + 0.97, p.z], { yaw: yaw + Math.PI });
	});
	control.put('interior_office_chair', out(i, 4.6, CAB + 0.02), { yaw });
}
control.put('interior_map_table', [1.5, CAB + 0.02, 0]);
for (const x of [HOLE.x0 - 0.05, HOLE.x1 + 0.05]) control.put('tower_railing', [x, CAB, 0.02], { size: [null, null, 2 * HOLE.z] });
control.put('tower_railing', [(HOLE.x0 + HOLE.x1) / 2, CAB, HOLE.z + 0.06], { yaw: NORTH, size: [null, null, 2.3] });
for (const [x, z] of [[2.8, -2.8], [2.8, 2.8], [-2.8, -3.4], [-2.8, 3.4]]) control.put('tower_lamp', [x, HEADER - 0.06, z], { size: [0.5, 0.06, 1.6] });
control.put('interior_exit', [6.1, HEADER - 0.4, 0], { yaw: WEST });
use(control);

// ------------------------------------------------------------------------------------------------ on its roof

const TOP = HEADER + 0.5;
const roof = new Structure('tower_roof', [{
	screen_size: 0.14, shapes: [
		proxy('box_metal', [0, TOP + 0.5, 0], [8, 1, 8]),
		proxy('box_metal', [-1.5, TOP + 8, 0], [0.7, 14, 0.7]),
		proxy('box_metal', [1.9, TOP + 2.5, 1.2], [2.6, 2.8, 2.6]),
	],
}]);
roof.put('tower_cab_roof', [0, TOP, 0], { size: [9, 1, 9] });
roof.put('tower_mast', [-1.5, TOP + 1, 0]).put('tower_beacon', [-1.5, TOP + 15, 0]);
roof.put('tower_radome', [1.9, TOP + 1, 1.2]).put('tower_radar', [1.6, TOP + 1, -2.3], { yaw: 0.6 });
for (const i of [1, 3, 5, 7]) roof.put('tower_whip', out(i, 6.4, TOP));
use(roof);

// ------------------------------------------------------------------------------------------------ colliders that are in each other push apart when the tower is hit

const boxes = building.flatMap(({ structure, y }) => structure.entries.filter((e) => !e.hull).map((e) => {
	const q = new Quaternion().setFromEuler(new Euler(...e.rot));
	return { name: `${structure.id} ${e.shape} ${e.pos.map((v, i) => +(v + (i === 1 ? y : 0)).toFixed(2))}`, centre: new Vector3(...e.pos).setY(e.pos[1] + y), half: e.scale.map((v) => v / 2), axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => new Vector3(...a).applyQuaternion(q)) };
}));
function depth(a, b) {
	const d = b.centre.clone().sub(a.centre);
	const reach = (box, axis) => box.half.reduce((s, h, i) => s + h * Math.abs(box.axes[i].dot(axis)), 0);
	const axes = [...a.axes, ...b.axes, ...a.axes.flatMap((u) => b.axes.map((v) => u.clone().cross(v)))].filter((v) => v.lengthSq() > 1e-4);
	return Math.min(...axes.map((v) => { v = v.clone().normalize(); return reach(a, v) + reach(b, v) - Math.abs(d.dot(v)); }));
}
for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) {
	const deep = depth(boxes[i], boxes[j]);
	if (deep > 0.021) overlaps.push(`  ${deep.toFixed(2)} m  ${boxes[j].name}  |  ${boxes[i].name}`);
}
if (overlaps.length) console.log(`in each other:\n${overlaps.join('\n')}`);

// ------------------------------------------------------------------------------------------------ writing

for (const structure of new Set(building.map((b) => b.structure))) structure.save();
const counts = {};
const structures = building.map(({ structure, y }) => {
	counts[structure.id] = (counts[structure.id] || 0) + 1;
	const id = `${ID}__structures_${structure.id}${counts[structure.id] > 1 ? `_${counts[structure.id]}` : ''}`;
	write(`${WORLD}/${ID}`, 'world:BuildingStructure', { id, entry_id: structure.id, pos: [0, round(y), 0], rot: [0, 0, 0], scale: [1, 1, 1] });
	return id;
});
write(WORLD, 'world:Building', {
	id: ID, structures, lods: [{
		screen_size: 0.055, shapes: [
			shellFar[0],
			proxy('box_stone', [0, CAB / 2 + 2, 0], [2 * SHAFT, CAB - 4, 2 * SHAFT]),
			...cab.lods[0].shapes.slice(0, 5),
			...roof.lods[0].shapes,
		],
	}],
});

for (const [batch, list] of [['batch_interior', models], ['batch_glass', glass]]) {
	const file = `data/json/assets/models/batches/${batch}.json`;
	if (!fs.existsSync(path.join(ROOT, file))) {
		writeContent({ writes: [{ path: file, doc: envelope('models:ModelBatch', { id: batch, geometries: [], material: batch.replace('batch', 'material') }) }] });
	}
	saveModels(new Map(Object.entries(list).map(([name, { mesh }]) => [name, mesh])), batch);
}
const hulls = Object.entries(all).filter(([name, { hull }]) => hull && usedShapes.has(`shape_${name}`));
saveColliders(hulls.map(([name, { hull }]) => [`collider_${name}`, hull]));

// What an earlier run wrote and this one does not
const kept = new Set(writes.map((w) => w.path));
const deletes = [FOLDER, `${WORLD}/${ID}`].filter((dir) => fs.existsSync(path.join(ROOT, dir))).flatMap((dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true })
	.filter((f) => f.endsWith('.json')).map((f) => `${dir}/${f.replace(/\\/g, '/')}`)).filter((f) => !kept.has(f));
const result = writeContent({ writes, deletes });
console.log(building.reduce((n, { structure }) => n + structure.entries.length, 0), 'shapes;', result.written.length, 'documents written,', result.deleted.length, 'deleted');
