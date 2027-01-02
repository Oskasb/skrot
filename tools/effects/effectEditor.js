// Effect editor: the documents behind a particle effect, edited live and saved through the content write API.
//
//   effects:ParticleEffect    spawners: the spawner documents it runs
//   effects:ParticleSpawner   geometry + material (the particle pool it draws into), sample_gain (emission speed
//                             from the gain), gain_response (params that follow the gain), curves (colour / alpha rows of
//                             the curve texture) and params
//   effects:ParticleGeometry  max_instance_count (ceiling of the pool), Sprite or Quad, shared_uniforms.gravity
//
// sample_gain, gain_response, curves and params apply to the running particles at once: the client caches one config object per
// document, so editing it reaches the spawner, and refreshParticleEffectConfig re-applies it to the particle
// uniforms. A spawner's geometry or material, and the geometry documents, decide which particle pool is built, so
// they apply after saving and reloading.

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { jsonAsset } from '../../client/js/application/utils/AssetUtils.js';
import { refreshParticleEffectConfig } from '../../client/js/3d/three/fx/NodeParticles.js';
import { GAIN_PARAMS } from '../../client/js/3d/three/fx/ParticleNodes.js';
import { fetchDoc, filePath, listDocIds, writeContent } from '../shared/contentClient.js';
import { SpritePicker, showTile } from './spritePicker.js';

// What the particle shader (ParticleNodes.js) does with each value; `unused` marks components it never reads.
const PARAMS = [
	['pSprite', 'Sprite tile in the 8×8 atlas: column, row', [0, 0], 1],
	['pPosSpread', 'Spawn position spread, random between min and max (m)', [0, 0], 0.05],
	['pVelSpread', 'Random velocity spread, min / max factor', [0, 0], 0.05],
	['pVelInherit', 'x: share of the emitter velocity the particles take · y: drag over the lifetime', [0, 0], 0.05],
	['pVelVariance', 'Speed variance, min / max (fraction of the emitter velocity)', [0, 0], 0.05],
	['pLifeTime', 'Lifetime, random between min and max (s)', [0, 0], 0.01],
	['pSizeFrom', 'x: start size (y is not read by the shader)', [0, 1], 0.05],
	['pSizeTo', 'x: end size, as a factor of the grown size (y is not read by the shader)', [0, 1], 0.05],
	['pSizeMod', 'Size growth over the lifetime, random between min and max', [0, 0], 0.5],
	['pIntensity', 'x: colour intensity (y is not read by the shader)', [0, 1], 0.1],
	['pScaleExp', 'x: exponent of the size growth over the lifetime (y is not read by the shader)', [0, 1], 0.05],
];
// Optional params (ParticleNodes.js); a spawner without them behaves as before they existed. [key, tip, unused
// components, step, default].
const QUALITY_PARAMS = [
	['pEmitRate', 'Particles per second · max particles per frame at 60 fps. Without this and pSpacing: one particle per frame.', [0, 0], 1, [0, 32]],
	['pSpacing', 'Max gap along the emitter path (m) · max gap along the particle travel (m); 0 = off. Fills fast trails and flames with sub-frame particles.', [0, 0], 0.1, [0, 0]],
	['pBurst', 'Particles at once for a one-shot emitter (bursts): min / max', [0, 0], 1, [1, 1]],
	['pRotation', 'Start rotation, random between min and max (degrees)', [0, 0], 5, [0, 0]],
	['pSpin', 'Rotation speed, random between min and max (degrees per second)', [0, 0], 5, [0, 0]],
	['pBrightness', 'Brightness multiplier, random between min and max', [0, 0], 0.05, [1, 1]],
	['pSpriteVar', 'Atlas tiles to pick from at random: columns · rows, starting at Sprite', [0, 0], 1, [1, 1]],
	['pGravity', 'Acceleration (m/s², negative pulls down) · y unused', [0, 1], 0.5, [0, 0]],
	['pLight', 'Share lit by the sun and ambient light (0 glows by itself, 1 fully lit) · gain on that light. No effect in tools without an environment.', [0, 0], 0.05, [0, 0.5]],
];
const DEFAULTS = Object.fromEntries(QUALITY_PARAMS.map(([key, , , , def]) => [key, def]));

const CURVES = [
	['color', 'Colour over the lifetime (row of the curve texture)', false],
	['alpha', 'Opacity over the lifetime', false],
	['spread', 'Not read by the particle shader at the moment', true],
	['drag', 'Not read by the particle shader at the moment', true],
];
const CURVE_NAMES = Object.keys(ENUMS.ColorCurve).sort();
const fmt = (v) => (Math.round(v * 1e6) / 1e6).toString();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

// Curve strips. A curve is a row of the material's data texture (its alphaMap, a 128 x 128 image): the shader
// samples row ENUMS.ColorCurve[name] - 1 from the top (the texture is flipped on upload), lifetime left to right.
// Colour curves use the row's RGB, the alpha curve its red channel.
const curveImages = new Map(); // image path -> Promise<ImageData | null>

function loadCurveImage(path) {
	if (!curveImages.has(path)) {
		curveImages.set(path, new Promise((resolve) => {
			const img = new Image();
			img.onload = () => {
				const canvas = document.createElement('canvas');
				canvas.width = img.naturalWidth;
				canvas.height = img.naturalHeight;
				const ctx = canvas.getContext('2d', { willReadFrequently: true });
				ctx.drawImage(img, 0, 0);
				resolve(ctx.getImageData(0, 0, canvas.width, canvas.height));
			};
			img.onerror = () => resolve(null);
			img.src = '/' + path;
		}));
	}
	return curveImages.get(path);
}

/** Path of the image in a material's texture slot, or null. */
async function materialImagePath(materialId, slotName) {
	try {
		const material = await fetchDoc(materialId);
		const slot = (material.doc.data.textures || []).find((t) => t.slot === slotName);
		if (!slot) return null;
		const tx = await fetchDoc(slot.tx);
		return filePath(tx.doc.data.file);
	} catch (e) {
		return null;
	}
}

/** The data texture image a spawner's material samples its curves from. */
async function curveImageFor(materialId) {
	const path = await materialImagePath(materialId, 'alphaMap');
	return path ? { path, data: await loadCurveImage(path) } : null;
}

function drawCurveStrip(canvas, image, curveName, channel) {
	const ctx = canvas.getContext('2d');
	const row = ENUMS.ColorCurve[curveName];
	if (!image || !image.data || typeof row !== 'number') {
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		canvas.title = 'No curve data';
		return;
	}
	const { width, height, data } = image.data;
	const y = Math.min(height - 1, Math.max(0, row - 1));
	canvas.width = width;
	canvas.height = 1;
	const out = ctx.createImageData(width, 1);
	for (let x = 0; x < width; x++) {
		const i = (y * width + x) * 4;
		const r = data[i], g = data[i + 1], b = data[i + 2];
		const o = x * 4;
		if (channel === 'alpha') {
			out.data[o] = out.data[o + 1] = out.data[o + 2] = r;
		} else {
			out.data[o] = r;
			out.data[o + 1] = g;
			out.data[o + 2] = b;
		}
		out.data[o + 3] = 255;
	}
	ctx.putImageData(out, 0, 0);
	canvas.title = `${curveName}: row ${y} of ${image.path.split('/').pop()}${channel === 'alpha' ? ' (red channel = opacity)' : ''}; birth at the left, end of life at the right`;
}

function runtimeConfig(id) {
	return new Promise((resolve) => jsonAsset(id, resolve));
}

class EffectEditor {
	constructor(root, effectId, onInfo) {
		this.root = root;
		this.effectId = effectId;
		this.onInfo = onInfo;
		this.dirty = new Map(); // path -> doc
		this.needsReload = false;
	}

	async load() {
		this.effect = await fetchDoc(this.effectId);
		const spawnerIds = this.effect.doc.data.spawners || [];
		this.spawners = [];
		for (const id of spawnerIds) {
			const rec = await fetchDoc(id);
			const geometry = await fetchDoc(rec.doc.data.geometry).catch(() => null);
			this.spawners.push({ rec, geometry, runtime: await runtimeConfig(id), curveImage: await curveImageFor(rec.doc.data.material), atlas: await materialImagePath(rec.doc.data.material, 'map') });
		}
		this.geometryIds = await listDocIds((id) => id.startsWith('geometry_particles_'));
		this.materialIds = await listDocIds((id) => id.startsWith('material_particles_'));

		// Where each spawner document is used, beyond this effect.
		const effects = await Promise.all((await listDocIds((id) => id.startsWith('particles_'))).map((id) => fetchDoc(id).catch(() => null)));
		this.usage = new Map();
		for (const e of effects.filter(Boolean)) {
			for (const s of e.doc.data.spawners || []) {
				if (!this.usage.has(s)) this.usage.set(s, []);
				this.usage.get(s).push(e.id);
			}
		}
		this.dirty.clear();
		this.needsReload = false;
		this.render();
		if (this.onInfo) this.onInfo(`${spawnerIds.length} spawner${spawnerIds.length === 1 ? '' : 's'}: ${spawnerIds.map((s) => s.replace('spawner_', '')).join(', ')}`);
	}

	/** The documents edited here. */
	docIds() {
		return [this.effectId, ...(this.spawners || []).flatMap((s) => [s.rec.id, s.geometry && s.geometry.id])].filter(Boolean);
	}

	hasUnsavedChanges() {
		return this.dirty.size > 0;
	}

	markDirty(rec, needsReload) {
		this.dirty.set(rec.path, rec.doc);
		if (needsReload) this.needsReload = true;
		this.updateSaveState();
	}

	updateSaveState() {
		const save = this.root.querySelector('.se-save');
		const revert = this.root.querySelector('.se-revert');
		save.disabled = revert.disabled = this.dirty.size === 0;
		save.textContent = this.dirty.size ? `Save (${this.dirty.size} file${this.dirty.size > 1 ? 's' : ''})` : 'Save';
		this.root.querySelector('.fx-reload').hidden = !this.needsReload;
	}

	setStatus(text, kind) {
		const el = this.root.querySelector('.se-status');
		el.textContent = text;
		el.dataset.kind = kind || '';
	}

	async save() {
		const writes = [...this.dirty].map(([path, doc]) => ({ path, doc }));
		try {
			this.setStatus(`Saving ${writes.length} file(s)…`);
			const result = await writeContent({ writes });
			this.dirty.clear();
			this.updateSaveState();
			this.setStatus(`Saved ${result.written.length} file(s).`, 'ok');
			if (this.needsReload && confirm('Geometry or material changes apply after a reload. Reload now?')) location.reload();
		} catch (e) {
			this.setStatus(`Save failed:\n${e.message}`, 'error');
		}
	}

	// ------------------------------------------------------------------------------------------ UI

	render() {
		const panels = this.spawners.map((s, i) => this.spawnerPanel(s, i)).join('');
		this.root.innerHTML = `${panels || '<div class="muted small">This effect has no spawners.</div>'}
			<div class="fx-reload" hidden>Geometry / material changes apply after saving and reloading.</div>
			<div class="se-actions">
				<button class="se-save" disabled>Save</button>
				<button class="se-revert" disabled title="Reload the documents from disk">Revert</button>
			</div>
			<div class="se-status muted small"></div>`;
		this.root.querySelector('.se-save').addEventListener('click', () => this.save());
		this.root.querySelector('.se-revert').addEventListener('click', () => {
			if (confirm('Discard the unsaved effect changes and reload?')) {
				this.dirty.clear();
				location.reload();
			}
		});
		this.root.querySelectorAll('[data-edit]').forEach((input) => input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', () => this.onEdit(input)));
		this.root.querySelectorAll('canvas.fx-curve-strip').forEach((canvas) => this.drawStrip(canvas));
		this.picker = new SpritePicker(this.root);
		this.root.querySelectorAll('.fx-sprite').forEach((button) => {
			button.addEventListener('click', () => this.openPicker(+button.dataset.s));
			this.showSprite(+button.dataset.s);
		});
		this.updateSaveState();
	}

	// ------------------------------------------------------------------------------------------ sprite tile

	/** The atlas tiles a spawner's particles take: { x, y, columns, rows }. */
	spriteOf(i) {
		const params = this.spawners[i].rec.doc.data.params || {};
		const [x, y] = params.pSprite || [0, 0];
		const [columns, rows] = (params.pSpriteVar || DEFAULTS.pSpriteVar).map((v) => Math.max(1, Math.floor(v)));
		return { x, y, columns, rows };
	}

	/** The button under Sprite, and the picker when it is open, show the current tile. */
	showSprite(i) {
		const { atlas } = this.spawners[i];
		const { x, y, columns, rows } = this.spriteOf(i);
		const button = this.root.querySelector(`.fx-sprite[data-s="${i}"]`);
		showTile(button.querySelector('.fx-tile'), atlas && `/${atlas}`, x, y);
		button.querySelector('.fx-tile-label').textContent = columns * rows > 1 ? `${columns} × ${rows} tiles at random…` : 'Choose tile…';
		button.disabled = !atlas;
		if (this.picker.isOpen) this.picker.show();
	}

	openPicker(i) {
		const s = this.spawners[i];
		this.picker.open({
			title: s.rec.id.replace('spawner_', ''),
			url: `/${s.atlas}`,
			value: () => this.spriteOf(i),
			onPick: ({ x, y, columns, rows }) => {
				const now = this.spriteOf(i);
				this.enter(i, 'pSprite', [x, y]);
				// A single tile leaves a document without pSpriteVar as it is.
				if (columns !== now.columns || rows !== now.rows) this.enter(i, 'pSpriteVar', [columns, rows]);
			},
		});
	}

	/** Puts a pair into its number fields, as if typed. */
	enter(i, key, pair) {
		pair.forEach((v, k) => {
			const input = this.root.querySelector(`[data-edit="params.${key}.${k}"][data-s="${i}"]`);
			input.value = v;
			this.onEdit(input);
		});
	}

	spawnerPanel(s, i) {
		const d = s.rec.doc.data;
		const g = s.geometry?.doc.data;
		const others = (this.usage.get(d.id) || []).filter((e) => e !== this.effectId);
		const num = (path, value, step, extra = '') => `<input type="number" step="${step}" value="${fmt(value)}" data-edit="${path}" data-s="${i}" ${extra}>`;
		const select = (path, value, options) => `<select data-edit="${path}" data-s="${i}">${options.map((o) => `<option ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;

		const params = PARAMS.map(([key, tip, unusedY, step]) => {
			const v = d.params?.[key] || [0, 0];
			return `<div class="fx-pair"><span title="${esc(tip)}">${key.slice(1)}</span>${num(`params.${key}.0`, v[0], step)}${num(`params.${key}.1`, v[1], step, unusedY[1] ? 'class="unused" title="Not read by the particle shader"' : '')}</div>${key === 'pSprite' ? `
				<div class="fx-pair"><span></span><button class="fx-sprite" data-s="${i}" title="Pick from the atlas"><span class="fx-tile"></span><span class="fx-tile-label"></span></button></div>` : ''}`;
		}).join('');
		const quality = QUALITY_PARAMS.map(([key, tip, unused, step, def]) => {
			const set = Array.isArray(d.params?.[key]);
			const v = set ? d.params[key] : def;
			const dim = (k) => (unused[k] ? 'class="unused" title="Not read by the particle shader"' : set ? '' : 'class="default" title="Default (not in the document yet)"');
			return `<div class="fx-pair"><span title="${esc(tip)}">${key.slice(1)}</span>${num(`params.${key}.0`, v[0], step, dim(0))}${num(`params.${key}.1`, v[1], step, dim(1))}</div>`;
		}).join('');
		const response = GAIN_PARAMS.map((key) => {
			const set = Array.isArray(d.gain_response?.[key]);
			const v = set ? d.gain_response[key] : [1, 1];
			const dim = set ? 'min="0"' : 'min="0" class="default" title="Does not follow the gain"';
			return `<div class="fx-pair"><span title="Factor on ${key.slice(1)} at gain 0 · at gain 1, in a straight line; above gain 1 (afterburner) it carries on">${key.slice(1)}</span>${num(`gain_response.${key}.0`, v[0], 0.05, dim)}${num(`gain_response.${key}.1`, v[1], 0.05, dim)}</div>`;
		}).join('');
		const curves = CURVES.map(([key, tip, unused]) => {
			const value = d.curves?.[key];
			const options = value && !CURVE_NAMES.includes(value) ? [value, ...CURVE_NAMES] : CURVE_NAMES;
			return `<div class="fx-pair"><span title="${esc(tip)}"${unused ? ' style="opacity:.55"' : ''}>${key}</span><div class="fx-curve" style="grid-column: 2 / 4">${select(`curves.${key}`, value, options)}<canvas class="fx-curve-strip${unused ? ' unused' : ''}" data-curve="${key}" data-s="${i}"></canvas></div></div>`;
		}).join('');

		return `<details class="fx-spawner" open>
			<summary>${esc(d.id.replace('spawner_', ''))} <span class="muted">${esc(s.rec.path.split('/').pop())}</span></summary>
			<div class="fx-body">
				${others.length ? `<div class="se-warn small">Shared: also used by ${others.map(esc).join(', ')}.</div>` : ''}
				<div class="fx-subhead">Emission</div>
				<div class="fx-pair"><span title="Emission speed along the emitter's +Z: base + factor × gain (m/s)">speed</span>${num('sample_gain.velocity_base', d.sample_gain?.velocity_base ?? 0, 1)}${num('sample_gain.velocity_gain_factor', d.sample_gain?.velocity_gain_factor ?? 0, 1)}</div>
				<div class="fx-subhead">Curves</div>
				${curves}
				<div class="fx-subhead">Particles <span class="muted" style="text-transform:none;letter-spacing:0">min / max or x / y, hover for details</span></div>
				${params}
				<div class="fx-subhead">Emission and variation <span class="muted" style="text-transform:none;letter-spacing:0">optional, dimmed = default</span></div>
				${quality}
				<div class="fx-subhead">Follows the gain <span class="muted" style="text-transform:none;letter-spacing:0">factor at gain 0 / at gain 1, dimmed = does not follow</span></div>
				${response}
				<div class="fx-subhead">Pool (after reload)</div>
				<div class="fx-pair"><span title="Particle pool (effects:ParticleGeometry)">geometry</span><div style="grid-column: 2 / 4">${select('geometry', d.geometry, this.geometryIds.includes(d.geometry) ? this.geometryIds : [d.geometry, ...this.geometryIds])}</div></div>
				<div class="fx-pair"><span title="Material (blending, atlas)">material</span><div style="grid-column: 2 / 4">${select('material', d.material, this.materialIds.includes(d.material) ? this.materialIds : [d.material, ...this.materialIds])}</div></div>
				${g ? `
				<div class="fx-pair"><span title="Sprite: camera-facing; Quad: flat instanced quads">${esc(s.geometry.id.replace('geometry_particles_', ''))}</span>${select('geo.geometry', g.geometry, ['Sprite', 'Quad'])}${num('geo.max_instance_count', g.max_instance_count ?? 0, 100, 'title="max_instance_count: most particles the pool may hold; 0 = the default (16384). It is only as large as its live particles need"')}</div>
				<div class="fx-pair"><span title="shared_uniforms.gravity: vertical velocity added to every particle in this pool (m/s)">gravity</span>${num('geo.shared_uniforms.gravity', g.shared_uniforms?.gravity ?? 0, 0.1)}<span></span></div>` : ''}
			</div>
		</details>`;
	}

	drawStrip(canvas) {
		const s = this.spawners[+canvas.dataset.s];
		const key = canvas.dataset.curve;
		drawCurveStrip(canvas, s.curveImage, s.rec.doc.data.curves?.[key], key === 'alpha' ? 'alpha' : 'color');
	}

	onEdit(input) {
		const s = this.spawners[+input.dataset.s];
		let path = input.dataset.edit.split('.');
		const isGeometry = path[0] === 'geo';
		if (isGeometry) path = path.slice(1);
		const value = input.tagName === 'SELECT' ? input.value : parseFloat(input.value);
		if (input.tagName !== 'SELECT' && !isFinite(value)) return;

		const set = (target) => {
			let o = target;
			for (let k = 0; k < path.length - 1; k++) {
				const key = path[k];
				if (o[key] === undefined) o[key] = /^\d+$/.test(path[k + 1]) ? [] : {};
				o = o[key];
			}
			o[path[path.length - 1]] = value;
		};

		if (isGeometry) {
			set(s.geometry.doc.data);
			this.markDirty(s.geometry, true);
			return;
		}
		// An optional param the document does not have yet starts from its default pair, so it stays a full pair.
		if (path[0] === 'params' && DEFAULTS[path[1]]) {
			for (const target of [s.rec.doc.data, s.runtime]) {
				target.params = target.params || {};
				if (!Array.isArray(target.params[path[1]])) target.params[path[1]] = DEFAULTS[path[1]].slice();
			}
			input.classList.remove('default');
			input.removeAttribute('title');
		}
		if (path[0] === 'gain_response') {
			for (const target of [s.rec.doc.data, s.runtime]) {
				target.gain_response = target.gain_response || {};
				if (!Array.isArray(target.gain_response[path[1]])) target.gain_response[path[1]] = [1, 1];
			}
			input.parentElement.querySelectorAll('input').forEach((el) => { el.classList.remove('default'); el.removeAttribute('title'); });
		}
		set(s.rec.doc.data);
		if (path[0] === 'curves') {
			const strip = input.parentElement.querySelector('canvas.fx-curve-strip');
			if (strip) this.drawStrip(strip);
		}
		if (path[1] === 'pSprite' || path[1] === 'pSpriteVar') this.showSprite(+input.dataset.s);
		const structural = path[0] === 'geometry' || path[0] === 'material';
		if (!structural) {
			set(s.runtime);
			refreshParticleEffectConfig(s.runtime);
		}
		this.markDirty(s.rec, structural);
	}
}

export { EffectEditor };
