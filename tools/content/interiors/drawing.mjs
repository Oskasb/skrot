// A drawing in metres on a PNG: lines, filled triangles and a labelled grid. For survey.mjs and interiorCheck.mjs.

import fs from 'node:fs';
import { encodePng } from '../png.js';

const GLYPHS = { // 3 x 5, a row per digit
	0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
	5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 1, 1, 1], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7], '-': [0, 0, 7, 0, 0], '.': [0, 0, 0, 0, 2],
};

export class Drawing {
	/** Shows u0..u1 (left to right) and v0..v1 (bottom to top). */
	constructor([u0, u1], [v0, v1], scale = 40) {
		Object.assign(this, { u0, u1, v0, v1, scale });
		this.width = Math.round(Math.abs(u1 - u0) * scale);
		this.height = Math.round(Math.abs(v1 - v0) * scale);
		this.rgba = new Uint8Array(this.width * this.height * 4).fill(255);
	}

	px(u, v) { return [(u - this.u0) / (this.u1 - this.u0) * this.width, (this.v1 - v) / (this.v1 - this.v0) * this.height]; }

	dot(x, y, [r, g, b], alpha = 1) {
		x = Math.floor(x); y = Math.floor(y);
		if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
		const i = (y * this.width + x) * 4;
		[r, g, b].forEach((c, k) => { this.rgba[i + k] = this.rgba[i + k] * (1 - alpha) + c * alpha; });
	}

	line(a, b, color, thick = 1) {
		const [x0, y0] = this.px(...a), [x1, y1] = this.px(...b);
		const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1));
		for (let i = 0; i <= steps; i++) for (let k = 0; k < thick * thick; k++) this.dot(x0 + (x1 - x0) * i / steps + k % thick, y0 + (y1 - y0) * i / steps + Math.floor(k / thick), color);
	}

	/** A convex polygon. */
	fill(points, color, alpha = 1) {
		const p = points.map((q) => this.px(...q));
		const ys = p.map((q) => q[1]);
		for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(this.height - 1, Math.max(...ys)); y++) {
			const xs = [];
			p.forEach(([x0, y0], i) => {
				const [x1, y1] = p[(i + 1) % p.length];
				if ((y0 <= y + 0.5) !== (y1 <= y + 0.5)) xs.push(x0 + (y + 0.5 - y0) / (y1 - y0) * (x1 - x0));
			});
			if (xs.length < 2) continue;
			for (let x = Math.max(0, Math.ceil(Math.min(...xs) - 0.5)); x < Math.min(this.width, Math.max(...xs) + 0.5); x++) this.dot(x, y, color, alpha);
		}
	}

	text(string, x, y, color, size = 2) {
		for (const char of String(string)) {
			(GLYPHS[char] || []).forEach((row, j) => {
				for (let i = 0; i < 3; i++) if (row & (4 >> i)) for (let k = 0; k < size * size; k++) this.dot(x + i * size + k % size, y + j * size + Math.floor(k / size), color);
			});
			x += 4 * size;
		}
	}

	grid() {
		const range = (a, b) => { const out = []; for (let i = Math.ceil(Math.min(a, b)); i <= Math.max(a, b); i++) out.push(i); return out; };
		const shade = (i) => i % 5 === 0 ? [170, 170, 190] : [228, 228, 236];
		for (const u of range(this.u0, this.u1)) this.line([u, this.v0], [u, this.v1], shade(u));
		for (const v of range(this.v0, this.v1)) this.line([this.u0, v], [this.u1, v], shade(v));
	}

	labels() {
		for (let u = Math.ceil(Math.min(this.u0, this.u1)); u <= Math.max(this.u0, this.u1); u++) if (u % 5 === 0) this.text(u, this.px(u, 0)[0] + 3, 3, [120, 0, 120]);
		for (let v = Math.ceil(Math.min(this.v0, this.v1)); v <= Math.max(this.v0, this.v1); v++) if (v % 5 === 0) this.text(v, 3, this.px(0, v)[1] + 3, [120, 0, 120]);
	}

	save(file) { fs.writeFileSync(file, encodePng(this.width, this.height, this.rgba)); }
}
