// World: lay out an archipelago. A world (world:World) places terrain datasets (world:Terrain) at global origins; each
// dataset keeps its heights, ground map, roads and sites in its own local frame. This tool shows the world from above
// (each terrain as shaded relief, its sites as dots), moves terrain instances, adds copies and gives an instance a
// dataset of its own, and saves the world document.
//
// Game integration is a later step; nothing here changes how the client loads the terrain.

import { loadIndex, docPath, filePath, fetchDoc, listDocIds, postContent, writeContent } from '../shared/contentClient.js';
import { askConflict, followContent, tellUpdated } from '../shared/liveContent.js';
import { WorldView3D } from './view3d.js';

const THUMB = 256;          // relief image size (pixels per side)
const GRID3D = 257;         // 3D mesh vertices per side (height grid downsampled)
const COPY_GAP = 10240;     // clear water between a new copy and the world (m)
const now = () => new Date().toISOString();

const state = {
	worldId: null,
	world: null,        // the world document envelope as edited
	loadedJson: null,   // the document as loaded (unsaved-change and on-disk checks)
	selected: null,     // instance id
	terrains: {},       // dataset id -> { doc, heightsDoc, roadsDoc, extent, spacing, thumb, sites: [{id, x, z}] }
	view: { cx: 10000, cz: 10000, mpp: 40 },
};

const el = (id) => document.getElementById(id);
const canvas = el('map');
const ctx = canvas.getContext('2d');

function setLoadState(text) { el('load-state').textContent = text; }
function setSaveState(text, kind) {
	const s = el('save-state');
	s.textContent = text;
	s.className = 'muted small' + (kind ? ' ' + kind : '');
}

function instances() { return state.world ? state.world.data.terrains : []; }
function selectedInstance() { return instances().find((t) => t.id === state.selected) || null; }
function dirty() { return state.world && JSON.stringify(state.world) !== state.loadedJson; }

// ---------------------------------------------------------------------------------------------- terrain datasets

/** Shaded relief of a height grid: hillshade from the north-west, coloured by height (water below 0 m). */
function reliefImage(heights, width, height, spacing) {
	const c = document.createElement('canvas');
	c.width = THUMB; c.height = THUMB;
	const g = c.getContext('2d');
	const img = g.createImageData(THUMB, THUMB);
	const step = (width - 1) / (THUMB - 1);
	const at = (x, z) => heights[Math.min(height - 1, Math.max(0, Math.round(z))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))];
	for (let j = 0; j < THUMB; j++) {
		for (let i = 0; i < THUMB; i++) {
			const x = i * step, z = j * step;
			const h = at(x, z);
			const dx = (at(x + step, z) - at(x - step, z)) / (2 * step * spacing);
			const dz = (at(x, z + step) - at(x, z - step)) / (2 * step * spacing);
			const shade = Math.max(0.35, Math.min(1.25, 1 - (dx + dz) * 0.9));
			let r, gg, b;
			if (h < 0) { const d = Math.min(1, -h / 200); r = 30 - 15 * d; gg = 90 - 50 * d; b = 140 - 40 * d; }
			else if (h < 6) { r = 200; gg = 190; b = 140; }
			else if (h < 400) { const t = h / 400; r = 70 + 40 * t; gg = 120 - 10 * t; b = 60 + 10 * t; }
			else if (h < 1200) { const t = (h - 400) / 800; r = 110 + 40 * t; gg = 110 + 20 * t; b = 70 + 50 * t; }
			else { r = 220; gg = 222; b = 226; }
			const k = h < 0 ? 1 : shade;
			const p = (j * THUMB + i) * 4;
			img.data[p] = Math.min(255, r * k); img.data[p + 1] = Math.min(255, gg * k); img.data[p + 2] = Math.min(255, b * k); img.data[p + 3] = 255;
		}
	}
	g.putImageData(img, 0, 0);
	return c;
}

const reliefCache = {}; // heights doc id -> { thumb: canvas, grid: Float32Array (GRID3D²) }
let view3d = null;

/** The height grid downsampled to size x size samples (the 3D view's mesh). */
function downsample(heights, width, height, size) {
	const out = new Float32Array(size * size);
	for (let j = 0; j < size; j++) {
		const z = Math.round((j / (size - 1)) * (height - 1));
		for (let i = 0; i < size; i++) out[j * size + i] = heights[z * width + Math.round((i / (size - 1)) * (width - 1))];
	}
	return out;
}

async function loadTerrain(id) {
	if (state.terrains[id]) return state.terrains[id];
	const doc = (await fetchDoc(id)).doc;
	const heightsDoc = (await fetchDoc(doc.data.heights)).doc;
	const h = heightsDoc.data;
	const t = { doc, heightsDoc, roadsDoc: null, areasDoc: null, spacing: h.spacing, extent: (h.width - 1) * h.spacing, thumb: null, sites: [] };
	state.terrains[id] = t;
	if (!reliefCache[h.id]) {
		const path = filePath(h.heights);
		if (!path) throw new Error(`no height file "${h.heights}" in the content index`);
		const buf = await (await fetch('/' + path, { cache: 'no-store' })).arrayBuffer();
		const heights = new Float32Array(buf);
		reliefCache[h.id] = { thumb: reliefImage(heights, h.width, h.height, h.spacing), grid: downsample(heights, h.width, h.height, GRID3D) };
	}
	t.thumb = reliefCache[h.id].thumb;
	t.grid = reliefCache[h.id].grid;
	t.gridSize = GRID3D;
	if (doc.data.areas) t.areasDoc = (await fetchDoc(doc.data.areas)).doc;
	if (doc.data.roads) {
		t.roadsDoc = (await fetchDoc(doc.data.roads)).doc;
		for (const s of t.roadsDoc.data.sites || []) {
			try {
				const site = (await fetchDoc(s.site)).doc.data;
				if (Array.isArray(site.pos)) t.sites.push({ id: s.site, x: site.pos[0], z: site.pos[2] });
			} catch (e) { /* a missing site is reported by the content audit */ }
		}
	}
	return t;
}

// ---------------------------------------------------------------------------------------------- map drawing

function resize() {
	const r = canvas.getBoundingClientRect();
	const dpr = window.devicePixelRatio || 1;
	canvas.width = Math.round(r.width * dpr);
	canvas.height = Math.round(r.height * dpr);
	draw();
}

function toScreen(x, z) {
	const r = canvas.getBoundingClientRect();
	return [(x - state.view.cx) / state.view.mpp + r.width / 2, (z - state.view.cz) / state.view.mpp + r.height / 2];
}

function toWorld(sx, sy) {
	const r = canvas.getBoundingClientRect();
	return [(sx - r.width / 2) * state.view.mpp + state.view.cx, (sy - r.height / 2) * state.view.mpp + state.view.cz];
}

function gridStep() {
	const target = state.view.mpp * 90; // about 90 px between lines
	for (const s of [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000]) if (s >= target) return s;
	return 100000;
}

function draw() {
	const dpr = window.devicePixelRatio || 1;
	const r = canvas.getBoundingClientRect();
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.fillStyle = '#0b2a45';
	ctx.fillRect(0, 0, r.width, r.height);

	// Grid with km labels.
	const step = gridStep();
	const [x0, z0] = toWorld(0, 0), [x1, z1] = toWorld(r.width, r.height);
	ctx.lineWidth = 1;
	ctx.font = '11px system-ui, sans-serif';
	for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) {
		const [sx] = toScreen(x, 0);
		ctx.strokeStyle = x === 0 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.08)';
		ctx.beginPath(); ctx.moveTo(sx + 0.5, 0); ctx.lineTo(sx + 0.5, r.height); ctx.stroke();
		ctx.fillStyle = 'rgba(255,255,255,0.45)';
		ctx.fillText(`${(x / 1000).toLocaleString()} km`, sx + 3, 12);
	}
	for (let z = Math.floor(z0 / step) * step; z <= z1; z += step) {
		const [, sy] = toScreen(0, z);
		ctx.strokeStyle = z === 0 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.08)';
		ctx.beginPath(); ctx.moveTo(0, sy + 0.5); ctx.lineTo(r.width, sy + 0.5); ctx.stroke();
		ctx.fillStyle = 'rgba(255,255,255,0.45)';
		ctx.fillText(`${(z / 1000).toLocaleString()} km`, 3, sy - 3);
	}

	const overlaps = overlapIds();
	for (const inst of instances()) {
		const t = state.terrains[inst.terrain];
		if (!t) continue;
		const [sx, sy] = toScreen(inst.origin[0], inst.origin[1]);
		const size = t.extent / state.view.mpp;
		ctx.imageSmoothingEnabled = size < THUMB * 2;
		if (t.thumb) ctx.drawImage(t.thumb, sx, sy, size, size);
		ctx.strokeStyle = overlaps.has(inst.id) ? '#f87171' : inst.id === state.selected ? '#38bdf8' : 'rgba(255,255,255,0.5)';
		ctx.lineWidth = inst.id === state.selected ? 2 : 1;
		ctx.strokeRect(sx + 0.5, sy + 0.5, size, size);
		// Sites of the dataset, at this instance.
		ctx.fillStyle = '#fde047';
		for (const s of t.sites) {
			const [px, py] = toScreen(inst.origin[0] + s.x, inst.origin[1] + s.z);
			ctx.beginPath(); ctx.arc(px, py, 2.5, 0, Math.PI * 2); ctx.fill();
		}
		ctx.fillStyle = '#fff';
		ctx.font = '12px system-ui, sans-serif';
		ctx.fillText(`${inst.label || inst.id}  (${inst.terrain})`, sx + 4, sy + 16);
	}
	if (view3d && state.world) view3d.sync(instances(), state.terrains, state.selected, worldBounds());
}

// ---------------------------------------------------------------------------------------------- checks

function rectOf(inst) {
	const t = state.terrains[inst.terrain];
	const e = t ? t.extent : 0;
	return { x0: inst.origin[0], z0: inst.origin[1], x1: inst.origin[0] + e, z1: inst.origin[1] + e };
}

function overlapIds() {
	const out = new Set();
	const list = instances();
	for (let i = 0; i < list.length; i++) {
		for (let j = i + 1; j < list.length; j++) {
			const a = rectOf(list[i]), b = rectOf(list[j]);
			if (a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1) { out.add(list[i].id); out.add(list[j].id); }
		}
	}
	return out;
}

function worldBounds() {
	const list = instances();
	if (!list.length) return { x0: 0, z0: 0, x1: 20480, z1: 20480 };
	const rs = list.map(rectOf);
	return { x0: Math.min(...rs.map((r) => r.x0)), z0: Math.min(...rs.map((r) => r.z0)), x1: Math.max(...rs.map((r) => r.x1)), z1: Math.max(...rs.map((r) => r.z1)) };
}

// ---------------------------------------------------------------------------------------------- sidebar

function renderInstances() {
	const box = el('instances');
	box.innerHTML = '';
	for (const inst of instances()) {
		const b = document.createElement('button');
		b.className = inst.id === state.selected ? 'active' : '';
		b.innerHTML = `<span>${inst.label || inst.id}</span><span class="meta">${inst.origin[0] / 1000} km, ${inst.origin[1] / 1000} km</span>`;
		b.addEventListener('click', () => select(inst.id));
		box.appendChild(b);
	}
	if (!instances().length) box.innerHTML = '<div class="muted small">No terrains in this world.</div>';
	const sel = selectedInstance();
	el('duplicate').disabled = !sel;
	el('remove').disabled = !sel;
	el('add-copy').disabled = !sel;
}

async function renderSelected() {
	const box = el('selected');
	const inst = selectedInstance();
	if (!inst) { box.innerHTML = '<div class="muted small">Select a terrain on the map or in the list.</div>'; return; }
	const t = state.terrains[inst.terrain];
	const datasets = await listDocIds((id) => id.startsWith('terrain_') && !id.startsWith('terrain_heights_') && !id.startsWith('terrain_roads_') && !id.startsWith('terrain_areas_'));
	const shared = instances().filter((x) => x.terrain === inst.terrain).length;
	const overlap = overlapIds().has(inst.id);
	box.innerHTML = `
		<div class="field"><span>Id</span><input id="f-id" value="${inst.id}"></div>
		<div class="field"><span>Label</span><input id="f-label" value="${inst.label || ''}"></div>
		<div class="field"><span>Dataset</span><select id="f-terrain">${datasets.map((d) => `<option ${d === inst.terrain ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
		<div class="field"><span>Origin</span><div class="xz"><input id="f-x" type="number" step="${t ? t.spacing : 10}" value="${inst.origin[0]}"><input id="f-z" type="number" step="${t ? t.spacing : 10}" value="${inst.origin[1]}"></div></div>
		<div class="muted small">${t ? `Extent ${(t.extent / 1000).toFixed(2)} km square · heights ${t.heightsDoc.data.id} (${t.heightsDoc.data.width}², ${t.spacing} m) · ground ${t.doc.data.ground} · ${t.sites.length} sites` : ''}</div>
		<div class="muted small">${shared > 1 ? `Shares its dataset with ${shared - 1} other instance${shared > 2 ? 's' : ''}: edits to the dataset show on all of them. Duplicate data to edit this one on its own.` : 'Only instance of its dataset.'}</div>
		${overlap ? '<div class="small warning">Overlaps another terrain.</div>' : ''}
		<button id="open-terrain" class="wide" ${dirty() ? 'disabled title="Save the world first: the terrain tool reads the world from disk."' : ''}>Open in the terrain editor</button>`;
	el('open-terrain').addEventListener('click', () => {
		window.open(`/tools/terrain/index.html#${new URLSearchParams({ world: state.worldId, instance: inst.id })}`, '_blank', 'noopener');
	});
	const snap = (v) => Math.round(v / (t ? t.spacing : 10)) * (t ? t.spacing : 10);
	el('f-id').addEventListener('change', (e) => {
		const id = e.target.value.trim();
		if (!/^[A-Za-z0-9_-]+$/.test(id) || instances().some((x) => x !== inst && x.id === id)) { e.target.value = inst.id; return; }
		inst.id = id; state.selected = id; changed();
	});
	el('f-label').addEventListener('change', (e) => { inst.label = e.target.value; changed(); });
	el('f-terrain').addEventListener('change', async (e) => { inst.terrain = e.target.value; await loadTerrain(inst.terrain); changed(); });
	el('f-x').addEventListener('change', (e) => { inst.origin[0] = snap(+e.target.value); changed(); });
	el('f-z').addEventListener('change', (e) => { inst.origin[1] = snap(+e.target.value); changed(); });
}

function renderWorldInfo() {
	const b = worldBounds();
	el('world-info').textContent = `${instances().length} terrain${instances().length === 1 ? '' : 's'} · spans ${((b.x1 - b.x0) / 1000).toFixed(1)} × ${((b.z1 - b.z0) / 1000).toFixed(1)} km` +
		(state.world.data.ocean ? ` · ocean ${state.world.data.ocean}` : '');
	el('save').disabled = !dirty();
	el('revert').disabled = !dirty();
	if (dirty()) setSaveState('Unsaved changes.');
}

function changed() {
	renderInstances();
	renderWorldInfo();
	renderSelected();
	draw();
}

function select(id) {
	state.selected = id;
	renderInstances();
	renderSelected();
	draw();
}

// ---------------------------------------------------------------------------------------------- actions

function uniqueInstanceId(base) {
	let i = 2, id = base;
	while (instances().some((x) => x.id === id)) id = `${base}_${i++}`;
	return id;
}

function addCopy() {
	const inst = selectedInstance();
	if (!inst) return;
	const b = worldBounds();
	const t = state.terrains[inst.terrain];
	const snap = (v) => Math.ceil(v / t.spacing) * t.spacing;
	const copy = { id: uniqueInstanceId(inst.id + '_copy'), label: (inst.label || inst.id) + ' copy', terrain: inst.terrain, origin: [snap(b.x1 + COPY_GAP), inst.origin[1]] };
	instances().push(copy);
	state.selected = copy.id;
	changed();
	fitWorld();
}

function removeInstance() {
	const inst = selectedInstance();
	if (!inst || !confirm(`Remove "${inst.label || inst.id}" from the world? Its dataset (${inst.terrain}) stays.`)) return;
	state.world.data.terrains = instances().filter((x) => x !== inst);
	state.selected = null;
	changed();
}

async function toBase64(bytes) {
	const blob = new Blob([bytes]);
	const url = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
	return url.slice(url.indexOf(',') + 1);
}

async function postAsset(path, bytes) {
	await postContent('/api/content/asset', { path, base64: await toBase64(bytes) });
}

const basePathFor = (path) => path.replace(/^data\//, 'resources/');
const withName = (path, name) => path.replace(/[^/]+(\.[a-z0-9]+)$/i, `${name}$1`);
const meta = (urn, from) => ({ ...(from || {}), $schema: urn, lineage: { author: 'Oskar Åsbrink', createdAt: now() }, status: 'DRAFT' });

/**
 * The selected instance gets a dataset of its own: its height grid and ground map (runtime files and the terrain
 * tool's base layers) and its heights, roads and areas documents are copied under the new key; road nodes, surfaces and
 * sites come along unchanged (they are in the terrain's local frame).
 */
async function duplicateData() {
	const inst = selectedInstance();
	if (!inst) return;
	const src = state.terrains[inst.terrain];
	const key = (prompt('Name of the new terrain dataset (its files and documents are named after it):', `${inst.id}`) || '').trim();
	if (!key) return;
	if (!/^[a-z0-9_]+$/.test(key)) { alert('Use lower-case letters, digits and underscores.'); return; }
	const ids = { terrain: `terrain_${key}`, heights: `terrain_heights_${key}`, roads: `terrain_roads_${key}`, areas: `terrain_areas_${key}`, heightsFile: `heights_${key}`, groundFile: `terrainmap_${key}` };
	await loadIndex();
	for (const id of [ids.terrain, ids.heights, ids.roads, ids.areas, ids.heightsFile, ids.groundFile]) {
		if (filePath(id)) { alert(`"${id}" exists already; choose another name.`); return; }
	}
	try {
		const h = src.heightsDoc.data;
		const heightsPath = filePath(h.heights), groundPath = filePath(src.doc.data.ground);
		const files = [
			[heightsPath, withName(heightsPath, ids.heightsFile)],
			[basePathFor(heightsPath), withName(basePathFor(heightsPath), ids.heightsFile)],
			[groundPath, withName(groundPath, ids.groundFile)],
			[basePathFor(groundPath), withName(basePathFor(groundPath), ids.groundFile)],
		];
		for (const [from, to] of files) {
			setSaveState(`Copying ${from} …`);
			const res = await fetch('/' + from, { cache: 'no-store' });
			if (!res.ok) { if (from.startsWith('resources/')) continue; throw new Error(`${from}: ${res.status}`); }
			await postAsset(to, new Uint8Array(await res.arrayBuffer()));
		}
		const dir = (id) => docPath(id).replace(/[^/]+$/, '');
		const writes = [
			{ path: `${dir(h.id)}${ids.heights}.json`, doc: { _meta: meta('urn:skrot:world:TerrainHeights'), data: { ...h, id: ids.heights, heights: ids.heightsFile } } },
			{ path: `${dir(src.doc.data.id)}${ids.terrain}.json`, doc: { _meta: meta('urn:skrot:world:Terrain'), data: {
				id: ids.terrain, label: `${src.doc.data.label || src.doc.data.id} (${key})`, heights: ids.heights, ground: ids.groundFile,
				...(src.roadsDoc ? { roads: ids.roads } : {}), ...(src.areasDoc ? { areas: ids.areas } : {}) } } },
		];
		if (src.roadsDoc) {
			writes.push({ path: `${dir(src.roadsDoc.data.id)}${ids.roads}.json`, doc: { _meta: meta('urn:skrot:world:TerrainRoads'), data: {
				...structuredClone(src.roadsDoc.data), id: ids.roads, heights: ids.heights, ground: ids.groundFile } } });
		}
		if (src.areasDoc) {
			writes.push({ path: `${dir(src.areasDoc.data.id)}${ids.areas}.json`, doc: { _meta: meta('urn:skrot:world:TerrainAreas'), data: { ...structuredClone(src.areasDoc.data), id: ids.areas } } });
		}
		setSaveState('Writing the dataset documents …');
		await writeContent({ writes });
		inst.terrain = ids.terrain;
		// The new documents are indexed by the server on its own; read them straight from their paths meanwhile.
		state.terrains[ids.terrain] = { ...src, doc: writes[1].doc, heightsDoc: writes[0].doc, roadsDoc: src.roadsDoc ? writes[2].doc : null,
			areasDoc: src.areasDoc ? writes[writes.length - 1].doc : null };
		setSaveState(`Dataset ${ids.terrain} written. Save the world to keep the instance on it.`, '');
		changed();
	} catch (e) {
		setSaveState(`Duplicate failed: ${e.message}`, 'error');
	}
}

async function save() {
	if (!dirty()) return;
	try {
		// Refuse to overwrite a world document changed on disk since it was loaded (another tab or tool).
		const disk = (await (await fetch('/' + docPath(state.worldId), { cache: 'no-store' })).json());
		if (JSON.stringify(disk) !== state.loadedJson) throw new Error('the world document changed on disk since it was loaded; Revert first');
		await writeContent({ writes: [{ path: docPath(state.worldId), doc: state.world }] });
		state.loadedJson = JSON.stringify(state.world);
		setSaveState(`Saved ${docPath(state.worldId)}.`);
		renderWorldInfo();
	} catch (e) {
		setSaveState(`Save failed: ${e.message}`, 'error');
	}
}

async function loadWorld(id, keepView = false) {
	setLoadState(`Loading ${id} …`);
	const env = await fetchDoc(id);
	state.worldId = id;
	state.world = env.doc;
	state.loadedJson = JSON.stringify(env.doc);
	if (!keepView || !selectedInstance()) state.selected = instances()[0] ? instances()[0].id : null;
	for (const inst of instances()) {
		setLoadState(`Loading ${inst.terrain} …`);
		await loadTerrain(inst.terrain);
	}
	setLoadState('Ready');
	setSaveState('');
	changed();
	if (!keepView) fitWorld();
}

// ---------------------------------------------------------------------------------------------- following the files

const filesOf = (t) => [t.doc.data.id, t.heightsDoc.data.id, t.heightsDoc.data.heights, t.roadsDoc?.data.id, t.areasDoc?.data.id, ...t.sites.map((s) => s.id)].filter(Boolean);

/** The worlds and terrains changed on disk: shown at once, with the selection and the view as they are. */
async function follow(change) {
	if (!state.worldId) return;
	if (change.any((id) => id.startsWith('world_'))) await listWorlds();
	if (change.removed.has(state.worldId)) return; // what is shown can still be saved
	const shown = new Set();
	for (const [id, t] of Object.entries(state.terrains)) {
		const files = filesOf(t).filter(change.has);
		if (!files.length) continue;
		files.forEach((file) => shown.add(file));
		if (change.has(t.heightsDoc.data.id) || change.has(t.heightsDoc.data.heights)) delete reliefCache[t.heightsDoc.data.id];
		delete state.terrains[id];
	}
	const reload = async () => {
		await loadWorld(state.worldId, true);
		tellUpdated(new Set([state.worldId]));
	};
	if (change.has(state.worldId) && !dirty()) {
		shown.add(state.worldId);
		await loadWorld(state.worldId, true);
	} else if (change.has(state.worldId) && JSON.stringify((await fetchDoc(state.worldId)).doc) !== state.loadedJson) {
		askConflict({ ids: [state.worldId], take: reload, keep: async () => { state.loadedJson = JSON.stringify((await fetchDoc(state.worldId)).doc); changed(); } });
	}
	for (const inst of instances()) await loadTerrain(inst.terrain); // those that changed
	if (shown.size) changed();
	tellUpdated(shown);
}

/** World documents: ids world_* whose schema is world:World (legacy world_* configs are something else). */
async function listWorlds() {
	const worlds = [];
	for (const id of await listDocIds((id) => id.startsWith('world_'))) {
		try { if ((await fetchDoc(id)).doc._meta.$schema === 'urn:skrot:world:World') worlds.push(id); } catch (e) { /* not a document */ }
	}
	el('world').innerHTML = worlds.map((w) => `<option>${w}</option>`).join('');
	if (state.worldId) el('world').value = state.worldId;
	return worlds;
}

function fitWorld() {
	const b = worldBounds();
	const r = canvas.getBoundingClientRect();
	// Fit the part of the map not covered by the sidebar.
	const left = Math.max(0, el('sidebar').getBoundingClientRect().right - r.left);
	const width = Math.max(100, r.width - left);
	state.view.mpp = Math.max((b.x1 - b.x0) / (width * 0.85), (b.z1 - b.z0) / (r.height * 0.85), 1);
	state.view.cx = (b.x0 + b.x1) / 2 - (left + width / 2 - r.width / 2) * state.view.mpp;
	state.view.cz = (b.z0 + b.z1) / 2;
	draw();
}

// ---------------------------------------------------------------------------------------------- map interaction

function hitInstance(sx, sy) {
	const [x, z] = toWorld(sx, sy);
	const list = instances();
	for (let i = list.length - 1; i >= 0; i--) {
		const r = rectOf(list[i]);
		if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return list[i];
	}
	return null;
}

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
	canvas.setPointerCapture(e.pointerId);
	const r = canvas.getBoundingClientRect();
	const sx = e.clientX - r.left, sy = e.clientY - r.top;
	const inst = hitInstance(sx, sy);
	if (inst) select(inst.id);
	drag = { sx: e.clientX, sy: e.clientY, inst, origin: inst ? inst.origin.slice() : null, cx: state.view.cx, cz: state.view.cz, moved: false };
	canvas.classList.add('dragging');
});
canvas.addEventListener('pointermove', (e) => {
	const r = canvas.getBoundingClientRect();
	const [x, z] = toWorld(e.clientX - r.left, e.clientY - r.top);
	el('cursor-info').textContent = `Cursor: x ${Math.round(x)} m, z ${Math.round(z)} m`;
	if (!drag) return;
	const dx = (e.clientX - drag.sx) * state.view.mpp, dz = (e.clientY - drag.sy) * state.view.mpp;
	if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3) drag.moved = true;
	if (!drag.moved) return;
	if (drag.inst) {
		const s = state.terrains[drag.inst.terrain].spacing;
		drag.inst.origin[0] = Math.round((drag.origin[0] + dx) / s) * s;
		drag.inst.origin[1] = Math.round((drag.origin[1] + dz) / s) * s;
		draw();
	} else {
		state.view.cx = drag.cx - dx;
		state.view.cz = drag.cz - dz;
		draw();
	}
});
canvas.addEventListener('pointerup', () => {
	canvas.classList.remove('dragging');
	if (drag && drag.inst && drag.moved) changed();
	drag = null;
});
canvas.addEventListener('wheel', (e) => {
	e.preventDefault();
	const r = canvas.getBoundingClientRect();
	const sx = e.clientX - r.left, sy = e.clientY - r.top;
	const [x, z] = toWorld(sx, sy);
	state.view.mpp = Math.min(2000, Math.max(0.5, state.view.mpp * Math.exp(e.deltaY * 0.0015)));
	// Keep the point under the cursor in place.
	state.view.cx = x - (sx - r.width / 2) * state.view.mpp;
	state.view.cz = z - (sy - r.height / 2) * state.view.mpp;
	draw();
}, { passive: false });

// ---------------------------------------------------------------------------------------------- boot

el('save').addEventListener('click', save);
el('revert').addEventListener('click', () => { if (!dirty() || confirm('Drop the unsaved changes?')) { state.terrains = {}; loadWorld(state.worldId); } });
el('add-copy').addEventListener('click', addCopy);
el('duplicate').addEventListener('click', duplicateData);
el('remove').addEventListener('click', removeInstance);
el('fit').addEventListener('click', fitWorld);
el('view3d-fit').addEventListener('click', () => view3d && view3d.fit(worldBounds()));
window.addEventListener('resize', resize);
window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

(async function boot() {
	try {
		await loadIndex();
		try { view3d = new WorldView3D(el('view3d-canvas')); } catch (e) { el('view3d').remove(); console.warn('3D view unavailable', e); }
		const worlds = await listWorlds();
		const select = el('world');
		select.addEventListener('change', () => {
			if (dirty() && !confirm('Drop the unsaved changes?')) { select.value = state.worldId; return; }
			state.terrains = {};
			loadWorld(select.value);
		});
		resize();
		if (worlds.length) await loadWorld(worlds.includes('world_main') ? 'world_main' : worlds[0]);
		else setLoadState('No world documents (world_*) in the content index.');
		followContent({ update: follow, isBusy: () => !!drag });
	} catch (e) {
		setLoadState(`Failed: ${e.message}`);
		console.error(e);
	}
})();
