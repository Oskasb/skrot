// Lights of a vehicle: test the light systems, lamps and cockpit screens, and edit their documents.
//
//   light system module   target.curve, target.cycle_time      (config:modules:CockpitF14)
//   lamp entry            gain, offset                          (config:modules:CockpitF14Light)
//   light texture         displays[].intensity                  (visuals:LightTexture)
//
// Master levels and the Auto / On / Off lamp switches are for testing only and are never saved.

import { MATH } from '../../client/js/application/MATH.js';
import { fetchDoc } from '../shared/contentClient.js';
import { SaveBar } from './saveBar.js';

// Curves that make sense over one 0..1 cycle.
const CURVES = ['constantOne', 'nearOne', 'centerBlipp', 'doubleBlipp', 'centerPeak', 'centerHump', 'zeroOneZero', 'oneZeroOne',
	'centerStep', 'quickInOut', 'zeroToOne', 'oneToZero', 'quickFadeIn', 'quickFadeOut', 'lateFadeIn'].filter((c) => MATH.curves[c]);
const nice = (id) => id.replace(/_/g, ' ');

class LightEditor {
	constructor(root, lights) {
		this.root = root;
		this.lights = lights;
		this.masters = lights.systems.map(() => 1);
		this.modes = new Map(); // lamp id -> 'on' | 'off'
	}

	async load() {
		const lt = this.lights;
		const texture = await fetchDoc(lt.id);
		const systems = await Promise.all((lt.config.systems || []).map(async (id) => {
			const rec = await fetchDoc(id);
			const lamps = await Promise.all((rec.doc.data.data.target.lights || []).map(fetchDoc));
			return { rec, lamps };
		}));
		this.texture = texture;
		this.systems = systems;
		// The running lights take the documents' values (this also undoes unsaved edits on Revert).
		systems.forEach((s, i) => {
			const run = lt.systems[i];
			const target = s.rec.doc.data.data.target;
			run.curve = target.curve;
			run.cycleTime = target.cycle_time;
			s.lamps.forEach((lamp, k) => { run.lamps[k].gain = lamp.doc.data.gain; run.lamps[k].offset = lamp.doc.data.offset; });
		});
		this.render();
	}

	hasUnsavedChanges() {
		return !!this.bar && this.bar.hasUnsavedChanges();
	}

	applyModes() {
		this.lights.clearLampOverrides();
		for (const [id, mode] of this.modes) this.lights.setLampOverride(id, mode === 'on' ? 1 : 0);
	}

	setAllModes(mode) {
		this.modes.clear();
		if (mode) for (const lamp of this.lights.config.lamps) this.modes.set(lamp.id, mode);
		this.root.querySelectorAll('select[data-lamp]').forEach((el) => { el.value = mode || 'auto'; });
		this.applyModes();
	}

	render() {
		const lt = this.lights;
		this.root.innerHTML = '';
		this.dots = [];
		this.curves = [];

		const buttons = document.createElement('div');
		buttons.className = 'le-buttons';
		for (const [label, mode, title] of [['Auto', null, 'Every lamp follows its light system'], ['All on', 'on', 'Lamp test'], ['All off', 'off', 'Then switch single lamps on to find them']]) {
			const b = document.createElement('button');
			b.textContent = label;
			b.title = title;
			b.addEventListener('click', () => this.setAllModes(mode));
			buttons.appendChild(b);
		}
		this.root.appendChild(buttons);

		const inSystem = new Set();
		this.systems.forEach((s, i) => {
			for (const lamp of lt.systems[i].lamps) inSystem.add(lamp.id);
			this.root.appendChild(this.systemPanel(s, i));
		});

		const displays = this.texture.doc.data.displays || [];
		if (displays.length) {
			const box = this.panel('Cockpit screens');
			for (const d of displays) {
				box.appendChild(this.levelRow(d.label || d.id, d.intensity ?? 0.7, 4, 0.05, (v) => {
					d.intensity = v;
					lt.lightTexture.setDisplayIntensity(d.id, v);
					this.bar.mark(this.texture);
				}));
				lt.lightTexture.setDisplayIntensity(d.id, d.intensity ?? 0.7);
			}
			this.root.appendChild(box);
		}

		const others = lt.config.lamps.filter((lamp) => !inSystem.has(lamp.id));
		if (others.length) {
			const details = document.createElement('details');
			details.className = 'le-system';
			details.innerHTML = `<summary class="le-title">Lamps without a system (${others.length})</summary>`;
			const table = this.lampTable(false);
			for (const lamp of others) table.appendChild(this.lampRow(lamp.id));
			details.appendChild(table);
			this.root.appendChild(details);
		}

		this.bar = new SaveBar(this.root, () => this.load());
		this.applyModes();
	}

	panel(title) {
		const box = document.createElement('div');
		box.className = 'le-system';
		const head = document.createElement('div');
		head.className = 'le-title';
		head.textContent = title;
		box.appendChild(head);
		return box;
	}

	levelRow(label, value, max, step, onSet) {
		const row = document.createElement('label');
		row.className = 'le-row';
		row.innerHTML = `<span></span><input type="range" min="0" max="${max}" step="${step}"><input type="number" min="0" max="${max}" step="${step}">`;
		const name = row.querySelector('span');
		name.textContent = name.title = label;
		const [range, num] = row.querySelectorAll('input');
		range.value = num.value = value;
		const set = (v) => {
			v = MATH.clamp(+v, 0, max);
			if (!isFinite(v)) return;
			range.value = num.value = v;
			onSet(v);
		};
		range.addEventListener('input', () => set(range.value));
		num.addEventListener('change', () => set(num.value));
		return row;
	}

	numberInput(value, min, max, step, onSet) {
		const input = document.createElement('input');
		Object.assign(input, { type: 'number', min, max, step, value });
		input.addEventListener('change', () => {
			const v = parseFloat(input.value);
			if (!isFinite(v)) return;
			input.value = MATH.clamp(v, min, max);
			onSet(+input.value);
		});
		return input;
	}

	systemPanel(s, i) {
		const lt = this.lights;
		const run = lt.systems[i];
		const target = s.rec.doc.data.data.target;
		const box = this.panel(run.label);

		box.appendChild(this.levelRow('Master', this.masters[i], 1, 0.01, (v) => { this.masters[i] = v; lt.setSystemMaster(i, v); }));
		lt.setSystemMaster(i, this.masters[i]);

		const row = document.createElement('div');
		row.className = 'le-row';
		row.innerHTML = '<span>Curve</span><select aria-label="Curve"></select>';
		const select = row.querySelector('select');
		for (const c of CURVES.includes(target.curve) ? CURVES : [target.curve, ...CURVES]) select.add(new Option(c, c));
		select.value = target.curve;
		select.addEventListener('change', () => { target.curve = run.curve = select.value; this.bar.mark(s.rec); });
		const cycle = this.numberInput(target.cycle_time, 0.02, 60, 0.05, (v) => { target.cycle_time = run.cycleTime = v; this.bar.mark(s.rec); });
		cycle.title = 'Cycle time (s)';
		cycle.setAttribute('aria-label', 'Cycle time in seconds');
		row.appendChild(cycle);
		box.appendChild(row);

		const canvas = document.createElement('canvas');
		canvas.className = 'le-curve';
		canvas.width = 280;
		canvas.height = 34;
		canvas.title = 'Brightness over one cycle; a line for each lamp shows where it is now';
		box.appendChild(canvas);
		this.curves.push({ canvas, run });

		const table = this.lampTable(true);
		s.lamps.forEach((rec, k) => table.appendChild(this.lampRow(run.lamps[k].id, rec, run.lamps[k])));
		box.appendChild(table);
		return box;
	}

	lampTable(withValues) {
		const table = document.createElement('table');
		table.className = 'le-lamps';
		table.innerHTML = `<tr><th>Lamp</th>${withValues ? '<th title="Brightness factor">Gain</th><th title="Position in the cycle, 0 to 1">Offset</th>' : ''}<th>Test</th></tr>`;
		return table;
	}

	lampRow(id, rec, run) {
		const tr = document.createElement('tr');
		const name = tr.insertCell();
		name.innerHTML = '<span class="le-dot"></span>';
		name.append(nice(id));
		name.title = id;
		this.dots.push({ id, el: name.firstChild });
		if (rec) {
			for (const [key, max, step] of [['gain', 4, 0.05], ['offset', 1, 0.01]]) {
				const input = this.numberInput(rec.doc.data[key], 0, max, step, (v) => { rec.doc.data[key] = run[key] = v; this.bar.mark(rec); });
				input.setAttribute('aria-label', `${nice(id)} ${key}`);
				tr.insertCell().appendChild(input);
			}
		}
		const select = document.createElement('select');
		select.dataset.lamp = id;
		select.setAttribute('aria-label', `${nice(id)} test`);
		for (const m of ['auto', 'on', 'off']) select.add(new Option(m[0].toUpperCase() + m.slice(1), m));
		select.value = this.modes.get(id) || 'auto';
		select.addEventListener('change', () => {
			if (select.value === 'auto') this.modes.delete(id);
			else this.modes.set(id, select.value);
			this.applyModes();
		});
		tr.insertCell().appendChild(select);
		return tr;
	}

	/** Per frame while the panel is shown: lamp dots and curve plots. */
	draw(time) {
		if (!this.dots) return;
		for (const d of this.dots) d.el.style.opacity = 0.12 + 0.88 * Math.min(1, this.lights.lightTexture.getLamp(d.id));
		for (const { canvas, run } of this.curves) {
			const ctx = canvas.getContext('2d');
			const { width: w, height: h } = canvas;
			const curve = MATH.curves[run.curve] || MATH.curves.constantOne;
			ctx.clearRect(0, 0, w, h);
			ctx.strokeStyle = '#2dd4bf';
			ctx.beginPath();
			for (let x = 0; x <= w; x += 2) ctx.lineTo(x, h - 3 - MATH.clamp(MATH.valueFromCurve(x / w, curve), 0, 1) * (h - 6));
			ctx.stroke();
			ctx.fillStyle = 'rgba(251, 191, 36, 0.8)';
			for (const lamp of run.lamps) {
				const phase = ((time / run.cycleTime + lamp.offset) % 1 + 1) % 1;
				ctx.fillRect(phase * w, 0, 1.5, h);
			}
		}
	}
}

export { LightEditor };
