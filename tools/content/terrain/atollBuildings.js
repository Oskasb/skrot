// The buildings of the atoll's fishing villages and its small base, as structures of boxes (world:Structure). Each is
// drawn with its front towards +z. Those that stand in the water have the sea level as their y 0.
//
// A part is [shape, pos, size, rot]; far: the simpler versions [[screen_size, parts]], with plain boxes.

const WOOD = 'shape_box_dynamic_wood_1', PLANK = 'shape_box_dynamic_wood_borders_1', POST = 'shape_box_static_wood_1';
const WINDOW = 'shape_box_dynamic_window_wood_1';
const METAL = 'shape_box_dynamic_metal_1', METAL_WINDOW = 'shape_box_dynamic_window_metal_1';
const STONE = 'shape_box_dynamic_stone_1', FOUNDATION = 'shape_box_static_stone_1';
const FAR_WOOD = 'batched_proxy_box_wood', FAR_METAL = 'batched_proxy_box_metal', FAR_STONE = 'batched_proxy_box_stone';

/** A gabled roof with its ridge along x: centre of its eaves, length, depth over the walls, rise. */
function gable(shape, [x, y, z], length, depth, rise, thick = 0.3, over = 0.7) {
	const half = depth / 2 + over, angle = Math.atan2(rise, depth / 2), slab = half / Math.cos(angle) + 0.1;
	const mid = (s) => [x, y + rise - Math.tan(angle) * half / 2 + thick / 2, z + s * half / 2];
	return [[shape, mid(1), [length + over * 2, thick, slab], [angle, 0, 0]], [shape, mid(-1), [length + over * 2, thick, slab], [-angle, 0, 0]]];
}

/** The gable ends under it: boards that get shorter. */
function gableEnds(shape, [x, y, z], length, depth, rise, thick = 0.25) {
	const rows = 3, parts = [];
	for (const s of [-1, 1]) {
		for (let i = 0; i < rows; i++) parts.push([shape, [x + s * (length / 2 - thick / 2), y + rise * (i + 0.5) / rows * 0.94, z], [thick, rise / rows * 0.94, depth * (1 - (i + 0.85) / rows) + 0.2]]);
	}
	return parts;
}

/** Four walls with a doorway in the front one: middle of the floor, size. */
function walls([x, y, z], [w, h, d], { wall, front = wall, side = wall, door = 1.3, thick = 0.25 }) {
	const wing = (w - door) / 2;
	return [
		[wall, [x, y + h / 2, z - d / 2 + thick / 2], [w, h, thick]],
		[side, [x - w / 2 + thick / 2, y + h / 2, z], [thick, h, d - 2 * thick]],
		[side, [x + w / 2 - thick / 2, y + h / 2, z], [thick, h, d - 2 * thick]],
		[front, [x - door / 2 - wing / 2, y + h / 2, z + d / 2 - thick / 2], [wing, h, thick]],
		[front, [x + door / 2 + wing / 2, y + h / 2, z + d / 2 - thick / 2], [wing, h, thick]],
		[wall, [x, y + h - 0.2, z + d / 2 - thick / 2], [door, 0.4, thick]],
	];
}

function posts(xs, zs, from, to, size = 0.35) {
	return xs.flatMap((x) => zs.map((z) => [POST, [x, (from + to) / 2, z], [size, to - from, size]]));
}

function hut(w, d, h, rise, floor = 0.9) {
	return {
		parts: [
			...posts([-w / 2 + 0.3, w / 2 - 0.3], [-d / 2 + 0.3, d / 2 + 1.5], -2.5, floor),
			[PLANK, [0, floor, 0.9], [w + 0.4, 0.25, d + 2.2]],
			...walls([0, floor + 0.12, 0], [w, h, d], { wall: WOOD, front: PLANK, side: WINDOW }),
			...gable(PLANK, [0, floor + 0.12 + h, 0], w, d, rise),
			...gableEnds(WOOD, [0, floor + 0.12 + h, 0], w, d, rise),
			[WOOD, [0, floor * 0.3, d / 2 + 2.5], [1.6, 0.25, 0.8]],
			[WOOD, [0, floor * 0.65, d / 2 + 2], [1.6, 0.25, 0.8]],
		],
		far: [
			[0.1, [[FAR_WOOD, [0, floor + h / 2, 0], [w, h + 0.4, d]], [FAR_WOOD, [0, floor, 0.9], [w + 0.4, 0.3, d + 2.2]], ...gable(FAR_WOOD, [0, floor + 0.12 + h, 0], w, d, rise, 0.4)]],
			[0.025, [[FAR_WOOD, [0, floor / 2 + (h + rise * 0.6) / 2, 0], [w, h + floor + rise * 0.6, d]]]],
		],
	};
}

function stiltHut() {
	const floor = 3, w = 7, d = 6, h = 2.6, rise = 2.4;
	return {
		parts: [
			...posts([-4.3, 0, 4.3], [-4.3, 4.3], -7, floor, 0.4),
			[PLANK, [0, floor, 0], [10, 0.25, 10]],
			...walls([0, floor + 0.12, -0.8], [w, h, d], { wall: WOOD, front: PLANK, side: WINDOW }),
			...gable(PLANK, [0, floor + 0.12 + h, -0.8], w, d, rise),
			...gableEnds(WOOD, [0, floor + 0.12 + h, -0.8], w, d, rise),
			[WOOD, [4.9, floor + 1, 0], [0.12, 0.12, 9.8]], [WOOD, [-2.5, floor + 1, 4.9], [5, 0.12, 0.12]],
			[WOOD, [4.9, floor + 0.55, 4.9], [0.15, 1, 0.15]], [WOOD, [4.9, floor + 0.55, -4.9], [0.15, 1, 0.15]], [WOOD, [-4.9, floor + 0.55, 4.9], [0.15, 1, 0.15]],
		],
		far: [
			[0.1, [[FAR_WOOD, [0, floor, 0], [10, 0.3, 10]], [FAR_WOOD, [0, floor + h / 2, -0.8], [w, h, d]], ...gable(FAR_WOOD, [0, floor + 0.12 + h, -0.8], w, d, rise, 0.4),
				...[[-4.3, -4.3], [4.3, -4.3], [-4.3, 4.3], [4.3, 4.3]].map(([x, z]) => [FAR_WOOD, [x, 0, z], [0.4, 6, 0.4]])]],
			[0.025, [[FAR_WOOD, [0, floor + 1.8, -0.8], [8, 3.8, 7]]]],
		],
	};
}

/** From its shore end at z 0 out to z 40. */
function jetty() {
	const length = 40, y = 2.6;
	return {
		parts: [
			...[2, 11, 20, 29, 38].flatMap((z) => posts([-1.5, 1.5], [z], -7, y + 0.9, 0.35)),
			...[5, 15, 25, 35].map((z) => [PLANK, [0, y, z], [3, 0.25, 9.96]]),
		],
		far: [[0.1, [[FAR_WOOD, [0, y, length / 2], [3, 0.3, length]], ...[2, 20, 38].map((z) => [FAR_WOOD, [0, -1, z], [3.2, 7.6, 0.35]])]], [0.02, [[FAR_WOOD, [0, y, length / 2], [3, 0.5, length]]]]],
	};
}

/** Poles with fish and nets hung to dry. */
function rack() {
	return {
		parts: [
			...posts([-3, 0, 3], [-0.8, 0.8], -1, 2.3, 0.16),
			[WOOD, [0, 2.3, -0.8], [6.6, 0.12, 0.12]], [WOOD, [0, 2.3, 0.8], [6.6, 0.12, 0.12]],
			...[-2.4, -1.2, 0, 1.2, 2.4].map((x) => [WOOD, [x, 2.36, 0], [0.1, 0.1, 2]]),
			...[-1.9, 0.7, 2].map((x) => [PLANK, [x, 1.75, x > 0 ? 0.8 : -0.8], [0.9, 1, 0.05]]),
		],
		far: [[0.05, [[FAR_WOOD, [0, 2.3, 0], [6.6, 0.15, 1.8]], [FAR_WOOD, [-3, 1.1, 0], [0.2, 2.4, 1.6]], [FAR_WOOD, [3, 1.1, 0], [0.2, 2.4, 1.6]]]], [0.03, [[FAR_WOOD, [0, 2.3, 0], [6.6, 0.2, 1.8]]]]],
	};
}

/** An open boat pulled up on the sand, its bow to +z. */
function boat() {
	const lean = 0.32, bow = 0.5;
	return {
		parts: [
			[PLANK, [0, 0.25, -0.6], [1.3, 0.2, 5.6]],
			[WOOD, [-0.85, 0.72, -0.6], [0.14, 1, 5.6], [0, 0, lean]], [WOOD, [0.85, 0.72, -0.6], [0.14, 1, 5.6], [0, 0, -lean]],
			[WOOD, [0, 0.7, -3.4], [1.9, 0.95, 0.14]],
			[WOOD, [-0.52, 0.78, 2.95], [0.14, 1.05, 2.1], [0, bow, lean * 0.6]], [WOOD, [0.52, 0.78, 2.95], [0.14, 1.05, 2.1], [0, -bow, -lean * 0.6]],
			[PLANK, [0, 0.85, -1.9], [1.8, 0.1, 0.45]], [PLANK, [0, 0.85, 0.6], [1.8, 0.1, 0.45]],
			[WOOD, [0, 2.4, 1], [0.14, 4.2, 0.14]],
		],
		far: [[0.04, [[FAR_WOOD, [0, 0.65, 0], [1.9, 0.95, 7]], [FAR_WOOD, [0, 2.4, 1], [0.16, 4.2, 0.16]]]], [0.015, [[FAR_WOOD, [0, 0.65, 0], [1.9, 0.95, 7]]]]],
	};
}

/** A hangar open to +z, for one aircraft the size of a J 29 or J 35. */
function hangar() {
	const w = 26, d = 24, h = 7, rise = 3.2;
	return {
		parts: [
			[FOUNDATION, [0, -1.3, 1], [w + 1, 2.8, d + 2]],
			[METAL, [0, h / 2, -d / 2], [w, h, 0.4]],
			...[-1, 1].flatMap((s) => [-d / 4, d / 4].map((z) => [METAL_WINDOW, [s * w / 2, h / 2, z], [0.4, h, d / 2]])),
			...[-1, 1].map((s) => [STONE, [s * (w / 2 - 1), h / 2, d / 2], [2, h, 0.8]]),
			[METAL, [0, h - 0.5, d / 2], [w - 4, 1, 0.6]],
			...[-1, 1].flatMap((s) => [-d / 4, d / 4].map((z) => [METAL, [s * (w / 4 + 0.1), h + rise / 2, z], [Math.hypot(w / 2, rise) + 0.9, 0.35, d / 2 + 0.3], [0, 0, -s * Math.atan2(rise, w / 2)]])),
			...[-1, 1].map((z) => [METAL, [0, h + rise * 0.3, z * (d / 2 - 0.3)], [w * 0.68, rise * 0.55, 0.3]]),
		],
		far: [[0.1, [
			[FAR_METAL, [0, h / 2, -d / 2], [w, h, 0.5]], ...[-1, 1].map((s) => [FAR_METAL, [s * w / 2, h / 2, 0], [0.5, h, d]]),
			...[-1, 1].map((s) => [FAR_METAL, [s * (w / 4 + 0.1), h + rise / 2, 0], [Math.hypot(w / 2, rise) + 0.9, 0.4, d + 0.6], [0, 0, -s * Math.atan2(rise, w / 2)]]),
			[FAR_STONE, [0, 0, 1], [w + 1, 0.4, d + 2]]]],
		[0.02, [[FAR_METAL, [0, h / 2 + 0.8, 0], [w, h + 1.6, d]]]]],
	};
}

function barracks() {
	const w = 24, d = 8, h = 3.2, rise = 2;
	return {
		parts: [
			[FOUNDATION, [0, -1, 0.6], [w + 0.6, 2.6, d + 1.8]],
			...walls([0, 0.3, 0], [w, h, d], { wall: METAL, front: METAL_WINDOW, side: METAL_WINDOW, door: 2 }),
			...gable(METAL, [0, h + 0.3, 0], w, d, rise),
			...gableEnds(METAL, [0, h + 0.3, 0], w, d, rise),
		],
		far: [[0.1, [[FAR_METAL, [0, h / 2 + 0.3, 0], [w, h, d]], ...gable(FAR_METAL, [0, h + 0.3, 0], w, d, rise, 0.4)]], [0.02, [[FAR_METAL, [0, 2.3, 0], [w, 4.6, d]]]]],
	};
}

function bunker() {
	return {
		parts: [
			[FOUNDATION, [0, -1, 0], [13, 2.4, 11]],
			[STONE, [0, 1.5, -4.4], [12, 2.6, 1.2]], [STONE, [-5.4, 1.5, 0], [1.2, 2.6, 7.6]], [STONE, [5.4, 1.5, 0], [1.2, 2.6, 7.6]],
			[STONE, [0, 0.9, 4.4], [12, 1.4, 1.2]], [STONE, [-5, 2.2, 4.4], [2, 1.2, 1.2]], [STONE, [5, 2.2, 4.4], [2, 1.2, 1.2]], [STONE, [0, 2.2, 4.4], [1.2, 1.2, 1.2]],
			[STONE, [0, 3.4, 0], [13, 1.2, 11]],
		],
		far: [[0.1, [[FAR_STONE, [0, 1.9, 0], [12.4, 4.2, 10.4]]]]],
	};
}

/** A radome on a stone house, 20 m high. */
function radar() {
	return {
		parts: [
			[FOUNDATION, [0, -1, 0], [13, 2.8, 13]],
			[STONE, [0, 3.4, 0], [10, 6, 10]],
			[METAL_WINDOW, [0, 8, 0], [7, 3.2, 7]],
			[METAL, [0, 9.9, 0], [10, 0.6, 10]],
			['shape_tower_radome', [0, 14.4, 0], [8.4, 8.4, 8.4]],
			[METAL, [4.4, 13, 4.4], [0.25, 5.6, 0.25]],
		],
		far: [[0.1, [[FAR_STONE, [0, 3.4, 0], [10, 6, 10]], [FAR_METAL, [0, 8.2, 0], [7, 3.8, 7]], [FAR_METAL, [0, 9.9, 0], [10, 0.6, 10]], ['batched_tower_radome', [0, 14.4, 0], [8.4, 8.4, 8.4]]]],
			[0.02, [[FAR_STONE, [0, 8.8, 0], [8.5, 17.6, 8.5]]]]],
	};
}

/** 40 m of wall along x. */
function wall() {
	return {
		parts: [[FOUNDATION, [0, -1, 0], [40, 3, 1.6]], ...[-15, -5, 5, 15].map((x) => [STONE, [x, 2, 0], [9.9, 3, 1]]), ...[-20, 0, 20].map((x) => [STONE, [x, 2.2, 0], [1.4, 3.6, 1.6]])],
		far: [[0.1, [[FAR_STONE, [0, 1.7, 0], [41, 3.6, 1.1]]]]],
	};
}

const ATOLL_BUILDINGS = {
	village: {
		fishing_hut: hut(7.5, 6, 2.7, 2.6),
		fishing_hut_small: hut(5.5, 5, 2.4, 2.2, 0.7),
		longhouse: hut(17, 8, 3.1, 3.6, 1.1),
		stilt_hut: stiltHut(),
		jetty_40: jetty(),
		drying_rack: rack(),
		fishing_boat: boat(),
	},
	outpost: { hangar_small: hangar(), barracks: barracks(), bunker: bunker(), radar_station: radar(), wall_40: wall() },
};

export { ATOLL_BUILDINGS };
