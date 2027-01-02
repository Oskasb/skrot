// The Enterprise's rooms to walk in: the admiral's floor and the air boss's room in the island, and a stairwell between
// them through its hollow middle. Writes the boxes of physical_enterprise, the model cvn_65_rooms and cvn_65_island_open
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
const BOSS_DOOR = { at: [-18.94, -25.735], width: 1.05, height: 2.45 };

const ship = new Interior();

// ------------------------------------------------------------------------------------------------ the island around the rooms
// What the hulls ent_conv_5 and ent_conv_6 stood for, without filling the rooms.

const AFT_WALL = -29.7; // of the stairwell, its outside
ship.in('island')
	.solid([-30.7, 21, -39.3], [-12.4, 29.2, -26])                  // its foot
	.solid([-36.7, 29.2, -44.2], [-12.8, ADMIRAL.floor, -20.2])     // below the admiral's floor, and the walkways around it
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
	// The bridge between the two floors: a block until there are rooms in it. Its underside is the admiral's ceiling.
	.solid([-37, ADMIRAL.ceiling, -26], [-12.6, BOSS.floor, -20.1])
	.solid([-37, ADMIRAL.ceiling, -27.6], [-32.35, BOSS.floor, -26])
	.solid([-16.9, ADMIRAL.ceiling, -27.6], [-12.6, BOSS.floor, -26])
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
// Four flights, back and forth along x, with a landing at the bridge. North is towards the bow.

const EAST = -19.19, LOBBY = -21.3, TURN = -24, WEST = -25.3;      // landings by the doors, the flights, where they turn
const NORTH = -26.2, MIDDLE = [-27.92, -27.8], SOUTH = -29.5;
const HALF = (BOSS.floor - ADMIRAL.floor) / 4, BRIDGE = ADMIRAL.floor + 2 * HALF;
const LANE = { bow: [MIDDLE[1], NORTH], aft: [SOUTH, MIDDLE[0]] };
const T = 0.2, TOP = BOSS.ceiling - 0.03;
const PAINT = 'indoorGrey', DECK = { all: 'indoorGrey', py: 'terrazzo' };

ship.in('stairwell');
{
	const landing = (x0, x1, y, z1 = NORTH) => ship.slab([x0, y - T, SOUTH], [x1, y, z1], DECK);
	ship.drawBox([LOBBY, ADMIRAL.floor - 0.05, SOUTH], [EAST, ADMIRAL.floor + 0.01, -25.9], DECK);
	landing(LOBBY, EAST, BRIDGE);
	landing(LOBBY, EAST, BOSS.floor, -24.5);
	landing(WEST, TURN, ADMIRAL.floor + HALF);
	landing(WEST, TURN, BRIDGE + HALF);
	for (const floor of [ADMIRAL.floor, BRIDGE]) {
		ship.flight([LOBBY, floor], [TURN, floor + HALF], LANE.aft);
		ship.flight([TURN, floor + HALF], [LOBBY, floor + 2 * HALF], LANE.bow);
	}
	ship.slab([LOBBY - 0.1, ADMIRAL.floor, MIDDLE[1]], [LOBBY, BRIDGE - T, NORTH], PAINT); // below the second flight
	ship.slab([TURN, ADMIRAL.floor, MIDDLE[0]], [LOBBY, BOSS.floor + 1.1, MIDDLE[1]], PAINT);
	ship.slab([LOBBY - 0.1, BOSS.floor - T, SOUTH], [LOBBY, BOSS.floor + 1.1, MIDDLE[0]], PAINT); // over the third
	for (const [a, b] of [[[TURN, MIDDLE[0] - 0.02], [LOBBY, MIDDLE[1] + 0.02]], [[LOBBY - 0.12, SOUTH], [LOBBY + 0.02, MIDDLE[0]]]]) ship.drawBox([a[0], BOSS.floor + 1.1, a[1]], [b[0], BOSS.floor + 1.16, b[1]], 'blue');

	const low = ADMIRAL.floor - T;
	ship.slab([WEST - T, low, SOUTH - T], [EAST + T, TOP, SOUTH], PAINT);
	ship.slab([WEST - T, low, SOUTH], [WEST, TOP, NORTH + T], PAINT);
	ship.slab([EAST, low, SOUTH], [EAST + T, BOSS.floor, NORTH], PAINT);
	ship.slab([EAST, BOSS.floor, SOUTH], [EAST + T, TOP, -27.5], PAINT);
	// Where the rooms have their walls already, only a face on this side of them.
	ship.drawBox([EAST, BOSS.floor, -27.5], [EAST + 0.02, TOP, -26.35], PAINT).drawBox([EAST, BOSS.floor + 2.54, -26.35], [EAST + 0.02, TOP, -25.12], PAINT).drawBox([EAST, BOSS.floor, -25.12], [EAST + 0.02, TOP, -24.5], PAINT);
	ship.drawBox([WEST, low, NORTH], [-21.03, ADMIRAL.ceiling, NORTH + 0.02], PAINT).drawBox([-21.03, ADMIRAL.floor + 2.28, NORTH], [-19.57, ADMIRAL.ceiling, NORTH + 0.02], PAINT).drawBox([-19.57, low, NORTH], [EAST, ADMIRAL.ceiling, NORTH + 0.02], PAINT);
	ship.slab([WEST, ADMIRAL.ceiling, NORTH], [EAST, BOSS.floor - T, NORTH + 0.18], PAINT);
	ship.slab([WEST, BOSS.floor - T, NORTH], [LOBBY, TOP, NORTH + T], PAINT);
	ship.slab([LOBBY - T, BOSS.floor, NORTH + T], [LOBBY, TOP, -24.5], PAINT);
	ship.slab([LOBBY - T, BOSS.floor, -24.5], [EAST, TOP, -24.3], PAINT);
	ship.drawBox([WEST, TOP - 0.02, SOUTH], [EAST, TOP, -24.5], { all: 'ceiling' });

	// A blue line at the height of a handrail, to follow up and down
	const line = (x0, y0, x1, y1, z) => {
		const slope = Math.atan2(y1 - y0, x1 - x0), length = Math.hypot(x1 - x0, y1 - y0);
		ship.draw(new Kit().at([(x0 + x1) / 2, (y0 + y1) / 2 + 1, z], [0, 0, slope]).box([0, 0, 0], [length, 0.12, 0.03], 'blue'));
	};
	for (const floor of [ADMIRAL.floor, BRIDGE]) {
		line(TURN, floor + HALF, LOBBY, floor, SOUTH + 0.015);
		line(TURN, floor + HALF, LOBBY, floor + 2 * HALF, NORTH - 0.015);
		for (const z of [SOUTH + 0.015, NORTH - 0.015]) line(WEST, floor + HALF, TURN, floor + HALF, z);
		line(LOBBY, floor, EAST, floor, SOUTH + 0.015);
	}
	line(LOBBY, BOSS.floor, EAST, BOSS.floor, SOUTH + 0.015);

	const middle = (LOBBY + EAST) / 2;
	for (const y of [BRIDGE - T, BOSS.floor - T, TOP - 0.02]) ship.put('tower_lamp', [middle, y - 0.06, -27.9], PORT, { size: [0.4, 0.06, 1.6], solid: false });
	for (const y of [BRIDGE + HALF - T, TOP - 0.02]) ship.put('tower_lamp', [(WEST + TURN) / 2, y - 0.06, -27.9], PORT, { size: [0.4, 0.06, 1.6], solid: false });
	// Numbers of the decks above the hangar, as the tower numbers its floors; the bridge's door is shut.
	for (const [n, y] of [[7, ADMIRAL.floor], [8, BRIDGE], [9, BOSS.floor]]) ship.put(`interior_level_${n}`, [middle, y + 1.5, SOUTH + 0.02], BOW, flat);
	ship.put('interior_door', [-20.3, BRIDGE, NORTH - 0.03], AFT, flat);
}

// ------------------------------------------------------------------------------------------------

ship.savePhysical('physical_enterprise', ['ent_conv_5', 'ent_conv_6']);
ship.saveModel('cvn_65_rooms', 'vehicles/cvn');
cutModel('cvn_65_island', 'cvn_65_island_open', ship.openings);
