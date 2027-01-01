// The models of building_tower_airport (towerBuilding.mjs) and the furniture in it, in metres: each stands on y 0 around
// x 0, z 0 and faces +x, and returns from Kit.build() fitted into a unit cube.

import { tileUv } from './interiorAtlas.js';
import { Kit, clip, octagon } from './modelKit.mjs';

const RISE = 2.5, RUN = 4.4, STEPS = 14;      // a flight of stairs
const PANE = { tilt: 12, bottom: 6.2, height: 2.6 }; // the control room's glass: degrees outwards, m from the middle

const middleOf = (tile) => { const [u0, v0, u1, v1] = tileUv(tile); return [(u0 + u1) / 2, (v0 + v1) / 2]; };
const STEP_UV = middleOf('indoorGrey'), WHITE_UV = middleOf('white'), LEAF_UV = (([u0, v0, u1, v1]) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]])(tileUv('leaf'));

const models = {}; // name -> {mesh, size, centre, hull}
const glass = {};
const add = (name, kit, hull = null) => { models[name] = kit.build(hull); };
const box = (name, tiles, repeat) => add(name, new Kit().box([0, 0.5, 0], [1, 1, 1], tiles, repeat));
/** A model that is a convex prism, and its own collider. */
const corners = (outline, from, to, axis) => [from, to].flatMap((v) => outline.map(([a, b]) => ({ x: [v, a, b], y: [a, v, b], z: [a, b, v] }[axis])));
const solid = (name, outline, from, to, tiles) => add(name, new Kit().prism(outline, from, to, tiles), corners(outline, from, to, tiles.axis || 'y'));

// ------------------------------------------------------------------------------------------------ building parts

box('tower_concrete', 'concrete');
box('tower_wall', { all: 'plaster', px: 'concrete' });
box('tower_wall_indoors', { all: 'plaster', px: 'indoorConcrete' });
box('tower_plaster', 'plaster');
box('tower_steel', 'steel');
box('tower_dark', 'dark');
box('tower_lamp', { all: 'indoorSteel', ny: 'lamp', px: 'lamp' });
box('tower_band', { all: 'plaster', px: 'concrete' }, { px: [5, 1], nx: [3, 1] });
box('tower_floor', { all: 'concrete', py: 'terrazzo', ny: null }, { py: [10, 10], sides: [1, 1] });
box('tower_roof_side', { all: 'concrete', ny: 'ceiling', py: 'grey' }, { ny: [7, 20], px: [5, 1], nx: [5, 1] });
box('tower_roof_middle', { all: 'concrete', ny: 'ceiling', py: 'grey' }, { ny: [7, 7] });
box('tower_landing', { all: 'indoorConcrete', py: 'terrazzo' }, { py: [4, 1] });
box('tower_rug', { all: 'carpet' });

/** A steel frame around a field of glass, divided, on a low panel. */
function frame(name, width, height, { panel = 0, across = 1, up = [] }) {
	const k = new Kit(), t = 0.1, d = 0.12;
	for (let i = 0; i <= across; i++) k.box([0, height / 2, (i / across - 0.5) * (width - t)], [d, height, t], { all: 'grey', nx: 'indoorGrey', py: null, ny: null });
	for (const y of [height - t / 2, t / 2, ...up]) k.box([0, y, 0], [d, t, width - t], { all: 'grey', nx: 'indoorGrey', pz: null, nz: null });
	if (panel) k.box([0, panel / 2, 0], [d * 0.8, panel, width - t], { all: 'grey', nx: 'indoorGrey', pz: null, nz: null });
	add(name, k);
}
frame('tower_frame_front', 5, 4.5, { panel: 0.4, across: 3, up: [2.9] });
frame('tower_frame_window', 4.68, 2.4, { across: 3 });
frame('tower_frame_door', 0.8, 2.6, {});

{	// Stairs up along +z, with a handrail on the side of +x; its collider is a ramp through the middle of the steps.
	const k = new Kit(), rise = RISE / STEPS, tread = RUN / STEPS, width = 2.4;
	for (let i = 0; i < STEPS; i++) {
		const z0 = -RUN / 2 + i * tread, y = i * rise;
		k.face([[-width / 2, y, z0], [-width / 2, y + rise, z0], [width / 2, y + rise, z0], [width / 2, y, z0]], Array(4).fill(STEP_UV));
		k.box([0, y + rise - 0.02, z0 + tread / 2], [width, 0.04, tread + 0.02], { py: 'terrazzo', nz: 'indoorGrey' });
		for (const x of [-width / 2, width / 2]) {
			const side = [[x, y - 0.2, z0], [x, y + rise, z0], [x, y + rise, z0 + tread], [x, y - 0.2 + rise, z0 + tread]];
			k.face(x > 0 ? side : side.reverse(), Array(4).fill(STEP_UV));
		}
	}
	k.face([[-width / 2, -0.2, -RUN / 2], [width / 2, -0.2, -RUN / 2], [width / 2, RISE - 0.2, RUN / 2], [-width / 2, RISE - 0.2, RUN / 2]], Array(4).fill(STEP_UV));
	const slope = Math.atan2(RISE, RUN), length = Math.hypot(RISE, RUN);
	k.at([width / 2 - 0.08, RISE / 2 + 1, 0], [-slope, 0, 0]).box([0, 0, 0], [0.05, 0.05, length * 0.96], 'indoorSteel');
	k.at();
	for (const f of [0.08, 0.5, 0.92]) k.box([width / 2 - 0.08, f * RISE + 0.52, (f - 0.5) * RUN], [0.04, 0.96, 0.04], 'indoorSteel');
	const half = rise / 2, ramp = [[-RUN / 2, -0.2], [-RUN / 2, half], [RUN / 2 - half * RUN / RISE, RISE], [RUN / 2, RISE], [RUN / 2, RISE - 0.2]];
	add('tower_stairs', k, [-width / 2, width / 2].flatMap((x) => ramp.map(([z, y]) => [x, y, z])));
}

// ------------------------------------------------------------------------------------------------ control room

const HOLE = { x0: -3.9, x1: -1.5, z: 2.2 }; // where the stairs come up
{
	const floor = octagon(8), tiles = { side: 'concrete', top: 'grey', bottom: 'concrete' };
	solid('tower_cab_floor_left', clip(floor, 1, 0, HOLE.x0), 0, 0.3, tiles);
	solid('tower_cab_floor_right', clip(floor, -1, 0, -HOLE.x1), 0, 0.3, tiles);
	const middle = clip(clip(floor, 1, 0, HOLE.x1), -1, 0, -HOLE.x0);
	solid('tower_cab_floor_front', clip(middle, 0, 1, -HOLE.z), 0, 0.3, tiles);
	solid('tower_cab_floor_back', clip(middle, 0, -1, -HOLE.z), 0, 0.3, tiles);
	solid('tower_cab_carpet', clip(octagon(6), -1, 0, -HOLE.x1 - 0.1), 0, 0.02, { side: 'carpet' });
	solid('tower_cab_roof', octagon(1), 0, 1, { side: 'white', top: 'grey', bottom: 'ceiling' });
	solid('tower_bracket', [[0, 0], [0, 2.6], [3.3, 2.6], [3.3, 2.2]], -0.2, 0.2, { side: 'concrete', axis: 'z' });

	// A side's glass, standing on the sill and leaning out. The side with the door has it in three parts around that.
	const tan = Math.tan(Math.PI / 8), tilt = PANE.tilt * Math.PI / 180;
	const up = PANE.height / Math.cos(tilt), top = PANE.bottom + PANE.height * Math.tan(tilt);
	const a = PANE.bottom * tan - 0.1, b = top * tan - 0.1;
	const side = [[0, -a], [up, -b], [up, b], [0, a]]; // [y, z]
	const pane = (name, outline) => {
		const k = new Kit().prism(outline, -0.02, 0.02, { side: 'steel', axis: 'x' });
		glass[name] = k.build(corners(outline, -0.02, 0.02, 'x'));
	};
	const door = { half: 0.75, height: 1.3 };
	pane('tower_pane_full', side);
	pane('tower_pane_left', clip(side, 0, 1, -door.half));
	pane('tower_pane_right', clip(side, 0, -1, -door.half));
	pane('tower_pane_over', clip(clip(clip(side, -1, 0, -door.height), 0, 1, door.half), 0, -1, door.half));
	glass.tower_glass = new Kit().box([0, 0.5, 0], [1, 1, 1], 'steel').build();
}
{
	const k = new Kit(), w = 6.3;
	for (let i = 0; i <= 5; i++) k.box([0, 0.55, (i / 5 - 0.5) * (w - 0.06)], [0.05, 1.1, 0.05], 'steel');
	for (const y of [0.35, 0.7, 1.08]) k.box([0, y, 0], [0.04, 0.04, w], 'steel');
	add('tower_railing', k);
}
{
	const k = new Kit();
	k.prism([[-0.3, 0.06], [0.45, 0.06], [0.45, 0.95], [-0.02, 0.95], [-0.45, 0.78], [-0.45, 0.68], [-0.3, 0.66]], -1.8, 1.8, { side: null, cap: 'indoorGrey', axis: 'z' });
	k.box([0.075, 0.33, 0], [0.75, 0.66, 3.59], { all: null, nx: 'indoorGrey', px: 'indoorGrey', py: null, ny: null });
	k.box([0.45, 0.8, 0], [0.002, 0.3, 3.6], { all: null, px: 'indoorGrey' });
	k.box([-0.45, 0.73, 0], [0.002, 0.1, 3.6], { all: null, nx: 'dark' });
	k.box([0.215, 0.94, 0], [0.47, 0.02, 3.6], { all: null, py: 'dark' });
	k.at([-0.235, 0.865, 0], [0, 0, Math.atan2(0.17, 0.43)]);
	for (let i = 0; i < 6; i++) k.box([0, 0, (i - 2.5) * 0.6], [0.4624, 0.002, 0.6], { all: null, py: 'buttons' });
	for (const z of [-0.9, 0.9]) k.box([-0.03, 0.02, z], [0.2, 0.03, 0.5], { all: 'dark', py: 'keyboard' });
	k.at();
	add('tower_console', k);
}
{	// On the roof: a lattice mast, a radome, a radar.
	const k = new Kit(), h = 14, w = 0.5;
	for (const x of [-w, w]) for (const z of [-w, w]) k.box([x, h / 2, z], [0.08, h, 0.08], 'steel');
	for (let i = 0; i < 9; i++) {
		const y = 0.1 + i * 1.7, tile = i % 2 ? 'white' : 'red';
		for (const s of [-w, w]) { k.box([s, y, 0], [0.06, 0.1, 2 * w], tile); k.box([0, y, s], [2 * w, 0.1, 0.06], tile); }
		if (i < 8) for (const s of [-w, w]) {
			k.at([s, y + 0.85, 0], [Math.atan2(2 * w, 1.7) * (i % 2 ? 1 : -1), 0, 0]).box([0, 0, 0], [0.05, Math.hypot(1.7, 2 * w), 0.05], tile);
			k.at([0, y + 0.85, s], [0, 0, Math.atan2(2 * w, 1.7) * (i % 2 ? 1 : -1)]).box([0, 0, 0], [0.05, Math.hypot(1.7, 2 * w), 0.05], tile).at();
		}
	}
	add('tower_mast', k);
}
{
	const k = new Kit(), rings = 7, n = 12, r = 1.5;
	const point = (i, j) => { const a = -0.9 + (i / rings) * (Math.PI / 2 + 0.9), b = j / n * 2 * Math.PI; return [r * Math.cos(a) * Math.cos(b), 1.5 + r * Math.sin(a), r * Math.cos(a) * Math.sin(b)]; };
	for (let i = 0; i < rings; i++) for (let j = 0; j < n; j++) {
		const quad = [point(i, j + 1), point(i, j), point(i + 1, j), point(i + 1, j + 1)];
		k.face(i === rings - 1 ? quad.slice(0, 3) : quad, Array(4).fill(WHITE_UV));
	}
	k.pole([0, 0], 0.8, 0, 0.5, 'grey', 8);
	add('tower_radome', k);
}
{
	const k = new Kit().pole([0, 0], 0.16, 0, 1.3, 'grey', 8);
	for (let i = -3; i <= 3; i++) k.at([-0.04 * i * i + 0.25, 1.75, i * 0.42], [0, i * 0.19, 0.12]).box([0, 0, 0], [0.06, 0.8, 0.43], 'white');
	k.at().box([0.7, 1.5, 0], [0.9, 0.06, 0.06], 'steel').box([1.1, 1.6, 0], [0.16, 0.26, 0.3], 'dark');
	add('tower_radar', k);
}
add('tower_beacon', new Kit().pole([0, 0], 0.16, 0, 0.4, 'blinkred', 8));
add('tower_whip', new Kit().pole([0, 0], 0.03, 0, 5, 'white', 4).pole([0, 0], 0.08, 0, 0.4, 'dark', 6));
{
	const k = new Kit().box([0, 0.65, 0], [1.6, 1.1, 2.4], { all: 'grey', ny: null });
	for (const z of [-0.6, 0.6]) k.pole([0, z], 0.45, 1.2, 1.28, 'dark', 10);
	for (let i = 0; i < 6; i++) k.box([0.81, 0.3 + i * 0.14, 0], [0.02, 0.06, 2.1], 'dark');
	k.box([0, 0.05, 0], [1.4, 0.1, 2.2], 'dark');
	add('tower_aircon', k);
}

// ------------------------------------------------------------------------------------------------ signs and screens

const panel = (name, tile, width, height, depth = 0.06, edge = 'dark') => add(name, new Kit().box([0, height / 2, 0], [depth, height, width], { all: edge, px: tile }));
panel('interior_sign_airport', 'sign', 6.3, 0.7, 0.12);
panel('interior_sign_briefing', 'briefing', 1.5, 0.34);
panel('interior_sign_lounge', 'lounge', 1.5, 0.34);
panel('interior_sign_tower', 'stairs', 1.5, 0.34);
panel('interior_flight_board', 'flights', 3.6, 1.77, 0.12);
panel('interior_map', 'map', 2.6, 2.6);
panel('interior_whiteboard', 'whiteboard', 2.8, 1.35);
panel('interior_elevator', 'elevator', 2.6, 2.7, 0.06, 'indoorGrey');
panel('interior_tv', 'weather', 1.8, 1.1, 0.08);
panel('interior_poster', 'poster', 1.7, 0.8);
panel('interior_clock', 'clock', 0.5, 0.5, 0.05);
panel('interior_exit', 'exit', 0.5, 0.25, 0.08);
panel('interior_door', 'door', 1.1, 2.25, 0.05, 'indoorGrey');
for (let n = 1; n < 10; n++) panel(`interior_level_${n}`, `level${n}`, 0.6, 0.6, 0.04);
for (const tile of ['radar', 'data', 'runway']) {
	const k = new Kit().box([0, 0.02, 0], [0.24, 0.04, 0.3], 'dark').box([-0.05, 0.12, 0], [0.05, 0.2, 0.08], 'dark');
	k.at([0, 0.38, 0], [0, 0, 0.12]).box([0, 0, 0], [0.05, 0.46, 0.66], { all: 'dark', px: tile });
	add(`interior_monitor_${tile}`, k);
}

// ------------------------------------------------------------------------------------------------ furniture

const legs = (k, x, z, height, tile = 'indoorSteel', t = 0.04) => { for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box([sx * x, height / 2, sz * z], [t, height, t], { all: tile, py: null, ny: null }); return k; };

add('interior_chair', legs(new Kit(), 0.2, 0.2, 0.44).box([0, 0.47, 0], [0.48, 0.07, 0.48], 'blue')
	.at([-0.24, 0.72, 0], [0, 0, 0.12]).box([0, 0, 0], [0.05, 0.46, 0.46], 'blue'));
{
	const k = new Kit().pole([0, 0], 0.04, 0.1, 0.45, 'indoorSteel', 6);
	for (let i = 0; i < 5; i++) k.at([0, 0.07, 0], [0, i * 0.4 * Math.PI, 0]).box([0.15, 0, 0], [0.3, 0.05, 0.05], 'dark');
	k.at().box([0, 0.5, 0], [0.5, 0.1, 0.52], 'dark').at([-0.26, 0.86, 0], [0, 0, 0.1]).box([0, 0, 0], [0.08, 0.66, 0.48], 'dark').at();
	for (const z of [-0.28, 0.28]) k.box([0, 0.7, z], [0.3, 0.04, 0.05], 'indoorGrey').box([0, 0.6, z], [0.04, 0.2, 0.04], 'indoorGrey');
	add('interior_office_chair', k);
}
{
	const k = new Kit().box([0, 0.24, 0], [0.9, 0.3, 2.2], { all: 'leather', ny: null }).box([-0.34, 0.6, 0], [0.24, 0.5, 2.2], 'leather');
	for (const z of [-1, 1]) k.box([0, 0.36, z * 1.0], [0.9, 0.5, 0.2], 'leather');
	for (const z of [-0.45, 0.45]) k.box([0.1, 0.45, z], [0.66, 0.14, 0.88], 'leather');
	legs(k, 0.38, 1.0, 0.1, 'dark', 0.06);
	add('interior_sofa', k);
}
add('interior_coffee_table', legs(new Kit(), 0.28, 0.58, 0.38, 'dark', 0.05).box([0, 0.4, 0], [0.7, 0.05, 1.3], 'wood').box([0.1, 0.44, 0.25], [0.21, 0.02, 0.29], { all: 'indoorWhite', py: 'poster' }).box([-0.12, 0.435, -0.2], [0.21, 0.015, 0.29], 'red'));
add('interior_table', legs(new Kit(), 0.55, 0.55, 0.72, 'indoorSteel', 0.05).box([0, 0.74, 0], [1.25, 0.04, 1.25], 'wood').pole([0.2, 0.25], 0.045, 0.76, 0.86, 'indoorWhite', 8).pole([-0.3, -0.1], 0.045, 0.76, 0.86, 'red', 8));
add('interior_map_table', legs(new Kit(), 0.7, 1.05, 0.84, 'dark', 0.08).box([0, 0.88, 0], [1.6, 0.08, 2.4], 'wood').box([0, 0.925, 0], [1.3, 0.01, 1.3], { all: 'indoorWhite', py: 'map' }).box([0.3, 0.94, -0.9], [0.3, 0.03, 0.22], 'books').box([-0.3, 0.935, 0.9], [0.2, 0.02, 0.28], 'green'));
{	// Reception: a wooden front with a high counter, the desk behind it.
	const k = new Kit().box([0.35, 0.52, 0], [0.12, 1.04, 3], { all: 'wood', ny: null }).box([0.33, 1.07, 0], [0.4, 0.06, 3.1], 'dark');
	for (const z of [-1.44, 1.44]) k.box([-0.05, 0.52, z], [0.7, 1.04, 0.12], { all: 'wood', ny: null }).box([-0.07, 1.07, z], [0.74, 0.06, 0.2], 'dark');
	k.box([-0.05, 0.72, 0], [0.7, 0.05, 2.8], 'indoorWhite').box([-0.2, 0.755, 0.5], [0.18, 0.02, 0.46], { all: 'dark', py: 'keyboard' }).box([-0.1, 0.76, -0.8], [0.28, 0.04, 0.2], 'books');
	k.box([0.415, 0.55, 0], [0.01, 0.3, 2.2], { all: null, px: 'sign' });
	add('interior_reception', k);
}
add('interior_vending', new Kit().box([0, 0.95, 0], [0.8, 1.9, 0.95], { all: 'red', px: 'vending' }));
add('interior_lockers', new Kit().box([0, 0.95, 0], [0.5, 1.9, 1.84], { all: 'indoorGrey', px: 'locker', ny: null }, { px: [4, 1] }));
add('interior_rack', new Kit().box([0, 1, 0], [0.7, 2, 0.65], { all: 'dark', px: 'rack', ny: null }));
add('interior_bookshelf', new Kit().box([0, 1, 0], [0.35, 2, 1.8], { all: 'wood', px: 'books', ny: null }, { px: [2, 1] }));
add('interior_bench', legs(new Kit(), 0.14, 0.75, 0.42, 'dark', 0.06).box([0, 0.45, 0], [0.38, 0.06, 1.8], 'wood'));
add('interior_lectern', new Kit().box([0, 0.5, 0], [0.4, 1, 0.5], { all: 'wood', ny: null }).at([-0.02, 1.06, 0], [0, 0, 0.35]).box([0, 0, 0], [0.5, 0.04, 0.6], 'dark'));
{
	const k = new Kit().box([0, 0.46, 0], [0.6, 0.84, 3.6], { all: 'indoorWhite', ny: null }, { px: [1, 1] }).box([0.02, 0.9, 0], [0.66, 0.05, 3.64], 'dark').box([0, 0.03, 0], [0.54, 0.06, 3.56], 'dark');
	for (let i = -2; i <= 2; i++) k.box([0.305, 0.46, i * 0.72 + 0.34], [0.01, 0.78, 0.015], 'dark').box([0.315, 0.8, i * 0.72], [0.02, 0.02, 0.3], 'indoorSteel');
	k.box([-0.05, 0.94, 0.8], [0.4, 0.02, 0.5], 'indoorSteel').pole([-0.22, 0.8], 0.02, 0.92, 1.2, 'indoorSteel').box([-0.14, 1.2, 0.8], [0.2, 0.03, 0.03], 'indoorSteel');
	k.box([0, 1.12, -1.1], [0.36, 0.38, 0.3], { all: 'dark', px: ['buttons', [0, 0, 1, 1]] }).box([0, 1.08, -0.5], [0.3, 0.3, 0.46], { all: 'indoorSteel', px: 'dark' });
	add('interior_kitchen', k);
}
add('interior_fridge', new Kit().box([0, 0.95, 0], [0.65, 1.9, 0.7], { all: 'indoorWhite', ny: null }).box([0.33, 1.25, 0], [0.01, 0.015, 0.7], 'dark').box([0.345, 1, -0.28], [0.03, 0.4, 0.03], 'indoorSteel').box([0.345, 1.5, -0.28], [0.03, 0.3, 0.03], 'indoorSteel'));
{
	const k = new Kit().prism(octagon(0.24), 0, 0.5, { side: 'indoorWhite', top: 'soil', bottom: null });
	for (let i = 0; i < 14; i++) {
		const a = i * 2.4, tilt = 0.2 + (i % 5) * 0.16, length = 1.15 - (i % 4) * 0.17;
		k.at([0, 0.48, 0], [0, a, 0]);
		const c = Math.cos(tilt), s = Math.sin(tilt), blade = (d, w) => [[s * d, 0.48 + c * d, -w], [s * d, 0.48 + c * d, w]];
		const turn = ([x, y, z]) => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
		k.at();
		const [p, q] = blade(0, 0.02), [r, t] = blade(length * 0.55, 0.11), tip = [s * length * 1.15, 0.48 + c * length * 0.9, 0];
		for (const shape of [[p, q, t, r], [r, t, tip]]) { const f = shape.map(turn); k.face(f, LEAF_UV); k.face([...f].reverse(), LEAF_UV); }
	}
	add('interior_plant', k);
}
{	// A delta-winged aircraft on a stand, nose towards +x.
	const k = new Kit().prism(octagon(0.45), 0, 0.5, { side: 'dark', top: 'wood', bottom: null }).pole([0, 0], 0.03, 0.5, 1.15, 'indoorSteel');
	const tilt = [0, 0, 0.16];
	k.at([0, 1.35, 0], tilt);
	k.prism([[-0.11, -0.09], [-0.11, 0.09], [-0.05, 0.13], [0.07, 0.12], [0.11, 0], [0.07, -0.12], [-0.05, -0.13]], -0.85, 0.6, { side: 'indoorSteel', cap: 'dark', axis: 'x' });
	for (const [x0, x1, w] of [[0.6, 0.95, 0.08], [0.95, 1.25, 0.04]]) k.box([(x0 + x1) / 2, -0.01, 0], [x1 - x0, w * 1.9, w * 1.9], 'indoorSteel');
	k.prism([[0.45, 0.1], [-0.2, 0.42], [-0.7, 0.85], [-0.8, 0.85], [-0.8, 0.1]], -0.04, -0.015, { side: 'indoorSteel' });
	k.prism([[0.45, -0.1], [-0.2, -0.42], [-0.7, -0.85], [-0.8, -0.85], [-0.8, -0.1]], -0.04, -0.015, { side: 'indoorSteel' });
	k.prism([[-0.25, 0.1], [-0.68, 0.52], [-0.85, 0.52], [-0.82, 0.1]], -0.012, 0.012, { side: 'indoorSteel', axis: 'z' });
	k.prism([[0.62, 0.08], [0.5, 0.17], [0.3, 0.18], [0.1, 0.1]], -0.06, 0.06, { side: 'dark', axis: 'z' });
	add('interior_aircraft_model', k);
}
add('interior_extinguisher', new Kit().pole([0, 0], 0.09, 0, 0.5, 'red', 8).box([0, 0.54, 0], [0.06, 0.08, 0.06], 'dark'));

export { HOLE, PANE, RISE, RUN, glass, models };
