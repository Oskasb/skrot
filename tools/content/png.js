// Minimal PNG codec for the content tools (node zlib only): 8-bit RGBA or RGB, non-interlaced. Decodes to RGBA bytes;
// encodes RGBA bytes with a per-row filter choice.

import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a, b, c) {
	const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** { width, height, rgba: Uint8Array } of PNG bytes. Throws on a format it does not read. */
export function decodePng(buf) {
	if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
	let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
	const idat = [];
	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos), name = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
		if (name === 'IHDR') {
			width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12];
		} else if (name === 'IDAT') idat.push(data);
		else if (name === 'IEND') break;
		pos += 12 + len;
	}
	if (depth !== 8 || (type !== 6 && type !== 2) || interlace !== 0) throw new Error(`PNG format not read: depth ${depth}, colour type ${type}, interlace ${interlace}`);
	const bpp = type === 6 ? 4 : 3, stride = width * bpp;
	const raw = zlib.inflateSync(Buffer.concat(idat));
	const rows = new Uint8Array(height * stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
		for (let i = 0; i < stride; i++) {
			const x = raw[src + i];
			const a = i >= bpp ? rows[dst + i - bpp] : 0, b = y > 0 ? rows[dst - stride + i] : 0, c = y > 0 && i >= bpp ? rows[dst - stride + i - bpp] : 0;
			rows[dst + i] = (filter === 0 ? x : filter === 1 ? x + a : filter === 2 ? x + b : filter === 3 ? x + ((a + b) >> 1) : x + paeth(a, b, c)) & 255;
		}
	}
	if (bpp === 4) return { width, height, rgba: rows };
	const rgba = new Uint8Array(width * height * 4);
	for (let p = 0; p < width * height; p++) {
		rgba[p * 4] = rows[p * 3]; rgba[p * 4 + 1] = rows[p * 3 + 1]; rgba[p * 4 + 2] = rows[p * 3 + 2]; rgba[p * 4 + 3] = 255;
	}
	return { width, height, rgba };
}

function chunk(name, data) {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(data.length, 0);
	head.write(name, 4, 'latin1');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
	return Buffer.concat([head, data, crc]);
}

/** PNG bytes of width x height RGBA bytes. */
export function encodePng(width, height, rgba) {
	const stride = width * 4;
	const out = Buffer.alloc(height * (stride + 1));
	const trial = Buffer.alloc(stride);
	for (let y = 0; y < height; y++) {
		const row = y * stride;
		let bestFilter = 0, bestSum = Infinity, best = null;
		for (const filter of [0, 1, 2, 4]) {
			let sum = 0;
			for (let i = 0; i < stride; i++) {
				const x = rgba[row + i];
				const a = i >= 4 ? rgba[row + i - 4] : 0, b = y > 0 ? rgba[row - stride + i] : 0, c = y > 0 && i >= 4 ? rgba[row - stride + i - 4] : 0;
				const v = (filter === 0 ? x : filter === 1 ? x - a : filter === 2 ? x - b : x - paeth(a, b, c)) & 255;
				trial[i] = v;
				sum += v < 128 ? v : 256 - v;
			}
			if (sum < bestSum) { bestSum = sum; bestFilter = filter; best = Buffer.from(trial); }
		}
		out[y * (stride + 1)] = bestFilter;
		best.copy(out, y * (stride + 1) + 1);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
	return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
