// The Areas tab: the lists of sites and terrain areas, and the settings of the selected one (areaEditor.js).

import { SITE_CATEGORIES, TERRAIN_AREA_TYPES, areaType } from '../../client/js/application/utils/AreaTypes.js';
import { crossesItself, outlineMiddle, outlineSize } from '../../client/js/application/utils/AreaShape.js';

// The design settings of each kind: number, or range (two numbers).
const DESIGN = {
	site: [
		{ key: 'density', label: 'Built-up', min: 0, max: 1, step: 0.05, hint: '0..1 of the area' },
		{ key: 'buildingHeight', label: 'Buildings', range: true, min: 0, step: 1, hint: 'm, lowest and highest' },
		{ key: 'seed', label: 'Seed', min: 0, step: 1, hint: 'whole number' },
	],
	terrain: [
		{ key: 'density', label: 'Growth', min: 0, max: 1, step: 0.05, hint: '0..1' },
		{ key: 'height', label: 'Ground', range: true, step: 1, hint: 'm, lowest and highest' },
		{ key: 'roughness', label: 'Roughness', min: 0, max: 1, step: 0.05, hint: '0..1' },
		{ key: 'seed', label: 'Seed', min: 0, step: 1, hint: 'whole number' },
	],
};

const el = (id) => document.getElementById(id);
const options = (types) => Object.entries(types).map(([id, t]) => `<option value="${id}">${t.label}</option>`).join('');

class AreaPanel {
	/** edit(fn): runs an edit as one undo step. newSite(label, category), suggest(siteId), goTo(x, z, size): done by the tool. */
	constructor(editor, { edit, newSite, suggest, goTo }) {
		this.editor = editor;
		this.edit = edit;
		this.goTo = goTo;
		this.shownFor = null;

		el('area-new-category').innerHTML = options(SITE_CATEGORIES);
		el('area-new-type').innerHTML = options(TERRAIN_AREA_TYPES);
		el('area-add-site').addEventListener('click', () => {
			const label = el('area-new-name').value.trim();
			if (!label) { el('area-new-name').focus(); return; }
			newSite(label, el('area-new-category').value);
			el('area-new-name').value = '';
		});
		el('area-add-terrain').addEventListener('click', () => editor.addTerrainArea(el('area-new-type').value));
		el('area-label').addEventListener('change', (e) => {
			const label = e.target.value.trim();
			if (!label && editor.selected?.kind === 'site') { this.update(); return; } // a site has a name
			edit(() => editor.setProp('label', label));
		});
		el('area-type').addEventListener('change', (e) => edit(() => editor.setProp(editor.selected.kind === 'site' ? 'category' : 'type', e.target.value)));
		el('area-blend').addEventListener('change', (e) => edit(() => editor.setProp('blend', e.target.value === '' ? undefined : Math.max(0, +e.target.value))));
		el('area-draw').addEventListener('click', () => {
			if (!editor.drawing) editor.startDrawing();
			else if (editor.drawing.length) editor.finishDrawing();
			else editor.stopDrawing();
		});
		el('area-suggest').addEventListener('click', () => suggest(editor.selected.id));
		el('area-remove').addEventListener('click', () => edit(() => editor.remove()));
		el('area-goto').addEventListener('click', () => this.goToSelected());
	}

	goToSelected() {
		const d = this.editor.data();
		if (!d) return;
		if (d.area) this.goTo(...outlineMiddle(d.area), Math.sqrt(outlineSize(d.area)));
		else if (d.pos) this.goTo(d.pos[0], d.pos[2], 400);
	}

	fillList(box, kind, empty) {
		const { editor } = this;
		const areas = editor.list().filter((a) => a.kind === kind)
			.sort((a, b) => (a.data.label || a.id).localeCompare(b.data.label || b.id, undefined, { numeric: true }));
		const rows = areas.map((a) => {
			const b = document.createElement('button');
			const km2 = a.data.area ? outlineSize(a.data.area) / 1e6 : 0;
			b.innerHTML = '<span></span><span class="muted"></span>';
			b.children[0].textContent = a.data.label || `${areaType(kind, a.type).label} (${a.id})`;
			b.children[1].textContent = `${a.type ? areaType(kind, a.type).label : 'No kind'} · ${a.data.area ? `${km2.toFixed(km2 < 1 ? 2 : 1)} km²` : 'no outline'}`;
			b.classList.toggle('active', editor.isSelected(a));
			b.addEventListener('click', () => { editor.select(a); this.goToSelected(); });
			return b;
		});
		box.replaceChildren(...rows);
		if (!rows.length) box.innerHTML = `<div class="muted empty">${empty}</div>`;
	}

	buildDesign(kind) {
		const box = el('area-design');
		box.innerHTML = '';
		for (const f of DESIGN[kind] || []) {
			const row = document.createElement('div');
			row.className = 'area-field';
			const input = `<input type="number" step="${f.step}"${f.min !== undefined ? ` min="${f.min}"` : ''}${f.max !== undefined ? ` max="${f.max}"` : ''} placeholder="not set" aria-label="${f.label}">`;
			row.innerHTML = `<span>${f.label}</span>${f.range ? input + input : input}<span class="muted small">${f.hint}</span>`;
			const inputs = [...row.querySelectorAll('input')];
			const bound = (v) => Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v));
			const read = (i) => (i.value === '' ? undefined : bound(f.key === 'seed' ? Math.round(+i.value) : +i.value));
			for (const i of inputs) {
				i.addEventListener('change', () => {
					const values = inputs.map(read);
					if (!f.range) { this.edit(() => this.editor.setDesign(f.key, values[0])); return; }
					if (i.value === '') this.edit(() => this.editor.setDesign(f.key, undefined));
					else if (values.every((v) => v !== undefined)) this.edit(() => this.editor.setDesign(f.key, values.sort((a, b) => a - b)));
					// One of the two filled in: waits for the other.
				});
			}
			row.field = f;
			box.appendChild(row);
		}
	}

	update() {
		const { editor } = this;
		this.fillList(el('area-site-list'), 'site', 'No sites.');
		this.fillList(el('area-terrain-list'), 'terrain', 'No terrain areas yet.');

		const ref = editor.selected, d = editor.data();
		const props = el('area-props');
		props.style.display = d ? '' : 'none';
		el('area-drawing').style.display = editor.drawing ? '' : 'none';
		if (!d) { this.shownFor = null; return; }
		const site = ref.kind === 'site';
		const key = `${ref.kind}/${ref.id}`;
		if (this.shownFor !== key) {
			this.shownFor = key;
			el('area-type').innerHTML = `${site ? '<option value="" disabled>No kind yet</option>' : ''}${options(site ? SITE_CATEGORIES : TERRAIN_AREA_TYPES)}`;
			this.buildDesign(ref.kind);
			document.activeElement?.blur?.();
		}
		const set = (input, v) => { if (document.activeElement !== input) input.value = v ?? ''; };
		props.querySelector('h2').textContent = site ? 'Site' : 'Terrain area';
		set(el('area-label'), d.label);
		el('area-label').placeholder = site ? '' : 'Not named in the game';
		el('area-type').value = (site ? d.category : d.type) || '';
		el('area-blend-row').style.display = site ? 'none' : '';
		set(el('area-blend'), d.blend);
		for (const row of el('area-design').children) {
			const v = d.design?.[row.field.key];
			[...row.querySelectorAll('input')].forEach((input, i) => set(input, row.field.range ? v?.[i] : v));
		}
		const outline = d.area;
		el('area-info').textContent = `${ref.id} · ${outline ? `${outline.length} corners, ${(outlineSize(outline) / 1e6).toFixed(2)} km²` : 'no outline'}`;
		el('area-warning').textContent = outline && crossesItself(outline) ? 'The outline crosses itself. Move a corner before saving.' : '';
		el('area-draw').textContent = !editor.drawing ? (outline ? 'Draw again' : 'Draw outline') : editor.drawing.length ? 'Close outline' : 'Cancel';
		el('area-suggest').style.display = site ? '' : 'none';
		el('area-suggest').disabled = !d.pos;
		el('area-remove').textContent = site && editor.sites.get(ref.id).saved !== null ? 'Remove outline' : 'Delete';
		el('area-remove').disabled = site && editor.sites.get(ref.id).saved !== null && !outline;
	}
}

export { AreaPanel };
