// Derives the Enterprise's lamps from its lights mesh and the lights atlas, so that every lamp can be lit on its own.
//
// In the source mesh (cvn_65_lights.glb) lamps are separate pieces of geometry, but many of them show the same dot of
// the atlas (carrier_emit.png): the whole runway centreline shares one. This script gives each piece a tile of its own:
//   - cvn_65_light_tiles.glb       the same mesh with its first UV set moved to the new tiles
//   - carrier_light_tiles.png      the new atlas: per lamp a copy of the dot it showed
//   - light_texture_cvn65.json     lamps (id, tile, position on the ship), groups and the optical landing aid
// The source files are only read. Run it again after the mesh or the atlas changed: lamps are found by their place
// and colour, and the settings of groups and of the landing aid that are already in the document are kept.
//
//   node tools/content/lights/carrier-lights.mjs [--dry]
//
// Ship axes: +Z bow, +X port, +Y up. The lamps keep the look of the source, except the ball of the landing aid: the
// source has a few of its cells painted lit, here every cell is a full lamp (red for the lowest two).

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { formatJson } from '../jsonFormat.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const at = (p) => path.join(repo, p);
const dry = process.argv.includes('--dry');
const SOURCE_MESH = at('data/assets/models/vehicles/cvn/cvn_65_lights.glb');
const SOURCE_ATLAS = at('data/assets/images/textures/carrier_emit.png');
const MESH = at('data/assets/models/vehicles/cvn/cvn_65_light_tiles.glb');
const ATLAS = at('data/assets/images/textures/carrier_light_tiles.png');
const DOC = at('data/json/assets/visuals/light_textures/light_texture_cvn65.json');

const SIZE = 128, TILE = 10, PER_ROW = Math.floor(SIZE / TILE);
const RED_BALL_CELLS = 2;
const round = (v, d = 2) => +v.toFixed(d) || 0;

// ------------------------------------------------------------------------------------------------ PNG

function readPng(file) {
	const b = fs.readFileSync(file);
	let w, h, type, depth, interlace;
	const idat = [];
	for (let o = 8; o < b.length;) {
		const length = b.readUInt32BE(o), name = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + length);
		if (name === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; interlace = d[12]; }
		if (name === 'IDAT') idat.push(d);
		o += 12 + length;
	}
	if (type !== 6 || depth !== 8 || interlace) throw new Error(`${file}: only 8-bit RGBA PNGs without interlacing are read here`);
	const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * 4, px = Buffer.alloc(stride * h);
	for (let y = 0; y < h; y++) {
		const filter = raw[y * (stride + 1)];
		for (let x = 0; x < stride; x++) {
			const a = x >= 4 ? px[y * stride + x - 4] : 0, u = y ? px[(y - 1) * stride + x] : 0, c = y && x >= 4 ? px[(y - 1) * stride + x - 4] : 0;
			const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c);
			const predicted = [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][filter];
			px[y * stride + x] = raw[y * (stride + 1) + 1 + x] + predicted;
		}
	}
	return { w, h, px };
}

function writePng(file, w, h, px) {
	const chunk = (name, data) => {
		const body = Buffer.concat([Buffer.from(name, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(zlib.crc32(body), body.length + 4);
		return out;
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
	const rows = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) px.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}

// ------------------------------------------------------------------------------------------------ mesh

const glb = Buffer.from(fs.readFileSync(SOURCE_MESH));
const jsonLength = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength));
const binStart = 28 + jsonLength;
const node = gltf.nodes.find((n) => n.mesh !== undefined);
const prim = gltf.meshes[node.mesh].primitives[0];

function accessor(i) {
	const a = gltf.accessors[i], view = gltf.bufferViews[a.bufferView];
	const n = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
	const [size, read] = { 5126: [4, 'readFloatLE'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'] }[a.componentType];
	const start = binStart + (view.byteOffset || 0) + (a.byteOffset || 0), stride = view.byteStride || size * n;
	const values = Array.from({ length: a.count }, (_, k) => Array.from({ length: n }, (_, c) => glb[read](start + k * stride + c * size)));
	return { values, offsetOf: (k) => start + k * stride };
}
const positions = accessor(prim.attributes.POSITION).values;
const uvs = accessor(prim.attributes.TEXCOORD_0);
const indices = accessor(prim.indices).values.map((v) => v[0]);

/** Mesh to ship axes: the node's turn (a half turn about Y) and move. */
function toShip([x, y, z]) {
	const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1], t = node.translation || [0, 0, 0];
	const cx = qy * z - qz * y + qw * x, cy = qz * x - qx * z + qw * y, cz = qx * y - qy * x + qw * z;
	return [x + 2 * (qy * cz - qz * cy) + t[0], y + 2 * (qz * cx - qx * cz) + t[1], z + 2 * (qx * cy - qy * cx) + t[2]];
}

// Pieces: triangles connected through shared corners.
const cornerKey = (v) => positions[v].map((c) => c.toFixed(3)).join();
const parent = new Map(positions.map((_, v) => [cornerKey(v), cornerKey(v)]));
const rootOf = (k) => { while (parent.get(k) !== k) k = parent.get(k); return k; };
for (let i = 0; i < indices.length; i += 3) {
	for (const k of [1, 2]) parent.set(rootOf(cornerKey(indices[i + k])), rootOf(cornerKey(indices[i])));
}
const pieces = new Map();
for (const v of new Set(indices)) {
	const root = rootOf(cornerKey(v));
	if (!pieces.has(root)) pieces.set(root, []);
	pieces.get(root).push(v);
}

const source = readPng(SOURCE_ATLAS);
const texel = (x, y) => {
	const o = (Math.min(source.h - 1, Math.max(0, y)) * source.w + Math.min(source.w - 1, Math.max(0, x))) * 4;
	return source.px.subarray(o, o + 4);
};
const lamps = [...pieces.values()].map((vertices) => {
	const range = (list) => list[0].map((_, c) => [Math.min(...list.map((p) => p[c])), Math.max(...list.map((p) => p[c]))]);
	const pos = range(vertices.map((v) => toShip(positions[v]))).map(([a, b]) => (a + b) / 2);
	const uv = range(vertices.map((v) => uvs.values[v]));
	const px = uv.map(([a, b], c) => [a * [source.w, source.h][c], b * [source.w, source.h][c]]);
	const centre = px.map(([a, b]) => (a + b) / 2);
	const [r, g, b] = texel(Math.floor(centre[0]), Math.floor(centre[1]));
	const color = r > 150 && g < 60 ? 'red' : r > 200 && g < 200 && b < 60 ? 'orange' : g > 200 && r < 60 ? 'green' : b > 200 ? 'white' : 'yellow';
	return { vertices, pos, px, centre, color };
});

// ------------------------------------------------------------------------------------------------ names and groups

const isAid = (l) => l.pos[0] > 41 && Math.abs(l.pos[2] + 7) < 4 && l.pos[1] > 21.8;
const onDeck = (l) => l.pos[1] > 21.5 && l.pos[1] < 21.9;
const taken = new Set();
const take = (test, prefix, sort, name) => {
	const found = lamps.filter((l) => !taken.has(l) && test(l)).sort(sort);
	found.forEach((l, i) => { taken.add(l); l.id = name ? name(l, i) : `${prefix}_${i + 1}`; });
	return found;
};
const upDown = (a, b) => b.pos[1] - a.pos[1];
const sternFirst = (a, b) => a.pos[2] - b.pos[2];
const portFirst = (a, b) => b.pos[0] - a.pos[0];

const ball = take((l) => isAid(l) && l.color !== 'red' && l.color !== 'green', 'ball', upDown); // 1 = top cell
const datums = take((l) => isAid(l) && l.color === 'green', 'datum', portFirst);
const waveoff = take(isAid, 'waveoff', (a, b) => upDown(a, b) || portFirst(a, b));
// The deck's yellow dots lie flat; the centreline ones are the larger, those along the edges stand a little prouder.
const centreline = take((l) => onDeck(l) && l.color === 'yellow' && l.px[1][1] < 8, 'runway_centre', sternFirst);
const axis = [centreline.at(-1).pos[0] - centreline[0].pos[0], centreline.at(-1).pos[2] - centreline[0].pos[2]];
const side = (l) => (l.pos[0] - centreline[0].pos[0]) * axis[1] - (l.pos[2] - centreline[0].pos[2]) * axis[0]; // + = port
const count = { port: 0, starboard: 0 };
const edges = take((l) => onDeck(l) && l.color === 'yellow', '', sternFirst, (l) => {
	const s = side(l) > 0 ? 'port' : 'starboard';
	return `runway_${s}_${++count[s]}`;
});
const ramp = take((l) => onDeck(l) && l.color === 'red', 'ramp', portFirst);
const dropline = take((l) => l.color === 'red' && l.pos[2] < -150, 'dropline', upDown); // 1 = top
const obstruction = take((l) => l.color === 'red', 'obstruction', upDown);
const beacons = take((l) => l.color === 'orange', 'yardarm', upDown);
const bow = take((l) => l.color === 'white' && l.pos[2] > 150, 'bow', portFirst);
const stern = take((l) => l.color === 'white' && l.pos[2] < -140, 'stern', portFirst);
const floods = take((l) => l.color === 'white', 'flood', upDown);
const numbers = take(() => true, 'number_panel', sternFirst);

const runway = { chase: { heading: round(Math.atan2(axis[0], axis[1]) * 180 / Math.PI), spacing: 120 }, curve: 'centerPeak', cycle: 1, base: 0.12, level: 1, hold: { distance: 400, max: 5 } };
const steady = { curve: 'constantOne', cycle: 1, level: 1 };
const coloured = { ...steady, level: 0.45 }; // brighter, red and green bleach to white
const GROUPS = [
	['runway_centre', 'Runway centreline', centreline, runway],
	['runway_edges', 'Runway edges', edges, runway],
	['ramp', 'Ramp', ramp, { ...coloured, hold: { distance: 400, max: 5 } }],
	['dropline', 'Drop line', dropline, { ...coloured, hold: { distance: 400, max: 5 } }],
	['ball', 'Landing aid: ball', ball, { ...coloured, hold: { distance: 250, max: 12, together: 'landing_aid' } }],
	['datums', 'Landing aid: datums', datums, { ...coloured, level: 0.35, hold: { distance: 250, max: 12, together: 'landing_aid' } }],
	['waveoff', 'Landing aid: wave-off', waveoff, { curve: 'zeroOneZero', cycle: 0.67, level: 0, hold: { distance: 250, max: 12, together: 'landing_aid' } }],
	['obstruction', 'Obstruction', obstruction, coloured],
	['yardarm', 'Yardarm', beacons, { curve: 'centerHump', cycle: 2.4, level: 1 }],
	['bow', 'Bow', bow, steady],
	['stern', 'Stern', stern, steady],
	['floods', 'Island floods', floods, steady],
	['numbers', 'Hull number', numbers, steady],
];

const expected = [18, 24, 7, 6, 10, 10, 16, 2, 4, 6, 3, 4, 4];
GROUPS.forEach(([id, , list], i) => {
	console.log(`${id.padEnd(14)} ${String(list.length).padStart(3)}`);
	if (list.length !== expected[i]) console.warn(`  note: ${expected[i]} in the mesh this script was written for; check the rules above`);
});
if (new Set(lamps.map((l) => l.id)).size !== lamps.length) throw new Error('two lamps have the same id');

// ------------------------------------------------------------------------------------------------ tiles

const ordered = GROUPS.flatMap(([, , list]) => list);
if (ordered.length > PER_ROW * PER_ROW) throw new Error('more lamps than tiles');
const pixels = Buffer.alloc(SIZE * SIZE * 4);
const strongest = (list) => [...list].sort((a, b) => {
	const sum = (l) => { const [r, g, bl] = texel(Math.floor(l.centre[0]), Math.floor(l.centre[1])); return r + g + bl; };
	return sum(b) - sum(a);
})[0];
const fullYellow = strongest(ball), fullRed = strongest(waveoff);

ordered.forEach((lamp, i) => {
	const tile = [(i % PER_ROW) * TILE, Math.floor(i / PER_ROW) * TILE];
	const cell = ball.indexOf(lamp);
	const look = cell < 0 ? lamp : cell >= ball.length - RED_BALL_CELLS ? fullRed : fullYellow;
	// Whole texels, so the dot is sampled exactly as before: the piece's middle goes to the tile's middle.
	const originOf = (l) => l.centre.map((c) => Math.round(c - TILE / 2));
	const from = originOf(look), own = originOf(lamp);
	lamp.px.forEach(([a, b], c) => {
		if (a - own[c] < 0.5 || b - own[c] > TILE - 0.5) throw new Error(`${lamp.id}: its dot does not fit a tile`);
	});
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
		texel(from[0] + x, from[1] + y).copy(pixels, ((tile[1] + y) * SIZE + tile[0] + x) * 4);
	}
	for (const v of lamp.vertices) {
		const uv = uvs.values[v].map((value, c) => (value * [source.w, source.h][c] - own[c] + tile[c]) / SIZE);
		glb.writeFloatLE(uv[0], uvs.offsetOf(v));
		glb.writeFloatLE(uv[1], uvs.offsetOf(v) + 4);
	}
	lamp.rect = [...tile, TILE, TILE];
});

// ------------------------------------------------------------------------------------------------ document

const old = fs.existsSync(DOC) ? JSON.parse(fs.readFileSync(DOC, 'utf8')) : null;
const oldGroups = new Map(((old && old.data.groups) || []).map((g) => [g.id, g]));
const doc = {
	_meta: old ? old._meta : { $schema: 'urn:skrot:visuals:LightTexture', lineage: { author: 'Oskar Åsbrink', createdAt: new Date().toISOString() }, status: 'DRAFT' },
	data: {
		id: 'light_texture_cvn65',
		label: 'Enterprise lamps',
		material: 'material_cvn_65_lights',
		slot: 'emissiveMap',
		atlas: 'texture_cvn_65_light_tiles',
		size: SIZE,
		groups: GROUPS.map(([id, label, list, settings]) => ({ id, label, ...settings, ...oldGroups.get(id), lamps: list.map((l) => l.id) })),
		landingAid: (old && old.data.landingAid) || {
			ball: 'ball', datums: 'datums', waveoff: 'waveoff', centreline: 'runway_centre',
			waveoffLevel: 0.5, glideslope: 3.5, cellAngle: 0.3, azimuth: 20,
			touchdown: { distance: 55, eyeAhead: 13.9, eyeAbove: 5.2 },
		},
		lamps: ordered.map((l) => ({ id: l.id, rect: l.rect, at: l.pos.map((v) => round(v)) })),
	},
};

if (dry) console.log(formatJson(doc).slice(0, 4000));
else {
	fs.writeFileSync(MESH, glb);
	writePng(ATLAS, SIZE, SIZE, pixels);
	fs.writeFileSync(DOC, formatJson(doc));
	console.log(`${ordered.length} lamps written`);
}
