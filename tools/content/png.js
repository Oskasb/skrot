// Minimal PNG reader and writer for the content tools (node zlib only). Reads 8-bit RGBA or RGB, non-interlaced, to RGBA bytes.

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

const crcTable = Array.from({ length: 256 }, (_, n) => {
	for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
	return n >>> 0;
});

function chunk(type, data) {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	let crc = 0xffffffff;
	for (const byte of body) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
	return out;
}

/** PNG bytes of an RGBA image. */
export function encodePng(width, height, rgba) {
	const stride = width * 4;
	const raw = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y++) {
		const at = y * (stride + 1);
		raw[at] = 2; // each byte less the one above it
		for (let i = 0; i < stride; i++) raw[at + 1 + i] = rgba[y * stride + i] - (y ? rgba[(y - 1) * stride + i] : 0);
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 6, 0, 0, 0], 8);
	return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
