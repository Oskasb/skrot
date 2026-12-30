#!/usr/bin/env node
// Make tiles of a tile atlas seamless: each tile's edges meet the opposite edges, so it repeats without visible seams.
//
//   node tools/textures/seamless-tiles.mjs --src <atlas.png> --out <atlas.png> --tiles 6:0-7,7:0-7
//        [--grid 8] [--edge 0.3] [--normal]
//
// --tiles  rows:columns to process, e.g. "7:0-7" (row 7, all columns) or "6:2,6:5"; rows / columns count from 0 at
//          the top left.
// --edge   width of the blend zone at each edge, as a share of the tile (0..0.5).
// --normal the atlas is a normal map: blend the normals' xy and rebuild z (unit length).
//
// How: the tile is blended with a copy of itself moved by half a tile along x - that copy wraps seamlessly at its own
// x edges, since they hold the middle of the original - using the copy near the x edges and the original in the middle
// (where the copy has its own seam). Then the same along y on the result. Each pass makes one axis seamless without
// breaking the other. The blend keeps the contrast (weights divided by sqrt(w1^2 + w2^2) around the tile's mean), so
// the blend zones do not come out flatter than the rest. Lines inside the tile that jump much more than the rest
// (hand-painted streaks, damaged rows) are blended in a narrow band with a copy moved by a quarter tile - the
// quarter that puts that copy's own seam far from the line. The source stays as it was;
// the result goes to --out.

import fs from 'node:fs';
import zlib from 'node:zlib';

function args() {
	const a = process.argv.slice(2), o = { grid: 8, edge: 0.3, normal: false };
	for (let i = 0; i < a.length; i++) {
		const k = a[i];
		if (k === '--normal') o.normal = true;
		else o[k.replace(/^--/, '')] = a[++i];
	}
	if (!o.src || !o.out || !o.tiles) {
		console.error('usage: seamless-tiles.mjs --src <png> --out <png> --tiles 7:0-7[,6:0-7] [--grid 8] [--edge 0.3] [--normal]');
		process.exit(1);
	}
	o.grid = +o.grid;
	o.edge = Math.min(0.5, Math.max(0.02, +o.edge));
	o.list = [];
	for (const part of String(o.tiles).split(',')) {
		const [r, c] = part.split(':');
		const range = (s) => (s.includes('-') ? (([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))(s.split('-').map(Number)) : [Number(s)]);
		for (const row of range(r)) for (const col of range(c)) o.list.push([row, col]);
	}
	return o;
}

// ---------------------------------------------------------------------------------------------- PNG (8-bit RGB / RGBA)

function decodePng(buf) {
	let pos = 8, width = 0, height = 0, depth = 0, type = 0;
	const idat = [];
	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos), t = buf.toString('ascii', pos + 4, pos + 8), d = buf.subarray(pos + 8, pos + 8 + len);
		if (t === 'IHDR') { width = d.readUInt32BE(0); height = d.readUInt32BE(4); depth = d[8]; type = d[9]; if (d[12]) throw new Error('interlaced PNGs are not supported'); }
		else if (t === 'IDAT') idat.push(d);
		else if (t === 'IEND') break;
		pos += 12 + len;
	}
	if (depth !== 8 || (type !== 2 && type !== 6)) throw new Error(`only 8-bit RGB / RGBA PNGs (got depth ${depth}, type ${type})`);
	const bpp = type === 6 ? 4 : 3, stride = width * bpp;
	const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++) {
		const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		for (let x = 0; x < stride; x++) {
			const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y > 0 ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
			let v = line[x];
			if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
			else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
			px[y * stride + x] = v & 255;
		}
	}
	return { width, height, bpp, type, px };
}

const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (buf) => { let c = -1; for (const byte of buf) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, body) {
	const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
	const tb = Buffer.concat([Buffer.from(type), body]);
	const c = Buffer.alloc(4); c.writeUInt32BE(crc(tb));
	return Buffer.concat([len, tb, c]);
}
function encodePng({ width, height, bpp, type, px }) {
	const stride = width * bpp, rows = Buffer.alloc((stride + 1) * height);
	// Filter "up" (2) for every row: simple and compresses image data well.
	for (let y = 0; y < height; y++) {
		rows[y * (stride + 1)] = 2;
		for (let x = 0; x < stride; x++) rows[y * (stride + 1) + 1 + x] = (px[y * stride + x] - (y > 0 ? px[(y - 1) * stride + x] : 0)) & 255;
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = type;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------------------------------------- seamless

const smooth = (t) => t * t * (3 - 2 * t);

/** Weight of the moved copy at position i of n: 1 at the edges, 0 from `edge` of the way in. */
function edgeWeight(i, n, edge) {
	const d = Math.min(i + 0.5, n - i - 0.5) / n; // distance to the nearest edge, as a share of the tile
	return 1 - smooth(Math.min(1, d / edge));
}

/**
 * Lines inside the tile that stand out along an axis: lines whose jump to the previous line is over DEFECT_RATIO
 * times the median. Returns per line the weight of the quarter-moved copy (fading out over DEFECT_REACH lines) and
 * which quarter to move by (n / 4 or 3n / 4: the one whose seam, at n - shift, is far from the line).
 */
const DEFECT_RATIO = 1.5, DEFECT_REACH = 4;
function defectWeights(ch, n, axis) {
	const at = (src, i, j) => (axis === 'x' ? src[j * n + i] : src[i * n + j]);
	const jump = new Float32Array(n);
	for (let i = 1; i < n; i++) {
		let sum = 0;
		for (const src of ch) for (let j = 0; j < n; j++) sum += Math.abs(at(src, i, j) - at(src, i - 1, j));
		jump[i] = sum / (n * ch.length);
	}
	const sorted = Array.from(jump.slice(1)).sort((a, b) => a - b);
	const median = sorted[sorted.length >> 1];
	const w = new Float32Array(n), shift = new Int32Array(n).fill(n >> 2);
	const q1 = n >> 2, q3 = n - q1;
	for (let i = 1; i < n; i++) {
		if (jump[i] <= DEFECT_RATIO * median) continue;
		// The copy moved by q has its seam at n - q: use the quarter whose seam is further from this line.
		const q = Math.abs(i - (n - q1)) > Math.abs(i - (n - q3)) ? q1 : q3;
		for (const line of [i - 1, i]) {
			for (let k = -DEFECT_REACH; k <= DEFECT_REACH; k++) {
				const m = line + k;
				if (m < 0 || m >= n) continue;
				const wk = 1 - smooth(Math.abs(k) / DEFECT_REACH);
				if (wk > w[m]) { w[m] = wk; shift[m] = q; }
			}
		}
	}
	return { w, shift };
}

/** One pass along an axis ('x' or 'y') over a tile of channels (Float32Array per channel, n x n). */
function seamlessPass(ch, n, axis, edge) {
	const half = n >> 1;
	const defects = defectWeights(ch, n, axis);
	return ch.map((src) => {
		let mean = 0;
		for (const v of src) mean += v;
		mean /= src.length;
		const out = new Float32Array(src.length);
		for (let y = 0; y < n; y++) {
			for (let x = 0; x < n; x++) {
				const i = axis === 'x' ? x : y;
				const we = edgeWeight(i, n, edge), wd = defects.w[i];
				const q = defects.shift[i];
				const hx = axis === 'x' ? (x + half) % n : x, hy = axis === 'y' ? (y + half) % n : y;
				const qx = axis === 'x' ? (x + q) % n : x, qy = axis === 'y' ? (y + q) % n : y;
				const a = src[y * n + x] - mean, b = src[hy * n + hx] - mean, c = src[qy * n + qx] - mean;
				// Contrast-keeping blend: independent patterns mixed with weights w0, w1, w2 have their spread scaled by
				// sqrt(w0^2 + w1^2 + w2^2); divide it out.
				const w0 = (1 - we) * (1 - wd), w1 = we, w2 = wd * (1 - we);
				out[y * n + x] = mean + (a * w0 + b * w1 + c * w2) / Math.sqrt(w0 * w0 + w1 * w1 + w2 * w2);
			}
		}
		return out;
	});
}

/** Average difference across the tile's wrap (edge texel against the opposite edge texel), per channel unit. */
function seamScore(ch, n) {
	let s = 0, c = 0;
	for (const src of ch) {
		for (let k = 0; k < n; k++) {
			s += Math.abs(src[k * n] - src[k * n + n - 1]) + Math.abs(src[k] - src[(n - 1) * n + k]);
			c += 2;
		}
	}
	return s / c;
}

const o = args();
const img = decodePng(fs.readFileSync(o.src));
const n = img.width / o.grid;
if (n !== Math.floor(n) || img.width !== img.height) throw new Error('the atlas must be square and divide into the grid');
const report = [];
for (const [row, col] of o.list) {
	const x0 = col * n, y0 = row * n;
	// Channels as floats: normals as xy slopes in -1..1, colours as 0..255.
	const chans = Array.from({ length: o.normal ? 2 : 3 }, () => new Float32Array(n * n));
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const p = ((y0 + y) * img.width + x0 + x) * img.bpp;
		for (let c = 0; c < chans.length; c++) chans[c][y * n + x] = o.normal ? img.px[p + c] / 127.5 - 1 : img.px[p + c];
	}
	const before = seamScore(chans, n);
	const done = seamlessPass(seamlessPass(chans, n, 'x', o.edge), n, 'y', o.edge);
	const after = seamScore(done, n);
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const p = ((y0 + y) * img.width + x0 + x) * img.bpp;
		if (o.normal) {
			let nx = done[0][y * n + x], ny = done[1][y * n + x];
			const l = Math.hypot(nx, ny);
			if (l > 0.98) { nx *= 0.98 / l; ny *= 0.98 / l; }
			const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
			img.px[p] = Math.round((nx + 1) * 127.5);
			img.px[p + 1] = Math.round((ny + 1) * 127.5);
			img.px[p + 2] = Math.round((nz + 1) * 127.5);
		} else {
			for (let c = 0; c < 3; c++) img.px[p + c] = Math.max(0, Math.min(255, Math.round(done[c][y * n + x])));
		}
	}
	report.push(`tile row ${row} col ${col}: seam ${before.toFixed(3)} -> ${after.toFixed(3)}`);
}
fs.writeFileSync(o.out, encodePng(img));
console.log(report.join('\n'));
console.log(`wrote ${o.out}`);
