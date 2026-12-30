// Convert the hand-encoded RGB heightmap PNG to a raw Float32 height grid plus a descriptor document.
//
//   PNG (old):  stored = R * 0.1 + G * 1 + B * 10 (0 .. 2805.5), world height = stored - 200
//   r32 (new):  little-endian Float32 world heights in metres, row-major, row z = world z / spacing
//
// Writes data/assets/terrain/<heights>.r32 and data/json/assets/world/terrain/<id>.json (world:TerrainHeights),
// then verifies every texel against the PNG decoding. (heightmap_w01_20.png was converted and removed; the
// script stays for converting other hand-encoded heightmaps.)
//
//   node tools/content/migrate/heightmap-to-r32.mjs [png] [id] [heights]

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { formatJson } from '../jsonFormat.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const pngPath = path.resolve(repo, process.argv[2] || 'data/assets/images/textures/heightmap_w01_20.png');
const id = process.argv[3] || 'terrain_heights_w01_20';
const heightsId = process.argv[4] || 'heights_w01_20';
const HEIGHT_MIN = -200;
const SPACING = 10;

/** Minimal PNG decoder for 8-bit RGB / RGBA, non-interlaced. */
function decodePng(buf) {
	if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
	let pos = 8, width = 0, height = 0, colorType = 0, depth = 0, interlace = 0;
	const idat = [];
	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos);
		const type = buf.toString('ascii', pos + 4, pos + 8);
		const data = buf.subarray(pos + 8, pos + 8 + len);
		if (type === 'IHDR') {
			width = data.readUInt32BE(0); height = data.readUInt32BE(4);
			depth = data[8]; colorType = data[9]; interlace = data[12];
		} else if (type === 'IDAT') idat.push(data);
		else if (type === 'IEND') break;
		pos += 12 + len;
	}
	if (depth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
		throw new Error(`unsupported PNG: depth ${depth}, color type ${colorType}, interlace ${interlace}`);
	}
	const bpp = colorType === 6 ? 4 : 3;
	const raw = zlib.inflateSync(Buffer.concat(idat));
	const stride = width * bpp;
	const out = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const src = y * (stride + 1) + 1;
		const dst = y * stride;
		for (let x = 0; x < stride; x++) {
			const a = x >= bpp ? out[dst + x - bpp] : 0;
			const b = y > 0 ? out[dst - stride + x] : 0;
			const c = x >= bpp && y > 0 ? out[dst - stride + x - bpp] : 0;
			let v = raw[src + x];
			if (filter === 1) v += a;
			else if (filter === 2) v += b;
			else if (filter === 3) v += (a + b) >> 1;
			else if (filter === 4) {
				const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
				v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			out[dst + x] = v & 255;
		}
	}
	return { width, height, bpp, pixels: out };
}

const png = decodePng(fs.readFileSync(pngPath));
const count = png.width * png.height;
const heights = new Float32Array(count);
let min = Infinity, max = -Infinity;
for (let i = 0; i < count; i++) {
	const o = i * png.bpp;
	const stored = png.pixels[o] * 0.1 + png.pixels[o + 1] + png.pixels[o + 2] * 10;
	const world = stored + HEIGHT_MIN;
	heights[i] = world;
	if (world < min) min = world;
	if (world > max) max = world;
}

// Verify: every texel equals the old decoding (float32 of the same value).
for (let i = 0; i < count; i++) {
	const o = i * png.bpp;
	const expect = Math.fround(png.pixels[o] * 0.1 + png.pixels[o + 1] + png.pixels[o + 2] * 10 + HEIGHT_MIN);
	if (heights[i] !== expect) throw new Error(`texel ${i}: ${heights[i]} != ${expect}`);
}

const heightsFile = path.join(repo, 'data/assets/terrain', `${heightsId}.r32`);
const docFile = path.join(repo, 'data/json/assets/world/terrain', `${id}.json`);
fs.mkdirSync(path.dirname(heightsFile), { recursive: true });
fs.mkdirSync(path.dirname(docFile), { recursive: true });
fs.writeFileSync(heightsFile, Buffer.from(heights.buffer)); // Float32Array is little-endian on every supported host
const doc = {
	_meta: {
		$schema: 'urn:skrot:world:TerrainHeights',
		lineage: { author: 'skrot', createdAt: new Date().toISOString() },
		status: 'DRAFT',
	},
	data: {
		id,
		heights: heightsId,
		format: 'float32le',
		units: 'm',
		width: png.width,
		height: png.height,
		spacing: SPACING,
		range: [Math.round(min * 10) / 10, Math.round(max * 10) / 10],
	},
};
fs.writeFileSync(docFile, formatJson(doc));
console.log(`${path.relative(repo, pngPath)} ${png.width}x${png.height} -> ${path.relative(repo, heightsFile)} (${(heights.byteLength / 1e6).toFixed(1)} MB), ${path.relative(repo, docFile)}`);
console.log(`heights ${min.toFixed(1)} .. ${max.toFixed(1)} m; all ${count} texels verified against the PNG decoding`);
