#!/usr/bin/env node
// Makes the eastern terrain, Amber Atoll, from the design below: heights, ground map, runway and roads, its buildings
// and sites, and the outlines of its islets. The terrain tool edits the result like any terrain.
//
//   node tools/content/terrain/atoll.mjs             first time
//   node tools/content/terrain/atoll.mjs --force     again, over what is there: edits made in the tools are lost
//
// Then photograph its map: tools/worldmap/index.html#terrain=terrain_atoll

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUND_RATIO, groundOrigin } from '../../../client/js/3d/three/terrain/TerrainChunks.js';
import { TerrainLayers } from '../../terrain/terrainLayers.js';
import { siteFootprints } from '../../terrain/sites.js';
import { ATOLL_BUILDINGS } from './atollBuildings.js';
import { AtollShape, hash } from './atollShape.js';
import { writeContent } from '../contentWrite.js';
import { encodePng } from '../png.js';
import { exportAll } from '../terrainChunks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const force = process.argv.includes('--force');

// ---------------------------------------------------------------------------------------------- design

const KEY = 'atoll';
const TERRAIN = `terrain_${KEY}`;
const SIDE = 1024, SPACING = 10;    // height samples, m between them
const HEIGHT_MIN = -200;            // as the client stores heights (TerrainData.js)

const DESIGN = {
	seed: 11,
	centre: [5120, 5000],
	radius: 3150,
	reef: 520,          // m across the shallow flat of the ring
	seaDepth: 198,
	lagoonDepth: 19,
	passes: [{ angle: 320, width: 260, depth: 22 }, { angle: 166, width: 300, depth: 24 }, { angle: 57, width: 200, depth: 15 }],
	// half: degrees from its middle to its ends; offset: of its middle line from the ring's
	islets: [
		{ id: 'tern_island', label: 'Tern Island', type: 'grassland', angle: 90, half: 23, width: 860, height: 6.4, rough: 0.45 },
		{ id: 'long_islet', label: 'Long Islet', type: 'forest', angle: 30, half: 17, width: 560, height: 8 },
		{ id: 'heron_islet', label: 'Heron Islet', type: 'forest', angle: 343, half: 13, width: 600, height: 8 },
		{ id: 'north_islet', label: 'North Islet', type: 'forest', angle: 286, half: 19, width: 660, height: 9 },
		{ id: 'kite_islet', label: 'Kite Islet', type: 'forest', angle: 246, half: 10, width: 520, height: 7.5 },
		{ id: 'west_islet', label: 'West Islet', type: 'forest', angle: 198, half: 18, width: 620, height: 8.5 },
		{ id: 'little_kite', label: 'Little Kite', type: 'forest', angle: 228, half: 4.5, width: 280, height: 5.5, offset: 60 },
		{ id: 'pass_islet', label: 'Pass Islet', type: 'forest', angle: 8, half: 5, width: 330, height: 6, offset: 40 },
		{ id: 'crab_cay', label: 'Crab Cay', type: 'beach', angle: 149, half: 6, width: 260, height: 3.4, offset: -40 },
		{ id: 'shell_cay', label: 'Shell Cay', type: 'beach', angle: 264, half: 3, width: 170, height: 3.4, offset: -60 },
		{ id: 'egg_cay', label: 'Egg Cay', type: 'beach', angle: 133, half: 4.5, width: 210, height: 3.2, offset: 30 },
	],
	rock: { id: 'old_smoker', label: 'Old Smoker', type: 'hills', pos: [4350, 4350], radius: 520, height: 118 },
	flats: [],          // {minX, minZ, maxX, maxZ, y, blend}: level ground
};

const VILLAGES = [
	{ id: 'driftwood', label: 'Driftwood', angle: 285, huts: 15, stilts: 6, jetties: 2 },
	{ id: 'lantern_bay', label: 'Lantern Bay', angle: 344, huts: 11, stilts: 4, jetties: 1 },
	{ id: 'netmenders', label: 'Netmenders', angle: 200, huts: 12, stilts: 5, jetties: 2 },
];

const shape = new AtollShape(DESIGN);

// The base: a runway along x on the sea side of Tern Island, its buildings on the lagoon side.
const ORIGIN = groundOrigin(SPACING), TEXEL = SPACING / GROUND_RATIO;
const toTexel = (v) => Math.round((v - ORIGIN) / TEXEL);
const RUNWAY = { x: DESIGN.centre[0], z: shape.place(90, 90)[1], length: 1500, width: 30 };
const BASE = { x: RUNWAY.x + 60, z: RUNWAY.z - 240 }; // middle of its apron
DESIGN.flats.push({ minX: RUNWAY.x - 790, maxX: RUNWAY.x + 790, minZ: RUNWAY.z - 45, maxZ: RUNWAY.z + 45, y: 5, blend: 110 });
DESIGN.flats.push({ minX: BASE.x - 300, maxX: BASE.x + 330, minZ: BASE.z - 130, maxZ: RUNWAY.z - 45, y: 5, blend: 90 });

// ---------------------------------------------------------------------------------------------- documents

const createdAt = new Date().toISOString();
const writes = [];
const WORLD = 'data/json/assets/world';
const round = (v, digits = 2) => Number(v.toFixed(digits)) || 0;

function put(file, schema, data) {
	writes.push({ path: `${file}.json`, doc: { _meta: { $schema: `urn:skrot:world:${schema}`, lineage: { author: 'skrot', createdAt }, status: 'DRAFT' }, data } });
}

/** Documents of the entries of a list, one each, named as the other content is; returns their ids. */
function putEntries(folder, schema, owner, list, entries) {
	const used = {};
	return entries.map(({ entry, pos, rot = [0, 0, 0], scale = [1, 1, 1] }) => {
		const n = used[entry] = (used[entry] || 0) + 1;
		const id = `${owner}__${list}_${entry}${n > 1 ? `_${n}` : ''}`;
		put(`${folder}/${owner}/${id}`, schema, { id, entry_id: entry, pos: pos.map((v) => round(v, 3)), rot: rot.map((v) => round(v, 4)), scale: scale.map((v) => round(v, 3)) });
		return id;
	});
}

for (const [group, buildings] of Object.entries(ATOLL_BUILDINGS)) {
	for (const [name, { parts, far }] of Object.entries(buildings)) {
		const structure = `structure_${name}`, building = `building_${name}`;
		const folder = `${WORLD}/buildings/structures/${group}`;
		const shapes = putEntries(folder, 'StructureShape', structure, 'shapes', parts.map(([entry, pos, scale, rot]) => ({ entry, pos, rot, scale })));
		put(`${folder}/${structure}`, 'Structure', { id: structure, shapes });
		const structures = putEntries(`${WORLD}/buildings`, 'BuildingStructure', building, 'structures', [{ entry: structure, pos: [0, 0, 0] }]);
		const plain = ([batched, pos, scale, rot = [0, 0, 0]]) => ({ batched, pos: pos.map((v) => round(v)), rot: rot.map((v) => round(v, 4)), scale: scale.map((v) => round(v)) });
		put(`${WORLD}/buildings/${building}`, 'Building', { id: building, structures, lods: far.map(([screen_size, list]) => ({ screen_size, shapes: list.map(plain) })) });
	}
}

// ---------------------------------------------------------------------------------------------- villages

const sites = []; // {id, label, category, pos, buildings: [{entry, pos (world), yaw, sea}], area}
const facing = ([x, z]) => Math.atan2(x, z); // the yaw that turns +z to a direction

/** Where the lagoon shore is at an angle of the ring: across (m), height there 0. */
function lagoonShore(heightAt) {
	let across = 300;
	while (across > -700 && !(heightAt(across) < 0 && across < -60)) across -= 4;
	return across;
}

/** Spots for buildings: each keeps its distance from those before it. */
class Plot {
	constructor() { this.taken = []; }
	claim(x, z, radius) {
		if (this.taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.radius + radius)) return false;
		this.taken.push({ x, z, radius });
		return true;
	}
}

function village({ id, label, huts, stilts, jetties }, place, seed) {
	// place(along, in): position and direction to the water, along the shore and in from it (m; negative: out in the water).
	const plot = new Plot(), buildings = [];
	let n = 0;
	const random = () => hash(n++, seed, DESIGN.seed);
	const add = (entry, { x, z, yaw }, extra = {}) => buildings.push({ entry: `building_${entry}`, x, z, yaw, ...extra });
	const height = (p) => shape.heightAt(p.x, p.z);

	// Jetties first, with huts on stilts beside them; then the village behind them.
	let stiltsLeft = stilts;
	for (let j = 0; j < jetties; j++) {
		const along = (j - (jetties - 1) / 2) * 110 + (random() - 0.5) * 16;
		const pieces = 3;
		for (let k = 0; k < pieces; k++) {
			const p = place(along, 14 - k * 40);
			add('jetty_40', p, { sea: true });
		}
		for (let m = -20; m <= 80; m += 10) { const p = place(along, -m); plot.claim(p.x, p.z, 5); }
		const here = Math.ceil(stiltsLeft / (jetties - j));
		for (let k = 0; k < here; k++) {
			const side = k % 2 ? 1 : -1;
			const p = place(along + side * 6.4, -42 - Math.floor(k / 2) * 21);
			add('stilt_hut', { ...p, yaw: p.yaw - side * Math.PI / 2 }, { sea: true });
		}
		stiltsLeft -= here;
	}
	const centre = place(0, 62);
	const house = place(6, 58);
	plot.claim(house.x, house.z, 13);
	add('longhouse', house);
	for (let tries = 0, made = 0; made < huts && tries < 900; tries++) {
		const spread = 60 + made * 7;
		const p = place((random() * 2 - 1) * spread, 30 + random() * 85);
		if (height(p) < 1.7 || height(p) > 9 || !plot.claim(p.x, p.z, 8.5)) continue;
		add(random() < 0.4 ? 'fishing_hut_small' : 'fishing_hut', { ...p, yaw: p.yaw + (random() - 0.5) * 0.7 });
		made++;
	}
	for (const [entry, count, from, to, radius] of [['fishing_boat', 7, 5, 16, 4], ['drying_rack', 6, 18, 40, 5]]) {
		for (let tries = 0, made = 0; made < count && tries < 300; tries++) {
			const p = place((random() * 2 - 1) * 120, from + random() * (to - from));
			if (height(p) < 0.5 || !plot.claim(p.x, p.z, radius)) continue;
			add(entry, { ...p, yaw: p.yaw + (random() - 0.5) * 0.9 });
			made++;
		}
	}
	sites.push({
		id: `site_${id}`, label, category: 'village', x: centre.x, z: centre.z, buildings,
		area: [[-175, -130], [0, -150], [175, -130], [195, 40], [130, 150], [-130, 150], [-195, 40]].map(([a, b]) => { const p = place(a, b); return [Math.round(p.x), Math.round(p.z)]; }),
		design: { density: 0.25, buildingHeight: [3, 8], seed: DESIGN.seed },
		clearing: { pos: [centre.x, centre.z], radius: 165 },
	});
}

VILLAGES.forEach((v, i) => {
	const degrees = (m) => m / DESIGN.radius * 180 / Math.PI;
	village(v, (along, inland) => {
		const angle = v.angle + degrees(along);
		const [ux, uz] = shape.outward(angle);
		const shore = lagoonShore((across) => shape.heightAt(...shape.place(angle, across)));
		const [x, z] = shape.place(angle, shore + inland);
		return { x, z, yaw: facing([-ux, -uz]) };
	}, 100 + i);
});

// A fourth at the foot of the rock, on its sheltered south-east side.
{
	const { pos, radius } = DESIGN.rock;
	village({ id: 'smoker_landing', label: "Smoker's Landing", huts: 8, stilts: 3, jetties: 1 }, (along, inland) => {
		const a = 48 * Math.PI / 180 + along / radius;
		const dir = [Math.cos(a), Math.sin(a)];
		let r = radius * 1.5;
		while (r > 100 && shape.heightAt(pos[0] + dir[0] * r, pos[1] + dir[1] * r) < 0) r -= 4;
		return { x: pos[0] + dir[0] * (r - inland), z: pos[1] + dir[1] * (r - inland), yaw: facing(dir) };
	}, 140);
}

// ---------------------------------------------------------------------------------------------- the base

{
	const { x, z } = BASE;
	const at = (entry, dx, dz, yaw = 0, scale = 1) => ({ entry: `building_${entry}`, x: x + dx, z: z + dz, yaw, scale });
	const toRunway = Math.PI / 2; // the older buildings have their entrance at -x
	const walls = [];
	const [left, right, back, front] = [90, 250, -130, -10]; // the walled yard, from the middle of the apron
	for (let i = 0; i < 4; i++) walls.push(at('wall_40', left + 20 + i * 40, back));
	for (const i of [0, 3]) walls.push(at('wall_40', left + 20 + i * 40, front)); // the gate between them
	for (let i = 0; i < 3; i++) for (const side of [left, right]) walls.push(at('wall_40', side, back + 20 + i * 40, toRunway));
	sites.push({
		id: 'site_fort_tern', label: 'Fort Tern', category: 'compound', x: x + 170, z: z - 70,
		buildings: [
			...walls,
			at('radar_station', 222, -104), at('barracks', 120, -106), at('barracks', 160, -106), at('barracks', 120, -78), at('block_alpha', 220, -48, toRunway, 0.8),
			at('bunker', 300, 20, toRunway), at('bunker', 300, -90, toRunway), at('bunker', -290, 30, -toRunway),
		],
		area: [[80, -140], [315, -140], [325, 45], [80, 0]].map(([a, b]) => [Math.round(x + a), Math.round(z + b)]),
		design: { density: 0.3, buildingHeight: [4, 22], seed: DESIGN.seed },
	});
	sites.push({
		id: 'site_airport_tern', label: 'Tern Airfield', category: 'airport', x: x - 60, z: z - 40,
		buildings: [
			...[-215, -180, -145].map((dx) => at('hangar_small', dx, -78)),
			at('tower_alpha', -60, -80, toRunway), at('terminal_x60y7z40', 20, -84, toRunway, 0.7),
		],
		area: [[RUNWAY.x - 850, RUNWAY.z + 110], [RUNWAY.x - 850, RUNWAY.z - 90], [x - 270, z - 130], [x + 78, z - 130], [x + 90, z + 20], [RUNWAY.x + 850, RUNWAY.z - 90], [RUNWAY.x + 850, RUNWAY.z + 110]].map((p) => p.map(Math.round)),
		design: { density: 0.1, buildingHeight: [7, 30], seed: DESIGN.seed },
	});
}

const SITE_PADS = {
	compound: { paved: 140, margin: 2, grade: true, bank: 15 },
	airport: { paved: 202, margin: 5, grade: true, bank: 15 },
	village: { paved: 10, margin: 0.5, grade: false, bank: 15 }, // the sand as it is, but nothing grows through the floors
};

// ---------------------------------------------------------------------------------------------- runway and roads

const apronRect = (x0, z0, x1, z1) => ({ x0: toTexel(x0), z0: toTexel(z0), x1: toTexel(x1) - 1, z1: toTexel(z1) - 1 });
const surfaces = [
	{
		type: 'runway', name: 'Tern runway', ...apronRect(RUNWAY.x - RUNWAY.length / 2, RUNWAY.z - RUNWAY.width / 2, RUNWAY.x + RUNWAY.length / 2, RUNWAY.z + RUNWAY.width / 2),
		designators: ['09', '27'], thresholds: true, centerline: true, edgeLines: true, touchdown: true, overrun: [16, 16], shoulder: 3, grade: false, bank: 40, padWiden: 1,
	},
	{ type: 'apron', name: 'Tern apron', ...apronRect(BASE.x - 240, BASE.z - 62, BASE.x + 60, BASE.z + 30), edgeLines: true, shoulder: 1, grade: false, bank: 20 },
];
const road = (name, width, paved, points, extra = {}) => ({ name, width, shoulder: 2, paved, grade: false, bank: 10, centerline: false, nodes: points.map(([x, z]) => [round(x, 1), round(shape.heightAt(x, z), 1), round(z, 1)]), ...extra });
const taxiway = (x) => road('Taxiway', 14, 202, [[x, BASE.z + 24], [x, (BASE.z + RUNWAY.z) / 2], [x, RUNWAY.z - RUNWAY.width / 2 + 2]], { centerline: true });
const roads = [
	taxiway(BASE.x - 200), taxiway(BASE.x + 30),
	road('Fort road', 7, 140, [[BASE.x + 55, BASE.z - 5], [BASE.x + 110, BASE.z + 12], [BASE.x + 170, BASE.z + 4], [BASE.x + 170, BASE.z - 60], [BASE.x + 165, BASE.z - 92]]),
	road('Bunker track', 5, 40, [[BASE.x + 170, BASE.z + 8], [BASE.x + 240, BASE.z + 16], [BASE.x + 288, BASE.z + 20]]),
];
/** A track along an islet through its village. */
function track(name, angle, from, to, across) {
	const points = [];
	for (let a = from; a <= to; a += 1.5) points.push(shape.place(angle + a, across + 18 * Math.sin(a * 1.3)));
	roads.push(road(name, 4, 40, points));
}
track('Driftwood track', 285, -14, 15, -95);
track('Lantern Bay track', 344, -10, 9, -80);
track('Netmenders track', 200, -15, 12, -90);

// ---------------------------------------------------------------------------------------------- heights and ground

console.time('terrain');
const world = new Float32Array(SIDE * SIDE);
for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) world[j * SIDE + i] = shape.heightAt(i * SPACING, j * SPACING);

const groundSide = SIDE * GROUND_RATIO;
const ground = new Uint8Array(groundSide * groundSide * 4);
const clearings = sites.filter((s) => s.clearing).map((s) => s.clearing);
const heightOf = (x, z) => {
	const fx = Math.min(SIDE - 1.001, Math.max(0, x / SPACING)), fz = Math.min(SIDE - 1.001, Math.max(0, z / SPACING));
	const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * SIDE + i;
	return (world[k] * (1 - tx) + world[k + 1] * tx) * (1 - tz) + (world[k + SIDE] * (1 - tx) + world[k + SIDE + 1] * tx) * tz;
};
for (let j = 0; j < groundSide; j++) {
	for (let i = 0; i < groundSide; i++) {
		const x = ORIGIN + (i + 0.5) * TEXEL, z = ORIGIN + (j + 0.5) * TEXEL, at = (j * groundSide + i) * 4;
		ground.set(shape.groundAt(x, z, heightOf(x, z), clearings), at);
		ground[at + 3] = 255;
	}
}
const baseGround = Buffer.from(ground);

const stored = Float32Array.from(world, (h) => h - HEIGHT_MIN);
const layers = new TerrainLayers({
	side: SIDE, unitScale: SPACING, heightOffset: HEIGHT_MIN, maxStoredHeight: 2800, heights: stored, exportHeights: () => world, commit() {},
	ground: { data: ground, side: groundSide, texelSize: TEXEL, origin: ORIGIN, commit() {} },
});

const siteDocs = new Map();
for (const s of sites) {
	const y = Math.round(shape.heightAt(s.x, s.z)) || 1; // not 0: what stands in the water is placed from here
	const pos = [Math.round(s.x), y, Math.round(s.z)];
	const entries = s.buildings.map((b) => ({ entry: b.entry, pos: [b.x - pos[0], b.sea ? -y : 0, b.z - pos[2]], rot: [0, b.yaw, 0], scale: Array(3).fill(b.scale || 1) }));
	const buildings = putEntries(`${WORLD}/sites`, 'SiteBuilding', s.id, 'buildings', entries);
	put(`${WORLD}/sites/${s.id}`, 'Site', { id: s.id, label: s.label, category: s.category, terrain: TERRAIN, pos, area: s.area, design: s.design, buildings });
	siteDocs.set(s.id, s.category);
}
const written = new Map(writes.map((w) => [w.doc.data.id, w.doc.data]));
const files = new Map(fs.readdirSync(path.join(ROOT, WORLD, 'buildings'), { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => [path.basename(f, '.json'), path.join(ROOT, WORLD, 'buildings', f)]));
const fetchData = async (id) => written.get(id) || JSON.parse(fs.readFileSync(files.get(id), 'utf8')).data;
const pads = [];
for (const [id, category] of siteDocs) pads.push({ cfg: { site: id, ...SITE_PADS[category] }, pads: (await siteFootprints(id, fetchData, (x, z) => layers.baseHeightAt(x, z))).buildings });

layers.setRoads(roads);
layers.setSites(pads);
layers.setSurfaces(surfaces);
layers.composeAll();
console.timeEnd('terrain');

// ---------------------------------------------------------------------------------------------- the terrain's documents

const files2 = { heights: `heights_${KEY}`, ground: `terrainmap_${KEY}`, map: `worldmap_${KEY}` };
const ids = { heights: `terrain_heights_${KEY}`, roads: `terrain_roads_${KEY}`, areas: `terrain_areas_${KEY}` };
const composed = Float32Array.from(stored, (h) => h + HEIGHT_MIN);
const range = composed.reduce(([a, b], h) => [Math.min(a, h), Math.max(b, h)], [Infinity, -Infinity]).map((v) => round(v, 1));

put(`${WORLD}/terrain/${ids.heights}`, 'TerrainHeights', { id: ids.heights, heights: files2.heights, format: 'float32le', units: 'm', width: SIDE, height: SIDE, spacing: SPACING, range });
put(`${WORLD}/terrain/${ids.roads}`, 'TerrainRoads', { id: ids.roads, heights: ids.heights, ground: files2.ground, roads, surfaces, sites: pads.map((p) => p.cfg) });
const ringOutline = Array.from({ length: 24 }, (_, i) => shape.place(i * 15, 480).map(Math.round));
const { rock } = DESIGN;
put(`${WORLD}/terrain/${ids.areas}`, 'TerrainAreas', {
	id: ids.areas,
	areas: [
		{ id: 'amber_atoll', label: 'Amber Atoll', type: 'reef', area: ringOutline, design: { height: [-DESIGN.lagoonDepth - 4, 3], seed: DESIGN.seed } },
		...DESIGN.islets.map((islet) => ({
			id: islet.id, label: islet.label, type: islet.type, area: shape.isletOutline(islet), blend: 90,
			design: { density: islet.type === 'forest' ? 0.7 : 0.15, height: [0, islet.height], roughness: 0.1, seed: DESIGN.seed },
		})),
		{
			id: rock.id, label: rock.label, type: rock.type, blend: 60, design: { density: 0.5, height: [0, rock.height], roughness: 0.7, seed: DESIGN.seed },
			area: Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)].map((v, k) => Math.round(rock.pos[k] + v * rock.radius * 1.15))),
		},
	],
});
put(`${WORLD}/terrain/${TERRAIN}`, 'Terrain', { id: TERRAIN, label: 'Amber Atoll', heights: ids.heights, ground: files2.ground, map: files2.map, roads: ids.roads, areas: ids.areas, forest: 'forest_palms' });

// ---------------------------------------------------------------------------------------------- writing

const assets = [
	[`data/assets/terrain/${files2.heights}.r32`, Buffer.from(composed.buffer)],
	[`resources/assets/terrain/${files2.heights}.r32`, Buffer.from(world.buffer)],
	[`data/assets/images/textures/${files2.ground}.png`, encodePng(groundSide, groundSide, ground)],
	[`resources/assets/images/textures/${files2.ground}.png`, encodePng(groundSide, groundSide, baseGround)],
];
const there = [...assets.map(([file]) => file), `${WORLD}/terrain/${TERRAIN}.json`].filter((file) => fs.existsSync(path.join(ROOT, file)));
if (there.length && !force) throw new Error(`There already (--force writes over them):\n${there.join('\n')}`);

// Entries of an earlier run that this one does not have.
const now = new Set(writes.map((w) => w.path));
const deletes = [...new Set([...sites.map((s) => `${WORLD}/sites/${s.id}`),
	...Object.entries(ATOLL_BUILDINGS).flatMap(([group, list]) => Object.keys(list).map((name) => `${WORLD}/buildings/structures/${group}/structure_${name}`))])]
	.filter((folder) => fs.existsSync(path.join(ROOT, folder)))
	.flatMap((folder) => fs.readdirSync(path.join(ROOT, folder)).map((f) => `${folder}/${f}`)).filter((file) => !now.has(file));
// What an earlier run wrote keeps its _meta, so only documents that differ change.
const changed = writes.filter(({ path: file, doc }) => {
	const full = path.join(ROOT, file);
	if (!fs.existsSync(full)) return true;
	const known = JSON.parse(fs.readFileSync(full, 'utf8'));
	doc._meta = known._meta;
	for (const key of ['mapTiles', 'chunks', 'groundChunks']) if (known.data[key]) doc.data[key] = known.data[key]; // of other tools
	return JSON.stringify(known) !== JSON.stringify(doc);
});
if (changed.length || deletes.length) writeContent({ writes: changed, deletes });
for (const [file, bytes] of assets) {
	fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
	fs.writeFileSync(path.join(ROOT, file), bytes);
}
for (const r of exportAll({ ids: [ids.heights, TERRAIN] })) console.log(`${r.id} ${r.kind}: ${r.written} written, ${r.unchanged} unchanged`);
console.log(`${writes.length} documents, ${changed.length} written, ${deletes.length} removed; heights ${range.join(' .. ')} m; ${sites.map((s) => `${s.label} ${s.buildings.length}`).join(', ')}`);
