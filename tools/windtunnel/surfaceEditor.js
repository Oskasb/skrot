// Surface editor for the windtunnel: shows the content behind each aerodynamic surface of the loaded piece, applies
// edits live to the running flight model, and saves the documents through the content write API
// (POST /api/content/write, validated against the schemas on the server).
//
// A surface is a game:Piece surfaces entry {point, file}:
//   point  a vehicles:Point document (pos, rot, control samples). A Point with "mirror" owns a left/right pair: the
//          partner point and surface are derived at load (client/js/game/pieces/PointMirror.js), so editing the
//          owner edits both sides.
//   file   a vehicles:Surface document (size). Surface documents can be shared by several surfaces and pieces.
//
// "Symmetric pair" is the owner's mirror flag. Unchecking it splits the pair into two independent point documents;
// checking it on two independent partners merges them into one owner. Both rewrite the documents and reload.

import { MATH } from '../../client/js/application/MATH.js';
import { mirrorName, mirrorPointConfig, mirrorSample, sampleMirrorFactor } from '../../client/js/game/pieces/PointMirror.js';

const fmt = (v) => (Math.round(v * 1e6) / 1e6).toString();
const clone = (o) => JSON.parse(JSON.stringify(o));

let index = null;

async function loadIndex() {
	if (!index) index = await (await fetch('/data/json/index.json', { cache: 'no-store' })).json();
	return index;
}

/** Repository-relative path of a content document, from the editor server's index. */
function docPath(id) {
	const e = index[id];
	if (!e || e.format !== 'json' || e.deleted) return null;
	return ['data', e.path.replace(/\/$/, ''), e.root, e.folder, `${id}.json`].filter(Boolean).join('/').replace(/\/+/g, '/');
}

async function fetchDoc(id) {
	const p = docPath(id);
	if (!p) throw new Error(`no document "${id}" in the content index`);
	const res = await fetch('/' + p, { cache: 'no-store' });
	if (!res.ok) throw new Error(`${p}: ${res.status}`);
	return { id, path: p, doc: await res.json() };
}

class SurfaceEditor {
	constructor(root, piece, pieceId, onStatus) {
		this.root = root;
		this.piece = piece;
		this.pieceId = pieceId;
		this.onStatus = onStatus;
		this.dirty = new Map(); // path -> doc
		this.selected = null;
		this.symmetric = true;
	}

	// ------------------------------------------------------------------------------------------ loading

	async load() {
		await loadIndex();
		this.pieceDoc = await fetchDoc(this.pieceId);
		const vehicleId = this.pieceDoc.doc.data.controllable;
		this.vehicleDoc = await fetchDoc(vehicleId);

		// Every piece doc, to show where shared surface documents are used and to update other pieces on this vehicle.
		this.pieceDocs = await Promise.all(Object.keys(index)
			.filter((k) => k.startsWith('controllable_') && !k.includes('__'))
			.map((k) => fetchDoc(k).catch(() => null)));
		this.pieceDocs = this.pieceDocs.filter(Boolean);

		// Point documents: vehicle -> point list entries -> Points lists -> entry documents, keyed by point id.
		this.points = new Map(); // point id -> { list, entry }
		for (const entryId of this.vehicleDoc.doc.data.points || []) {
			const ref = await fetchDoc(entryId);
			const list = await fetchDoc(ref.doc.data.file);
			for (const itemId of list.doc.data.items || []) {
				const entry = await fetchDoc(itemId);
				this.points.set(entry.doc.data.entry_id, { list, entry });
			}
		}

		this.surfaceDocs = new Map(); // file -> doc record
		for (const s of this.pieceDoc.doc.data.surfaces || []) {
			if (!this.surfaceDocs.has(s.file)) this.surfaceDocs.set(s.file, await fetchDoc(s.file));
		}
		this.render();
	}

	/** Surfaces as listed by the piece: one row per entry; an owner with "mirror" stands for both sides. */
	rows() {
		return (this.pieceDoc.doc.data.surfaces || []).map((s) => {
			const point = this.points.get(s.point);
			const mirror = point?.entry.doc.data.mirror || null;
			const partnerId = mirrorName(s.point);
			const partnerEntry = partnerId !== s.point ? (this.pieceDoc.doc.data.surfaces || []).find((o) => o.point === partnerId) : null;
			return { ...s, pointRec: point, mirror, partnerId: partnerId !== s.point ? partnerId : null, partnerEntry };
		});
	}

	// ------------------------------------------------------------------------------------------ live updates

	runtimePoint(id) {
		return this.piece.getDynamicPoint(id);
	}

	/** Push the owner's point data into the running points (owner and derived partner). */
	applyPointLive(row) {
		const data = row.pointRec.entry.doc.data;
		const point = this.runtimePoint(row.point);
		if (point) {
			point.json.pos = data.pos.slice();
			point.json.rot = data.rot.slice();
			if (data.sample) point.json.sample = clone(data.sample);
			point.call.refreshConfig();
		}
		if (data.mirror && point) {
			const partner = this.runtimePoint(data.mirror);
			if (partner) {
				const derived = mirrorPointConfig(point.json);
				partner.json.pos = derived.pos;
				partner.json.rot = derived.rot;
				if (derived.sample) partner.json.sample = derived.sample;
				partner.call.refreshConfig();
			}
		}
	}

	/** Push a surface document's size into every running surface that uses it. */
	applySizeLive(file) {
		const size = this.surfaceDocs.get(file).doc.data.size;
		const entries = (this.pieceDoc.doc.data.surfaces || []).filter((s) => s.file === file);
		for (const s of entries) {
			const ids = [s.point];
			const mirror = this.points.get(s.point)?.entry.doc.data.mirror;
			if (mirror) ids.push(mirror);
			for (const id of ids) {
				const surface = this.piece.surfaces[id];
				if (!surface) continue;
				surface.size = size.slice();
				MATH.vec3FromArray(surface.scale, surface.size);
			}
		}
	}

	markDirty(record) {
		this.dirty.set(record.path, record.doc);
		this.updateSaveState();
	}

	// ------------------------------------------------------------------------------------------ saving

	async write(batch) {
		const res = await fetch('/api/content/write', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(batch),
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) {
			const detail = body.problems ? body.problems.join('\n') : body.error || res.statusText;
			throw new Error(detail);
		}
		return body;
	}

	async save() {
		if (!this.dirty.size) return;
		const writes = [...this.dirty].map(([path, doc]) => ({ path, doc }));
		try {
			this.setStatus(`Saving ${writes.length} file(s)…`);
			const result = await this.write({ writes });
			this.dirty.clear();
			this.updateSaveState();
			this.setStatus(`Saved ${result.written.length} file(s).`, 'ok');
		} catch (e) {
			this.setStatus(`Save failed:\n${e.message}`, 'error');
		}
	}

	setStatus(text, kind) {
		const el = this.root.querySelector('.se-status');
		if (el) {
			el.textContent = text;
			el.dataset.kind = kind || '';
		}
		if (this.onStatus) this.onStatus(text, kind);
	}

	updateSaveState() {
		const save = this.root.querySelector('.se-save');
		const revert = this.root.querySelector('.se-revert');
		if (!save) return;
		save.disabled = this.dirty.size === 0;
		revert.disabled = this.dirty.size === 0;
		save.textContent = this.dirty.size ? `Save (${this.dirty.size} file${this.dirty.size > 1 ? 's' : ''})` : 'Save';
	}

	hasUnsavedChanges() {
		return this.dirty.size > 0;
	}

	// ------------------------------------------------------------------------------------------ split / merge

	/** Turn a mirrored owner into two independent point documents (the partner materialised as it is derived now). */
	async split(row) {
		const L = row.pointRec.entry;
		const list = row.pointRec.list;
		const partnerId = L.doc.data.mirror;
		const derived = mirrorPointConfig({ ...L.doc.data, id: L.doc.data.entry_id });
		const rightDocId = `${list.doc.data.id}__${partnerId.toLowerCase()}`;
		const rightPath = L.path.replace(/[^/]+\.json$/, `${rightDocId}.json`);
		const rightData = { id: rightDocId, entry_id: partnerId, pos: derived.pos, rot: derived.rot };
		if (derived.bone) rightData.bone = derived.bone;
		if (derived.factors) rightData.factors = derived.factors;
		if (derived.sample) rightData.sample = derived.sample;
		const rightDoc = {
			_meta: { ...clone(L.doc._meta), lineage: { author: L.doc._meta.lineage?.author || 'windtunnel', createdAt: new Date().toISOString() } },
			data: rightData,
		};

		const leftData = {};
		for (const [k, v] of Object.entries(L.doc.data)) if (k !== 'mirror') leftData[k] = v;
		if (leftData.sample) leftData.sample = leftData.sample.map(({ mirror_factor, ...s }) => s);

		const items = [...list.doc.data.items];
		items.splice(items.indexOf(L.id) + 1, 0, rightDocId);

		const writes = [
			{ path: L.path, doc: { ...L.doc, data: leftData } },
			{ path: rightPath, doc: rightDoc },
			{ path: list.path, doc: { ...list.doc, data: { ...list.doc.data, items } } },
			...this.piecesOnVehicle().map((p) => {
				const surfaces = [...p.doc.data.surfaces];
				const at = surfaces.findIndex((s) => s.point === row.point);
				if (at >= 0 && !surfaces.some((s) => s.point === partnerId)) surfaces.splice(at + 1, 0, { point: partnerId, file: surfaces[at].file });
				return { path: p.path, doc: { ...p.doc, data: { ...p.doc.data, surfaces } } };
			}),
		];
		await this.structuralWrite(`Split ${row.point} / ${partnerId} into two independent points`, { writes });
	}

	/** Merge two independent partners into one mirrored owner (the left keeps its data; the right is derived). */
	async merge(row) {
		const L = row.pointRec.entry;
		const R = this.points.get(row.partnerId)?.entry;
		const list = row.pointRec.list;
		if (!R) throw new Error(`no point document for ${row.partnerId}`);
		const l = L.doc.data, r = R.doc.data;

		const lSamples = l.sample || [], rSamples = r.sample || [];
		const sameSamples = lSamples.length === rSamples.length &&
			lSamples.every((s, i) => mirrorName(s.dynamic) === rSamples[i].dynamic && s.axis === rSamples[i].axis);
		const samples = lSamples.map((s, i) => {
			const { mirror_factor, ...rest } = s;
			if (!sameSamples || rest.factor === 0) return rest;
			const wanted = rSamples[i].factor;
			return mirrorSample(rest).factor === wanted ? rest : { ...rest, mirror_factor: wanted / rest.factor };
		});
		const ownerData = {};
		for (const [k, v] of Object.entries(l)) {
			ownerData[k] = k === 'sample' ? samples : v;
			if (k === 'rot') ownerData.mirror = r.entry_id;
		}
		const derived = mirrorPointConfig({ ...ownerData, id: ownerData.entry_id });
		const differs = JSON.stringify([derived.pos, derived.rot, derived.sample || []]) !== JSON.stringify([r.pos, r.rot, r.sample || []]);
		if (differs && !confirm(`${r.entry_id} is not an exact mirror of ${l.entry_id}. Merging replaces ${r.entry_id} with the mirror of ${l.entry_id}:\n\n` +
			`pos ${JSON.stringify(r.pos)} -> ${JSON.stringify(derived.pos)}\nrot ${JSON.stringify(r.rot)} -> ${JSON.stringify(derived.rot)}\n\nContinue?`)) return;

		const rightList = this.points.get(row.partnerId).list;
		const writes = [{ path: L.path, doc: { ...L.doc, data: ownerData } }];
		const strip = (rec) => ({ path: rec.path, doc: { ...rec.doc, data: { ...rec.doc.data, items: rec.doc.data.items.filter((i) => i !== R.id) } } });
		writes.push(strip(rightList));
		if (rightList.path !== list.path) writes.push(strip(list));
		for (const p of this.piecesOnVehicle()) {
			const surfaces = p.doc.data.surfaces.filter((s) => s.point !== row.partnerId);
			writes.push({ path: p.path, doc: { ...p.doc, data: { ...p.doc.data, surfaces } } });
		}
		await this.structuralWrite(`Merge ${l.entry_id} / ${r.entry_id} into one mirrored owner`, { writes, deletes: [R.path] });
	}

	piecesOnVehicle() {
		const vehicleId = this.pieceDoc.doc.data.controllable;
		return this.pieceDocs.filter((p) => p.doc.data.controllable === vehicleId && Array.isArray(p.doc.data.surfaces));
	}

	async structuralWrite(what, batch) {
		const pending = this.dirty.size ? `\n\nYour ${this.dirty.size} unsaved change(s) are saved with it.` : '';
		if (!confirm(`${what}?\n\nThis writes ${batch.writes.length + (batch.deletes?.length || 0)} file(s) and reloads the tunnel.${pending}`)) {
			this.render();
			return;
		}
		// Unsaved edits to other documents go along; edits to documents this rewrites are already in its docs.
		const paths = new Set(batch.writes.map((w) => w.path));
		for (const [path, doc] of this.dirty) if (!paths.has(path)) batch.writes.push({ path, doc });
		try {
			this.setStatus('Writing…');
			await this.write(batch);
			this.dirty.clear();
			location.reload();
		} catch (e) {
			this.setStatus(`Failed:\n${e.message}`, 'error');
			this.render();
		}
	}

	// ------------------------------------------------------------------------------------------ UI

	render() {
		const rows = this.rows();
		const ownerRows = rows.filter((r) => !rows.some((o) => o.mirror === r.point));
		if (!this.selected || !ownerRows.some((r) => r.point === this.selected)) this.selected = ownerRows[0]?.point || null;
		const row = ownerRows.find((r) => r.point === this.selected);

		const option = (r) => {
			const label = r.mirror ? `${r.point} ⇄ ${r.mirror}` : r.point;
			return `<option value="${r.point}" ${r.point === this.selected ? 'selected' : ''}>${label} · ${r.file}</option>`;
		};
		this.root.innerHTML = `
			<label class="row"><span>Surface</span><select class="se-select">${ownerRows.map(option).join('')}</select></label>
			<div class="se-body"></div>
			<div class="se-actions">
				<button class="se-save" disabled>Save</button>
				<button class="se-revert" disabled title="Reload the documents from disk">Revert</button>
			</div>
			<div class="se-status muted small"></div>`;
		this.root.querySelector('.se-select').addEventListener('change', (e) => {
			this.selected = e.target.value;
			this.render();
		});
		this.root.querySelector('.se-save').addEventListener('click', () => this.save());
		this.root.querySelector('.se-revert').addEventListener('click', () => {
			if (confirm('Discard the unsaved surface changes and reload?')) {
				this.dirty.clear();
				location.reload();
			}
		});
		if (row) this.renderSurface(row);
		this.updateSaveState();
	}

	renderSurface(row) {
		const body = this.root.querySelector('.se-body');
		if (!row.pointRec) {
			body.innerHTML = `<div class="muted small">No point document found for ${row.point}.</div>`;
			return;
		}
		const pointRec = row.pointRec.entry;
		const data = pointRec.doc.data;
		const surfaceRec = this.surfaceDocs.get(row.file);
		const paired = !!data.mirror;
		const canPair = paired || (row.partnerId && this.points.has(row.partnerId) && row.partnerEntry);

		// Where the surface document is used, beyond this surface.
		const users = [];
		for (const p of this.pieceDocs) {
			for (const s of p.doc.data.surfaces || []) {
				if (s.file !== row.file || (p.id === this.pieceId && s.point === row.point)) continue;
				users.push(`${p.id.replace('controllable_', '')} ${s.point}`);
			}
		}

		const vec = (label, key, arr, step, note) => `
			<div class="se-vec" data-key="${key}">
				<span class="se-label">${label}</span>
				${[0, 1, 2].map((i) => `<input type="number" step="${step}" data-i="${i}" value="${fmt(arr[i])}" aria-label="${label} ${'xyz'[i]}">`).join('')}
				${note ? `<span class="se-note muted">${note}</span>` : ''}
			</div>`;

		const samples = (data.sample || []).map((s, i) => `
			<tr data-i="${i}">
				<td title="${s.dynamic}">${s.dynamic}</td><td>${s.axis.replace('rotate', '')}</td>
				<td><input type="number" step="0.01" data-field="factor" value="${fmt(s.factor)}" aria-label="${s.dynamic} factor"></td>
				${paired ? `<td><input type="number" step="1" data-field="mirror_factor" value="${typeof s.mirror_factor === 'number' ? fmt(s.mirror_factor) : ''}" placeholder="${sampleMirrorFactor(s)}" aria-label="${s.dynamic} mirror factor" title="Factor multiplier on ${data.mirror}; empty = reflection default"></td>` : ''}
			</tr>`).join('');

		body.innerHTML = `
			<label class="check ${canPair ? '' : 'disabled'}" title="${canPair ? 'Checked: one document owns both sides, the partner is its mirror across X = 0. Unchecking splits them; checking merges them.' : 'No left/right partner for this surface'}">
				<input type="checkbox" class="se-symmetric" ${paired ? 'checked' : ''} ${canPair ? '' : 'disabled'}>
				Symmetric pair${paired ? ` <span class="muted">(${row.point} → ${data.mirror})</span>` : row.partnerId && canPair ? ` <span class="muted">(${row.partnerId} independent)</span>` : ''}
			</label>
			<div class="se-group">
				<div class="se-head">Point <span class="muted small">${pointRec.path.split('/').pop()}</span></div>
				${vec('Position', 'pos', data.pos, 0.05, 'm')}
				${vec('Rotation', 'rot', data.rot, 0.005, 'rad')}
				${samples ? `<table class="se-samples"><tr><th>Control sample</th><th>Axis</th><th>Factor</th>${paired ? '<th title="Mirror factor">Mirror ×</th>' : ''}</tr>${samples}</table>` : ''}
			</div>
			<div class="se-group">
				<div class="se-head">Surface size <span class="muted small">${surfaceRec.path.split('/').pop()}</span></div>
				${vec('Size', 'size', surfaceRec.doc.data.size, 0.1, 'x span · y height · z chord')}
				${users.length ? `<div class="se-warn small">Shared: also used by ${users.join(', ')}. Size changes apply to all of them.</div>` : ''}
			</div>`;

		body.querySelector('.se-symmetric')?.addEventListener('change', (e) => {
			const op = e.target.checked ? this.merge(row) : this.split(row);
			Promise.resolve(op).catch((err) => {
				this.setStatus(err.message, 'error');
				this.render();
			});
		});

		body.querySelectorAll('.se-vec').forEach((el) => {
			el.querySelectorAll('input').forEach((input) => input.addEventListener('input', () => {
				const v = parseFloat(input.value);
				if (!isFinite(v)) return;
				const key = el.dataset.key;
				const i = +input.dataset.i;
				if (key === 'size') {
					surfaceRec.doc.data.size[i] = v;
					this.applySizeLive(row.file);
					this.markDirty(surfaceRec);
				} else {
					data[key][i] = v;
					this.applyPointLive(row);
					this.markDirty(pointRec);
				}
			}));
		});

		body.querySelectorAll('.se-samples tr[data-i] input').forEach((input) => input.addEventListener('input', () => {
			const i = +input.closest('tr').dataset.i;
			const field = input.dataset.field;
			const sample = data.sample[i];
			if (field === 'mirror_factor' && input.value.trim() === '') delete sample.mirror_factor;
			else {
				const v = parseFloat(input.value);
				if (!isFinite(v)) return;
				sample[field] = v;
			}
			this.applyPointLive(row);
			this.markDirty(pointRec);
		}));
	}

	/** Point ids to highlight in the viewport: the selected surface and its mirrored partner. */
	highlighted() {
		if (!this.selected) return [];
		const mirror = this.points.get(this.selected)?.entry.doc.data.mirror;
		return mirror ? [this.selected, mirror] : [this.selected];
	}
}

export { SurfaceEditor };
