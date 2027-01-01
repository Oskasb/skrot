// Ocean editing in the terrain tool: the world:Ocean document's parameters as live controls.
//
// Every change goes to the ocean shader at once (Ocean.call.applyParams); a slider drag or colour pick is one undo
// entry (swap()). The terrain tool saves the document with its other files when it differs from disk.

import { fetchDoc } from '../shared/contentClient.js';
import { worldSystems } from '../../client/js/3d/three/ThreeContext.js';

// The controls, in the document's groups (data/schemas/world/Ocean.schema.json).
const FIELDS = [
	{ group: 'colors', title: 'Colours', items: [
		{ key: 'deep', label: 'Deep water', type: 'color' },
		{ key: 'shallow', label: 'Shallow water', type: 'color' },
		{ key: 'foam', label: 'Foam', type: 'color' },
	] },
	{ group: 'depth', title: 'Depth', items: [
		{ key: 'shallow', label: 'Shallow colour to', min: 0, max: 30, step: 0.5, unit: 'm' },
		{ key: 'deep', label: 'Deep colour from', min: 1, max: 300, step: 1, unit: 'm' },
	] },
	{ group: 'surface', title: 'Surface', items: [
		{ key: 'roughness', label: 'Roughness', min: 0, max: 1, step: 0.01 },
		{ key: 'metalness', label: 'Metalness', min: 0, max: 1, step: 0.01 },
	] },
	{ group: 'waves', title: 'Waves', items: [
		{ key: 'count', label: 'Waves', min: 1, max: 8, step: 1 },
		{ key: 'amplitude', label: 'Amplitude', min: 0, max: 10, step: 0.05, unit: 'm' },
		{ key: 'wavelength', label: 'Wavelength', min: 10, max: 800, step: 5, unit: 'm' },
		{ key: 'lengthFalloff', label: 'Length falloff', min: 0.4, max: 0.95, step: 0.01 },
		{ key: 'amplitudeFalloff', label: 'Amplitude falloff', min: 0.3, max: 1, step: 0.01 },
		{ key: 'direction', label: 'Direction', min: 0, max: 360, step: 1, unit: '°' },
		{ key: 'spread', label: 'Spread', min: 0, max: 180, step: 1, unit: '°' },
		{ key: 'speed', label: 'Speed', min: 0, max: 3, step: 0.05, unit: '×' },
		{ key: 'steepness', label: 'Steepness', min: 0, max: 1, step: 0.01 },
		{ key: 'groupSize', label: 'Wave group size', min: 50, max: 4000, step: 10, unit: 'm' },
		{ key: 'groupStrength', label: 'Wave group strength', min: 0, max: 1, step: 0.01 },
		{ key: 'irregularity', label: 'Irregularity', min: 0, max: 1, step: 0.01 },
		{ key: 'irregularitySize', label: 'Irregularity size', min: 20, max: 3000, step: 10, unit: 'm' },
	] },
	{ group: 'detail', title: 'Detail', items: [
		{ key: 'count', label: 'Detail waves', min: 1, max: 8, step: 1 },
		{ key: 'wavelength', label: 'Wavelength', min: 1, max: 100, step: 0.5, unit: 'm' },
		{ key: 'strength', label: 'Strength', min: 0, max: 3, step: 0.05 },
		{ key: 'speed', label: 'Speed', min: 0, max: 3, step: 0.05, unit: '×' },
		{ key: 'fadeDistance', label: 'Fade distance', min: 50, max: 5000, step: 10, unit: 'm' },
	] },
	{ group: 'textures', title: 'Textures', items: [
		{ key: 'colorTile', label: 'Colour texture tile', type: 'tile', atlas: '/data/assets/images/textures/tiles/ground8x8.png' },
		{ key: 'colorStrength', label: 'Colour strength', min: 0, max: 1, step: 0.01 },
		{ key: 'colorScale', label: 'Colour repeat size', min: 2, max: 400, step: 1, unit: 'm' },
		{ key: 'colorScrollSpeed', label: 'Colour scroll speed', min: 0, max: 5, step: 0.05, unit: 'm/s' },
		{ key: 'colorScrollDirection', label: 'Colour scroll direction', min: 0, max: 360, step: 1, unit: '°' },
		{ key: 'normalTile', label: 'Normal map tile', type: 'tile', atlas: '/data/assets/images/textures/tiles/ground8x8nm.png' },
		{ key: 'normalStrength', label: 'Normal strength', min: 0, max: 3, step: 0.05 },
		{ key: 'normalScale', label: 'Normal repeat size', min: 2, max: 400, step: 1, unit: 'm' },
		{ key: 'normalScrollSpeed', label: 'Normal scroll speed', min: 0, max: 5, step: 0.05, unit: 'm/s' },
		{ key: 'normalScrollDirection', label: 'Normal scroll direction', min: 0, max: 360, step: 1, unit: '°' },
		{ key: 'fadeDistance', label: 'Texture fade distance', min: 100, max: 6000, step: 10, unit: 'm' },
		{ key: 'normalMacroStrength', label: 'Macro normal strength', min: 0, max: 3, step: 0.05 },
		{ key: 'normalMacroScale', label: 'Macro normal repeat size', min: 50, max: 5000, step: 10, unit: 'm' },
		{ key: 'normalMacroFadeIn', label: 'Macro normal full from', min: 0, max: 6000, step: 10, unit: 'm' },
	] },
	{ group: 'foam', title: 'Foam', items: [
		{ key: 'shoreDepth', label: 'Shore foam to', min: 0, max: 10, step: 0.1, unit: 'm' },
		{ key: 'shore', label: 'Shore foam', min: 0, max: 1, step: 0.01 },
		{ key: 'crest', label: 'Crest foam', min: 0, max: 1, step: 0.01 },
		{ key: 'crestHeight', label: 'Crests from', min: 0, max: 1, step: 0.01 },
		{ key: 'scale', label: 'Foam patch size', min: 1, max: 100, step: 0.5, unit: 'm' },
		{ key: 'shoreSurge', label: 'Shore surge', min: 0, max: 1, step: 0.01 },
		{ key: 'motion', label: 'Foam motion', min: 0, max: 3, step: 0.05 },
	] },
];

const clone = (v) => JSON.parse(JSON.stringify(v));

class OceanEditor {
	constructor({ onEdit, onChange }) {
		this.onEdit = onEdit || (() => {}); // (before snapshot) after a finished edit, for the undo history
		this.onChange = onChange || (() => {});
		this.docId = null;
		this.path = null;
		this.doc = null; // the envelope; data is what the controls edit
		this.onDisk = null; // JSON of data as loaded / saved
		this.controls = []; // [{group, key, input, value}]
		this.before = null;
	}

	get ocean() {
		return worldSystems.ocean;
	}

	get dirty() {
		return !!this.doc && JSON.stringify(this.doc.data) !== this.onDisk;
	}

	async load() {
		const ocean = this.ocean;
		this.docId = (ocean && ocean.call.docId) || 'ocean_default';
		const { path, doc } = await fetchDoc(this.docId);
		this.path = path;
		this.doc = clone(doc);
		this.onDisk = JSON.stringify(this.doc.data);
		this.apply();
		this.refresh();
	}

	/** The ocean shader follows the data. */
	apply() {
		const ocean = this.ocean;
		if (ocean && ocean.call.applyParams) ocean.call.applyParams(this.doc.data);
	}

	snapshot() {
		return { data: clone(this.doc.data) };
	}

	swap(s) {
		const current = this.snapshot();
		this.doc.data = s.data;
		s.data = current.data;
		this.apply();
		this.refresh();
		this.onChange();
	}

	markSaved() {
		this.onDisk = JSON.stringify(this.doc.data);
	}

	/**
	 * Refuse to save over an ocean document that changed on disk since this tab loaded or saved it (another tab or
	 * tool): saving would drop those changes, including groups this tab does not know about.
	 */
	async checkOnDisk() {
		let data = null;
		try { data = (await fetchDoc(this.docId)).doc.data; } catch (e) { return; }
		if (JSON.stringify(data) !== this.onDisk) {
			throw new Error('The ocean document changed on disk since this tab loaded it (another tab or tool saved it). Nothing was saved: saving now would overwrite those changes. Reload the tool to pick them up.');
		}
	}

	/** Build the controls into a container. */
	build(container) {
		container.innerHTML = '';
		for (const section of FIELDS) {
			const s = document.createElement('section');
			s.innerHTML = `<h2>${section.title}</h2>`;
			for (const f of section.items) {
				const row = document.createElement('div');
				if (f.type === 'tile') {
					row.className = 'ocean-tile';
					row.innerHTML = `<div class="head"><span>${f.label}</span><span class="value muted"></span></div><canvas width="256" height="256" title="Click a tile of the atlas"></canvas>`;
					const canvas = row.querySelector('canvas');
					const ctl = { group: section.group, key: f.key, input: canvas, value: row.querySelector('.value'), field: f, image: new Image() };
					ctl.image.onload = () => this.drawTile(ctl);
					ctl.image.src = f.atlas;
					canvas.addEventListener('click', (e) => {
						const r = canvas.getBoundingClientRect();
						const col = Math.min(7, Math.floor(((e.clientX - r.left) / r.width) * 8));
						const rowIndex = Math.min(7, Math.floor(((e.clientY - r.top) / r.height) * 8));
						this.before = this.snapshot();
						this.doc.data[ctl.group][ctl.key] = [col, rowIndex];
						this.show(ctl);
						this.apply();
						this.onChange();
						this.commit();
					});
					this.controls.push(ctl);
					s.appendChild(row);
					continue;
				}
				if (f.type === 'color') {
					row.className = 'row ocean-color';
					row.innerHTML = `<span>${f.label}</span><input type="color"><span class="muted hex"></span>`;
				} else {
					row.className = 'slider';
					row.innerHTML = `<div class="head"><span>${f.label}</span><span class="value muted"></span></div>` +
						`<input type="range" min="${f.min}" max="${f.max}" step="${f.step}" aria-label="${f.label}">`;
				}
				const input = row.querySelector('input');
				const value = row.querySelector('.value, .hex');
				const ctl = { group: section.group, key: f.key, input, value, field: f };
				this.controls.push(ctl);
				input.addEventListener('input', () => this.input(ctl));
				input.addEventListener('change', () => this.commit());
				s.appendChild(row);
			}
			container.appendChild(s);
		}
		this.refresh();
	}

	input(ctl) {
		if (!this.doc) return;
		if (!this.before) this.before = this.snapshot();
		const f = ctl.field;
		const v = f.type === 'color' ? ctl.input.value : f.step >= 1 ? Math.round(+ctl.input.value) : +ctl.input.value;
		this.doc.data[ctl.group][ctl.key] = v;
		this.show(ctl);
		this.apply();
		this.onChange();
	}

	commit() {
		const before = this.before;
		this.before = null;
		if (before && JSON.stringify(before.data) !== JSON.stringify(this.doc.data)) this.onEdit(before);
	}

	/** Atlas picker: the atlas with an 8 x 8 grid and the chosen tile outlined. */
	drawTile(ctl) {
		const canvas = ctl.input;
		const ctx = canvas.getContext('2d');
		const n = canvas.width;
		ctx.clearRect(0, 0, n, n);
		if (ctl.image.complete && ctl.image.naturalWidth) ctx.drawImage(ctl.image, 0, 0, n, n);
		ctx.strokeStyle = 'rgba(255,255,255,0.25)';
		ctx.lineWidth = 1;
		for (let i = 1; i < 8; i++) {
			ctx.beginPath(); ctx.moveTo((i * n) / 8 + 0.5, 0); ctx.lineTo((i * n) / 8 + 0.5, n); ctx.stroke();
			ctx.beginPath(); ctx.moveTo(0, (i * n) / 8 + 0.5); ctx.lineTo(n, (i * n) / 8 + 0.5); ctx.stroke();
		}
		const v = this.doc && this.doc.data[ctl.group] && this.doc.data[ctl.group][ctl.key];
		if (v) {
			ctx.strokeStyle = '#ffd54a';
			ctx.lineWidth = 3;
			ctx.strokeRect((v[0] * n) / 8 + 1.5, (v[1] * n) / 8 + 1.5, n / 8 - 3, n / 8 - 3);
		}
	}

	show(ctl) {
		const v = this.doc.data[ctl.group][ctl.key];
		const f = ctl.field;
		if (f.type === 'tile') {
			ctl.value.textContent = v ? `column ${v[0]}, row ${v[1]}` : '';
			this.drawTile(ctl);
			return;
		}
		ctl.value.textContent = f.type === 'color' ? v : `${(+v).toFixed(f.step < 0.1 ? 2 : f.step < 1 ? 1 : 0)}${f.unit ? ' ' + f.unit : ''}`;
	}

	refresh() {
		if (!this.doc) return;
		for (const ctl of this.controls) {
			const v = this.doc.data[ctl.group] && this.doc.data[ctl.group][ctl.key];
			if (v === undefined) continue;
			if (ctl.field.type !== 'tile' && document.activeElement !== ctl.input) ctl.input.value = v;
			this.show(ctl);
		}
	}
}

export { OceanEditor };
