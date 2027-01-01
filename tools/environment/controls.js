// Sliders, colours and choices for values of a document.
//
// A field is {label, get(), set(v), min, max, step, unit, hint} for a slider, {type: 'color', ...} for a colour
// [r, g, b] that may be brighter than white: a colour and its strength, {type: 'hex', ...} for #rrggbb, or
// {type: 'choice', options: [...]}.

import { Color, SRGBColorSpace } from 'three';

const decimals = (step) => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);
const rounded = (v) => Math.round(v * 1000) / 1000;

function slider(label, { min, max, step, unit = '', hint = '' }) {
	const el = document.createElement('div');
	el.className = 'slider';
	el.title = hint;
	el.innerHTML = `<div class="head"><span>${label}</span><span class="value muted"></span></div><input type="range" min="${min}" max="${max}" step="${step}" aria-label="${label}">`;
	const input = el.querySelector('input'), value = el.querySelector('.value');
	return {
		el, input,
		show(v) {
			if (document.activeElement !== input || +input.value !== v) input.value = v;
			value.textContent = `${v.toFixed(decimals(step))}${unit && ' ' + unit}`;
		},
	};
}

/** docs: EnvironmentDocs, for undo steps. Returns {el, refresh()}. */
function makeField(field, docs) {
	const change = (v) => docs.edit(() => field.set(v));
	if (field.type === 'choice') {
		const el = document.createElement('label');
		el.className = 'row';
		el.innerHTML = `<span>${field.label}</span><select>${field.options.map((o) => `<option>${o}</option>`).join('')}</select>`;
		const input = el.querySelector('select');
		input.addEventListener('change', () => { change(input.value); docs.commit(); });
		return { el, refresh: () => { input.value = field.get(); } };
	}
	if (field.type === 'color' || field.type === 'hex') {
		const el = document.createElement('div');
		el.innerHTML = `<label class="row color"><span>${field.label}</span><input type="color"></label>`;
		const input = el.querySelector('input');
		input.addEventListener('change', () => docs.commit());
		if (field.type === 'hex') {
			input.addEventListener('input', () => change(input.value));
			return { el, refresh: () => { input.value = field.get(); } };
		}
		const color = new Color();
		const strength = slider('Strength', { min: 0, max: field.max || 3, step: 0.01 });
		el.appendChild(strength.el);
		let hue = [1, 1, 1]; // the colour at full strength, kept while the strength is 0
		const write = () => change(hue.map((v) => rounded(v * +strength.input.value)));
		input.addEventListener('input', () => {
			color.set(input.value);
			const most = Math.max(color.r, color.g, color.b);
			hue = most > 0 ? [color.r, color.g, color.b].map((v) => v / most) : [1, 1, 1];
			write();
		});
		strength.input.addEventListener('input', write);
		strength.input.addEventListener('change', () => docs.commit());
		return {
			el,
			refresh() {
				const v = field.get(), most = Math.max(...v);
				if (most > 0) hue = v.map((c) => c / most);
				strength.show(most);
				input.value = '#' + color.setRGB(...hue).getHexString(SRGBColorSpace);
			},
		};
	}
	const s = slider(field.label, field);
	s.input.addEventListener('input', () => change(+s.input.value));
	s.input.addEventListener('change', () => docs.commit());
	return { el: s.el, refresh: () => s.show(field.get()) };
}

/** Fills a container with sections [{title, fields, head}] and returns refresh(). head: an element in place of the title. */
function makeSections(container, sections, docs) {
	container.innerHTML = '';
	const made = [];
	for (const { title, fields, head } of sections) {
		const el = document.createElement('section');
		if (head) el.appendChild(head);
		else el.innerHTML = `<h2>${title}</h2>`;
		for (const field of fields) {
			const control = makeField(field, docs);
			el.appendChild(control.el);
			made.push(control);
		}
		container.appendChild(el);
	}
	const refresh = () => made.forEach((control) => control.refresh());
	refresh();
	return refresh;
}

export { makeSections, rounded };
