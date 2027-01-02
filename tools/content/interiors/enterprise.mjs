// The Enterprise's rooms to walk in: the admiral's floor, the bridge and the air boss's room in the island, and a
// stairwell from the flight deck to them through its hollow middle. Writes the boxes of physical_enterprise, the model cvn_65_rooms and cvn_65_island_open
// (the island with the doorways cut). Run it after a change here, then the check:
//
//   node tools/content/interiors/enterprise.mjs && node tools/content/interiors/interiorCheck.mjs vehicle_enterprise
//
// Measured with survey.mjs. In the ship's axes: +Z the bow, +X port, so the island, to starboard, is at -X. Boxes with a
// "part" that were changed by hand in the vehicle tool are overwritten.

import { AFT, BOW, Interior, PORT, STARBOARD } from './interiorKit.mjs';
import { Kit } from '../props/modelKit.mjs';
import { cutModel } from './cutModel.mjs';

const ADMIRAL = { floor: 36.3, ceiling: 39.6, outline: [[-36.31, -20.52], [-13.05, -20.69], [-13.08, -27.62], [-16.9, -27.6], [-16.9, -25.99], [-32.35, -25.89], [-32.35, -27.55], [-36.32, -27.58]] };
const BOSS = { floor: 43.44, ceiling: 46.75, outline: [[-18.94, -20.22], [-12.54, -20.15], [-12.5, -22.18], [-10.03, -22.2], [-8.6, -23.74], [-8.51, -25.97], [-9.95, -27.39], [-18.94, -27.46]] };
const ADMIRAL_DOOR = { at: [-20.3, -25.97], width: 1.3, height: 2.2 };
const NAV = { floor: 39.84, ceiling: 42.76, outline: [[-36.3, -20.53], [-12.9, -20.7], [-12.95, -27.6], [-16.9, -27.55], [-16.9, -25.99], [-32.35, -25.93], [-32.35, -27.5], [-36.4, -27.58]] };
const NAV_DOOR = { at: [-20.3, -25.97], width: 1.3, height: 2.2 };
const BOSS_DOOR = { at: [-18.94, -25.735], width: 1.05, height: 2.45 };

const DECK = 21.6, DECK_WALL = -18;                               // the flight deck, and the island's side on it
const DECK_DOOR = { from: -28.95, to: -27.8, top: 24.15 };        // in z: the door the model has there

// The stairwell: landings by the doors, the flights, where they turn; its two lanes
const EAST = -19.19, LOBBY = -21.3, TURN = -24, WEST = -25.3;
const NORTH = -26.2, MIDDLE = [-27.92, -27.8], SOUTH = -29.5;
const LANE = { bow: [MIDDLE[1], NORTH], aft: [SOUTH, MIDDLE[0]] };
const T = 0.2, TOP = BOSS.ceiling - 0.03;
const storeys = (from, to, count) => Array.from({ length: count }, (_, n) => ({ y: from + (to - from) * n / count, half: (to - from) / count / 2 }));
const STOREYS = [...storeys(DECK, ADMIRAL.floor, 4), ...storeys(ADMIRAL.floor, BOSS.floor, 2)]; // each with a landing half way up
const ABOVE_DECK = STOREYS[1].y, BRIDGE = STOREYS[5].y;

const ship = new Interior();

// ------------------------------------------------------------------------------------------------ the island around the rooms
// What the hulls ent_conv_5 and ent_conv_6 stood for, without filling the rooms.

const AFT_WALL = -29.7; // of the stairwell, its outside
ship.in('island')
	.solidAround([-34.2, 21, -41.9], [DECK_WALL, ABOVE_DECK, -26.1], [[WEST - T, SOUTH - T], [DECK_WALL, NORTH]]) // its foot
	.solidAround([-34.2, ABOVE_DECK, -41.9], [DECK_WALL, 29.2, -26.1], [[WEST - T, SOUTH - T], [EAST + T, NORTH]])
	.solidAround([-36.7, 29.2, -44.2], [-12.8, ADMIRAL.floor, -20.2], [[WEST - T, SOUTH - T], [EAST + T, NORTH + T]]) // below the admiral's floor, and the walkways around it
	.solid([-12.8, 30.9, -27.5], [-7.2, 34, -20.2])
	.solid([-16, 31.8, -47], [-9, 35.7, -38.5])
	.solid([-34.7, ADMIRAL.floor, -43.2], [-15.3, BOSS.floor, AFT_WALL]) // behind the stairwell
	.solid([-33.1, BOSS.floor, -35], [-15.4, 46.9, AFT_WALL])
	.solid([-27, BOSS.floor, -42], [-19.2, 46.9, -35])
	.solid([-32.35, ADMIRAL.floor, AFT_WALL], [-25.5, 46.9, -26.2]) // beside it
	.solid([-34.7, ADMIRAL.floor, AFT_WALL], [-32.35, BOSS.floor, -27.85])
	.solid([-19, ADMIRAL.floor, AFT_WALL], [-16.9, BOSS.floor, -26.25])
	.solid([-19, BOSS.floor, AFT_WALL], [-17.15, 46.9, -27.72])
	.solid([-16.9, ADMIRAL.floor, AFT_WALL], [-15.3, BOSS.floor, -27.85])
	// Below and above the bridge
	.solid([-37, ADMIRAL.ceiling, -26], [-12.6, NAV.floor, -20.1]).solid([-37, NAV.ceiling, -26], [-12.6, BOSS.floor, -20.1])
	.solid([-37, ADMIRAL.ceiling, -27.6], [-32.35, NAV.floor, -26]).solid([-37, NAV.ceiling, -27.6], [-32.35, BOSS.floor, -26])
	.solid([-16.9, ADMIRAL.ceiling, -27.6], [-12.6, NAV.floor, -26]).solid([-16.9, NAV.ceiling, -27.6], [-12.6, BOSS.floor, -26])
	// Beside the air boss
	.solid([-37.8, BOSS.floor, -30.1], [-31.7, 46.9, -19.3])
	.solid([-31.7, BOSS.floor, -30], [-28.9, 46.9, -25])
	.solid([-28.9, BOSS.floor, -26.2], [-21.5, 46.9, -21.3])
	.solid([-21.5, BOSS.floor, -24.5], [-19.19, 46.9, -21.6])
	.solid([-37.6, BOSS.ceiling, -42], [-7.3, 47.1, -19.3])         // the roof
	.solid([-27.2, 47.1, -36.3], [-17, 53.8, -26.2]);

// ------------------------------------------------------------------------------------------------ the admiral's floor

const lamps = (y, places, facing = PORT) => { for (const [x, z] of places) ship.put('tower_lamp', [x, y - 0.06, z], facing, { size: [0.5, 0.06, 2], solid: false }); };
const flat = { solid: false };

ship.in('admiral').room(ADMIRAL.outline, ADMIRAL.floor, ADMIRAL.ceiling, [ADMIRAL_DOOR]);
{
	const on = (x, z, y = 0) => [x, ADMIRAL.floor + y, z];
	ship.opening('z', [[-20.95, ADMIRAL.floor + 0.03, -26.22], [-19.65, ADMIRAL.floor + 2.2, -25.9]]);
	ship.put('interior_door', on(-21.6, -25.91), BOW, flat).put('interior_sign_tower', on(-20.3, -25.92, 2.4), BOW, flat);
	lamps(ADMIRAL.ceiling, [[-33.5, -23.3], [-29, -23.3], [-24.6, -23.3], [-20.2, -23.3], [-15.6, -23.3]], AFT);

	// Flag plot: the chart in the middle, watch stations at the windows
	ship.drawBox(on(-27.9, -25.2), on(-21.9, -21.9, 0.02), 'carpet');
	ship.put('interior_map_table', on(-24.9, -23.6), AFT);
	for (const x of [-29.6, -24.9, -20.2]) {
		ship.put('tower_console', on(x, -21.15), BOW);
		ship.put('interior_monitor_radar', on(x - 1.1, -20.95, 0.95), AFT, flat).put('interior_monitor_data', on(x, -20.95, 0.95), AFT, flat).put('interior_monitor_data', on(x + 1.1, -20.95, 0.95), AFT, flat);
	}
	for (const x of [-30.3, -28.9, -20.9, -19.5]) ship.put('interior_office_chair', on(x, -22.2), BOW);
	ship.put('interior_map', on(-24.9, -25.86, 0.55), BOW, flat).put('interior_whiteboard', on(-28.6, -25.84, 1.1), BOW, flat).put('interior_clock', on(-22.9, -25.86, 2.3), BOW, flat);

	// To starboard the admiral's own corner
	ship.drawBox(on(-36.1, -25.4), on(-32.6, -21.2, 0.02), 'carpet');
	ship.put('interior_sofa', on(-35.75, -23.3, 0.02), PORT).put('interior_coffee_table', on(-34.3, -23.3, 0.02), PORT);
	ship.put('interior_bookshelf', on(-32.55, -26.7), STARBOARD).put('interior_aircraft_model', on(-32.9, -21.6), BOW).put('interior_plant', on(-35.9, -21));

	// To port a table to meet at
	ship.put('interior_table', on(-15.2, -23), PORT);
	for (const [x, z, facing] of [[-16.2, -23, PORT], [-14.2, -23, STARBOARD], [-15.2, -24, BOW], [-15.2, -22, AFT]]) ship.put('interior_chair', on(x, z), facing);
	ship.put('interior_tv', on(-13.13, -23, 1.1), STARBOARD, flat).put('interior_bookshelf', on(-16.7, -26.7), PORT).put('interior_plant', on(-13.5, -21.1));
}

// ------------------------------------------------------------------------------------------------ the bridge

ship.in('bridge').room(NAV.outline, NAV.floor, NAV.ceiling, [NAV_DOOR]);
{
	const on = (x, z, y = 0) => [x, NAV.floor + y, z];
	ship.opening('z', [[-20.95, NAV.floor + 0.03, -26.22], [-19.65, NAV.floor + 2.23, -25.9]]);
	ship.put('interior_door', on(-21.6, -25.91), BOW, flat).put('interior_exit', on(-20.3, -25.9, 2.35), BOW, flat);
	lamps(NAV.ceiling, [[-33.5, -23.6], [-29, -23.6], [-24.6, -23.6], [-20.2, -23.6], [-15.6, -23.6]], AFT);

	// In the middle the helm and the engine telegraph, and a compass at the windows
	ship.drawBox(on(-26.6, -24.5), on(-22.4, -22.3, 0.02), 'carpet');
	ship.put('ship_helm', on(-25, -22.9, 0.02), BOW).put('ship_telegraph', on(-23.5, -22.9, 0.02), BOW);
	ship.put('ship_compass', on(-24.6, -21.1), BOW);

	// Watch stations on either side, the windows free above them
	for (const x of [-29.2, -19.9]) {
		ship.put('tower_console', on(x, -21.2), BOW);
		for (const [dx, screen] of [[-1.1, 'radar'], [0, 'data'], [1.1, 'radar']]) ship.put(`interior_monitor_${screen}`, on(x + dx, -21, 0.95), AFT, flat);
		for (const dx of [-0.8, 0.8]) ship.put('interior_office_chair', on(x + dx, -22.25), BOW);
		ship.put('ship_overhead', on(x, -21, 2.46), BOW, flat);
	}
	ship.put('ship_overhead', on(-24.55, -21, 2.46), BOW, flat);

	// The captain sits to port, over the flight deck, the navigator to starboard
	for (const [x, side] of [[-14.5, PORT], [-34.7, STARBOARD]]) {
		ship.drawBox(on(x - 0.9, -23.2), on(x + 0.9, -21.3, 0.02), 'carpet');
		ship.put('ship_captains_chair', on(x, -22.3, 0.02), side === PORT ? BOW + 0.5 : BOW - 0.5);
	}

	// Behind: the chart table, and what is looked up
	ship.put('interior_map_table', on(-29, -24.95), AFT).put('interior_map', on(-29, -25.86, 0.2), BOW, { size: [null, 2.3, 2.3], solid: false });
	ship.put('interior_whiteboard', on(-25.2, -25.86, 1.1), BOW, flat).put('interior_clock', on(-23.1, -25.88, 1.9), BOW, flat).put('interior_clock', on(-22.5, -25.88, 1.9), BOW, flat);
	ship.put('ship_flag_locker', on(-32.55, -26.7), STARBOARD).put('interior_bookshelf', on(-16.7, -26.7), PORT);
	ship.put('interior_rack', on(-18.3, -25.6), BOW).put('interior_rack', on(-17.6, -25.6), BOW).put('interior_extinguisher', on(-31.8, -25.7), BOW, flat);
}

// ------------------------------------------------------------------------------------------------ the air boss

ship.in('air_boss').solid([-19, 42.9, -27.6], [-8.3, BOSS.floor, -20.1])
	.room(BOSS.outline, BOSS.floor, BOSS.ceiling, [BOSS_DOOR]);
{
	const on = (x, z, y = 0) => [x, BOSS.floor + y, z];
	ship.opening('x', [[-19.2, BOSS.floor + 0.03, -26.27], [-18.8, BOSS.floor + 2.46, -25.2]]);
	ship.put('interior_door', on(-18.91, -24.5), PORT, flat);
	lamps(BOSS.ceiling, [[-16.8, -23.8], [-13.8, -23.8], [-10.8, -24.8]]);

	// Over the flight deck to port, and along it ahead
	ship.put('tower_console', on(-9.95, -24.86), PORT).put('tower_console', on(-15.7, -20.72), BOW);
	for (const [z, screen] of [[-23.7, 'radar'], [-24.86, 'data'], [-26, 'runway']]) ship.put(`interior_monitor_${screen}`, on(-9.72, z, 0.95), STARBOARD, flat);
	for (const [x, screen] of [[-16.8, 'data'], [-15.7, 'radar'], [-14.6, 'data']]) ship.put(`interior_monitor_${screen}`, on(x, -20.5, 0.95), AFT, flat);
	for (const z of [-24.1, -25.6]) ship.put('interior_office_chair', on(-11.1, z), PORT);
	ship.put('interior_office_chair', on(-15.7, -21.8), BOW);
	ship.drawBox(on(-12.1, -26.6), on(-10.5, -23.1, 0.02), 'carpet');

	ship.put('interior_flight_board', on(-18.87, -22.1, 1.35), PORT, flat).put('interior_clock', on(-18.88, -25.73, 2.65), PORT, flat);
	ship.put('interior_whiteboard', on(-17.2, -27.42, 1.1), BOW, flat).put('interior_rack', on(-12.3, -27.1), BOW).put('interior_rack', on(-11.6, -27.1), BOW);
	ship.put('interior_extinguisher', on(-15.5, -27.25), BOW);
}

// ------------------------------------------------------------------------------------------------ the stairwell
// From the flight deck to the air boss: two flights a storey, back and forth along x. North is towards the bow. On the
// deck its lobby goes on to the door in the island's side.

const PAINT = 'indoorGrey', FLOOR = { all: 'indoorGrey', py: 'terrazzo' };

ship.in('stairwell');
{
	const landing = (x0, x1, y, z1 = NORTH) => ship.slab([x0, y - T, SOUTH], [x1, y, z1], FLOOR);
	const sill = (y) => ship.slab([-20.95, y - T, NORTH], [-19.65, y, -25.9], FLOOR); // in the doorways to the rooms ahead
	for (const { y, half } of STOREYS) {
		if (y > DECK) landing(LOBBY, EAST, y);
		landing(WEST, TURN, y + half);
		ship.flight([LOBBY, y], [TURN, y + half], LANE.aft);
		ship.flight([TURN, y + half], [LOBBY, y + 2 * half], LANE.bow);
	}
	landing(LOBBY, EAST, BOSS.floor, -24.5);
	sill(ADMIRAL.floor);
	sill(BRIDGE);
	ship.slab([LOBBY - 0.1, DECK, MIDDLE[1]], [LOBBY, ABOVE_DECK - T, NORTH], PAINT); // below the second flight
	ship.slab([TURN, DECK, MIDDLE[0]], [LOBBY, BOSS.floor + 1.1, MIDDLE[1]], PAINT);
	ship.slab([LOBBY - 0.1, BOSS.floor - T, SOUTH], [LOBBY, BOSS.floor + 1.1, MIDDLE[0]], PAINT); // over the last but one
	for (const [a, b] of [[[TURN, MIDDLE[0] - 0.02], [LOBBY, MIDDLE[1] + 0.02]], [[LOBBY - 0.12, SOUTH], [LOBBY + 0.02, MIDDLE[0]]]]) ship.drawBox([a[0], BOSS.floor + 1.1, a[1]], [b[0], BOSS.floor + 1.16, b[1]], 'blue');

	const low = DECK - 0.05, below = ADMIRAL.floor - T;
	ship.slab([WEST - T, low, SOUTH - T], [EAST + T, TOP, SOUTH], PAINT);
	ship.slab([WEST - T, low, SOUTH], [WEST, TOP, NORTH], PAINT);
	ship.slab([EAST, ABOVE_DECK, SOUTH], [EAST + T, BOSS.floor, NORTH], PAINT);
	ship.slab([EAST, BOSS.floor, SOUTH], [EAST + T, TOP, -27.5], PAINT);
	// Where the rooms and the island have their walls already, only a face on this side of them.
	ship.drawBox([EAST, BOSS.floor, -27.5], [EAST + 0.02, TOP, -26.35], PAINT).drawBox([EAST, BOSS.floor + 2.54, -26.35], [EAST + 0.02, TOP, -25.12], PAINT).drawBox([EAST, BOSS.floor, -25.12], [EAST + 0.02, TOP, -24.5], PAINT);
	ship.drawBox([WEST, below, NORTH], [-21.03, ADMIRAL.ceiling, NORTH + 0.02], PAINT).drawBox([-21.03, ADMIRAL.floor + 2.28, NORTH], [-19.57, ADMIRAL.ceiling, NORTH + 0.02], PAINT).drawBox([-19.57, below, NORTH], [EAST, ADMIRAL.ceiling, NORTH + 0.02], PAINT);
	ship.solid([WEST - T, low, NORTH], [DECK_WALL, ABOVE_DECK, NORTH + 0.25]).solid([WEST - T, ABOVE_DECK, NORTH], [EAST + T, ADMIRAL.floor, NORTH + 0.25]);
	ship.drawBox([WEST, low, NORTH], [EAST, below, NORTH + 0.02], PAINT);
	ship.slab([WEST, ADMIRAL.ceiling, NORTH], [EAST, BOSS.floor - T, NORTH + 0.18], PAINT, [[-20.95, -19.65], BRIDGE + 2.2]);
	ship.slab([WEST, BOSS.floor - T, NORTH], [LOBBY, TOP, NORTH + T], PAINT);
	ship.slab([LOBBY - T, BOSS.floor, NORTH + T], [LOBBY, TOP, -24.5], PAINT);
	ship.slab([LOBBY - T, BOSS.floor, -24.5], [EAST, TOP, -24.3], PAINT);
	ship.drawBox([WEST, TOP - 0.02, SOUTH], [EAST, TOP, -24.5], { all: 'ceiling' });

	// The lobby on the deck, and the deck outside its door (the hull's own, which the check does not know)
	const inner = DECK_WALL - 0.28, outer = DECK_WALL - 0.06;
	ship.solid([WEST - T, DECK - 0.3, SOUTH - T], [DECK_WALL, DECK, NORTH]).drawBox([WEST, low, SOUTH], [DECK_WALL - 0.03, DECK + 0.01, NORTH], FLOOR);
	ship.slab([EAST + T, low, SOUTH - T], [outer, ABOVE_DECK, SOUTH], PAINT).drawBox([EAST, low, NORTH], [inner, ABOVE_DECK - T, NORTH + 0.02], PAINT);
	ship.slab([EAST, ABOVE_DECK - T, SOUTH], [outer, ABOVE_DECK, NORTH], { all: PAINT, ny: 'ceiling' });
	ship.slab([inner, DECK, SOUTH], [outer, ABOVE_DECK - T, NORTH], PAINT, [[DECK_DOOR.from, DECK_DOOR.to], DECK_DOOR.top]);
	ship.opening('x', [[DECK_WALL - 0.35, DECK + 0.03, DECK_DOOR.from], [DECK_WALL + 0.13, DECK_DOOR.top, DECK_DOOR.to]]);
	ship.openings.push([[inner - 0.4, DECK + 1, SOUTH], [DECK_WALL - 0.05, ABOVE_DECK, DECK_DOOR.from - 0.1]]); // the end of a pipe outside
	ship.put('interior_door', [inner - 0.03, DECK + 0.01, -27.1], STARBOARD, flat).put('interior_exit', [inner - 0.05, DECK_DOOR.top + 0.2, (DECK_DOOR.from + DECK_DOOR.to) / 2], STARBOARD, flat);
	ship.put('interior_extinguisher', [-18.6, DECK + 0.01, -29.3], STARBOARD, flat);
	ship.in('deck').solid([DECK_WALL, DECK - 0.3, -30.2], [-15.4, DECK - 0.01, -26.6]).in('stairwell');

	// A blue line at the height of a handrail, to follow up and down
	const line = (x0, y0, x1, y1, z) => {
		const slope = Math.atan2(y1 - y0, x1 - x0), length = Math.hypot(x1 - x0, y1 - y0);
		ship.draw(new Kit().at([(x0 + x1) / 2, (y0 + y1) / 2 + 1, z], [0, 0, slope]).box([0, 0, 0], [length, 0.12, 0.03], 'blue'));
	};
	for (const { y, half } of STOREYS) {
		line(TURN, y + half, LOBBY, y, SOUTH + 0.015);
		line(TURN, y + half, LOBBY, y + 2 * half, NORTH - 0.015);
		for (const z of [SOUTH + 0.015, NORTH - 0.015]) line(WEST, y + half, TURN, y + half, z);
		line(LOBBY, y, y > DECK ? EAST : inner, y, SOUTH + 0.015);
		if (y > DECK && y < ADMIRAL.floor) line(LOBBY, y, EAST, y, NORTH - 0.015);
	}
	line(LOBBY, BOSS.floor, EAST, BOSS.floor, SOUTH + 0.015);

	// Lamps under the landings, and the number of each deck above the hangar, as the tower numbers its floors
	const middle = (LOBBY + EAST) / 2, lamp = (x, y) => ship.put('tower_lamp', [x, y - 0.06, -27.9], PORT, { size: [0.4, 0.06, 1.6], solid: false });
	const floors = [...STOREYS.map(({ y }) => y), BOSS.floor];
	for (const y of [...floors.slice(1).map((v) => v - T), TOP - 0.02]) lamp(middle, y);
	for (const y of [...STOREYS.slice(1).map(({ y: v, half }) => v + half - T), TOP - 0.02]) lamp((WEST + TURN) / 2, y);
	floors.forEach((y, n) => ship.put(`interior_level_${n + 3}`, [middle, y + 1.5, SOUTH + 0.02], BOW, flat));
}

// ------------------------------------------------------------------------------------------------

ship.savePhysical('physical_enterprise', ['ent_conv_5', 'ent_conv_6']);
ship.saveModel('cvn_65_rooms', 'vehicles/cvn');
cutModel('cvn_65_island', 'cvn_65_island_open', ship.openings);
