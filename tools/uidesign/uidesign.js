// UI design tool (/uidesign): place, size and label a piece's on-screen controls and feedback widgets.
//
// Any game:Piece with a ui list loads (vehicles, the pilot, the carrier's scenario / camera rows). Its widgets open as
// in the game (PieceInput on a stand-in piece: no model, no physics), on a stage right of the sidebar that stands for
// the game window. Each widget's placement and texts are saved on the piece's own game:PieceUi entry:
//   layout  {anchor, x, y, w, h}: em (1/900 of the short screen side) from the anchored edge; HtmlElement sets it
//           inline on the widget's iframe. Without it the widget's class rule in html/css/base.css places it, which
//           this page reads from the game's stylesheet.
//   labels  {slot: text}: the template's [data-label] elements (title, ...) and button_<i> of a button row.

import { Object3D } from 'three';
import { MATH } from '../../client/js/application/MATH.js';
import { createEngine, loadContentIndex } from '../../client/js/startup/Engine.js';
import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { WIDGET_ANCHORS, applyWidgetLayout, applyWidgetStyles, clearWidgetLayout } from '../../client/js/application/ui/dom/DomUtils.js';
import { updateKeyboardFrame } from '../../client/js/application/ui/input/KeyboardState.js';
import { PieceInput } from '../../client/js/game/controls/PieceInput.js';
import { selectCalls } from '../../client/js/application/ui/dom/Selections.js';
import { fetchDoc, loadIndex } from '../shared/contentClient.js';
import { keptView, placeOf, setPlace } from '../shared/liveContent.js';
import { followGame } from '../shared/liveEngine.js';
import { checkTemplate } from '../characters/controlsCheck.js';
import { SaveBar } from '../vehicles/saveBar.js';
import { DetailsEditor } from './detailsEditor.js';
import { setCamera } from '../../client/js/3d/three/ThreeContext.js';
import { runPrerenderCallbacks } from '../../client/js/application/utils/FrameCallbacks.js';

const STATE_KEY = 'skrot.uidesign.state';
const MIN_SIZE = 10; // em

const el = (id) => document.getElementById(id);
const setLoadState = (text) => { el('load-state').textContent = text; };

const settings = { piece: '', snap: 1 };
try { Object.assign(settings, JSON.parse(localStorage.getItem(STATE_KEY) || '{}')); } catch (e) { /* defaults */ }
const saveSettings = () => { try { localStorage.setItem(STATE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };
const hashPiece = decodeURIComponent(location.hash.slice(1));
if (hashPiece) settings.piece = hashPiece;

let widgets = []; // { key, rec (the PieceUi doc), config, input, servable, problem, slots, box, defaults }
let selected = null;
let saveBar = null;
let leaving = false;

// ---------------------------------------------------------------------------------------------- the client UI layer

// Widgets only need the frame callbacks and a camera (the flight status reads its roll): no renderer here.
setCamera(new Object3D());

// Button rows call the game (load a scenario, move the camera, change the time of day): here a press only says so.
for (const call of Object.keys(selectCalls)) {
	selectCalls[call] = (select) => setLoadState(`${call} ${typeof select === 'string' ? select : JSON.stringify(select)} (not run in this tool)`);
}

// The widgets ask the piece for its inputs, controls and statuses: this one keeps the inputs the widgets set.
const inputValues = {};
const stubPiece = {
	propulsion: {},
	assetInstance: null,
	showsAllWidgets: true, // also those of an input that is off (visible_input)
	getInputState: (id) => inputValues[id] || 0,
	setInputTargetState: (id, value) => { inputValues[id] = value; },
	getControlStateValue: (id) => inputValues[id] || 0,
	getControlStateTargets: () => [],
	getStatus: () => 0,
};

/** The game's widget placement (iframe.ui_* rules of html/css/base.css), for widgets without a saved layout. */
async function loadGameWidgetCss() {
	const css = await (await fetch('/html/css/base.css', { cache: 'no-store' })).text();
	const rules = css.match(/iframe\.ui_[\w-]+\s*\{[^}]*\}/g) || [];
	const style = document.createElement('style');
	style.textContent = rules.join('\n');
	document.head.appendChild(style);
	return rules.length;
}

// ---------------------------------------------------------------------------------------------- geometry

const emPx = () => parseFloat(getComputedStyle(document.body).fontSize) || 1;
const stageSize = () => ({ w: document.body.clientWidth, h: document.body.clientHeight });

/** A frame's box in stage pixels. */
function frameRect(frame) {
	const b = frame.getBoundingClientRect(), s = document.body.getBoundingClientRect();
	return { left: b.left - s.left, top: b.top - s.top, width: b.width, height: b.height };
}

function sidesOf(anchor) {
	const [v, h] = anchor === 'center' ? ['mid', 'center'] : anchor.split('_');
	return { v, h };
}

/** The layout that puts a widget at this stage rectangle, measured from the anchor's edges (em). */
function rectToLayout(rect, anchor) {
	const em = emPx(), stage = stageSize(), { v, h } = sidesOf(anchor);
	const x = h === 'left' ? rect.left : h === 'right' ? stage.w - rect.left - rect.width : rect.left + rect.width / 2 - stage.w / 2;
	const y = v === 'top' ? rect.top : v === 'bottom' ? stage.h - rect.top - rect.height : rect.top + rect.height / 2 - stage.h / 2;
	return { anchor, x: x / em, y: y / em, w: rect.width / em, h: rect.height / em };
}

/** The anchor nearest a rectangle: the screen third its centre is in, per axis. */
function nearestAnchor(rect) {
	const stage = stageSize();
	const cx = (rect.left + rect.width / 2) / stage.w, cy = (rect.top + rect.height / 2) / stage.h;
	const v = cy < 1 / 3 ? 'top' : cy > 2 / 3 ? 'bottom' : 'mid';
	const h = cx < 1 / 3 ? 'left' : cx > 2 / 3 ? 'right' : 'center';
	return v === 'mid' && h === 'center' ? 'center' : `${v}_${h}`;
}

function snapLayout(layout) {
	const step = Number(settings.snap) || 1;
	const snap = (n) => Math.round(n / step) * step;
	return { anchor: layout.anchor, x: snap(layout.x), y: snap(layout.y), w: Math.max(MIN_SIZE, snap(layout.w)), h: Math.max(MIN_SIZE, snap(layout.h)) };
}

// ---------------------------------------------------------------------------------------------- loading a piece

async function listPieces() {
	const index = await loadIndex();
	const ids = Object.keys(index).filter((id) => !id.includes('__') && index[id].root === 'game' && index[id].folder === 'pieces' && !index[id].deleted).sort();
	const pieces = [];
	await Promise.all(ids.map(async (id) => {
		const { doc } = await fetchDoc(id);
		if (doc.data.ui && doc.data.ui.length) pieces.push({ id, label: doc.data.label || id, count: doc.data.ui.length });
	}));
	pieces.sort((a, b) => a.id.localeCompare(b.id));
	return pieces;
}

/** Text slots of a widget: its template's [data-label] elements and a button row's buttons, with their defaults. */
async function templateSlots(config) {
	const slots = [];
	try {
		const html = await (await fetch(`../html/ui/${config.html}.html`, { cache: 'no-store' })).text();
		const page = new DOMParser().parseFromString(html, 'text/html');
		const seen = new Set();
		for (const node of page.querySelectorAll('[data-label]')) {
			const slot = node.getAttribute('data-label');
			if (seen.has(slot)) continue;
			seen.add(slot);
			slots.push({ slot, def: node.textContent.trim() });
		}
	} catch (e) { /* the template check reports it */ }
	(config.selections || []).forEach((s, i) => slots.push({ slot: `button_${i}`, def: s.label || 'Label', button: i }));
	return slots;
}

async function loadPiece(pieceId) {
	const { doc } = await fetchDoc(pieceId);
	el('piece-info').textContent = `${doc.data.label || pieceId} · ${doc.data.ui.length} ui entries`;
	const loaded = [];
	for (const uiEntryId of doc.data.ui) {
		const rec = await fetchDoc(uiEntryId);
		const ui = (await fetchDoc(rec.doc.data.file)).doc.data;
		for (const itemId of ui.items) {
			const item = (await fetchDoc(itemId)).doc.data;
			const config = { ...item, id: item.entry_id };
			if (rec.doc.data.layout) config.layout = rec.doc.data.layout;
			if (rec.doc.data.labels) config.labels = rec.doc.data.labels;
			if (rec.doc.data.styles) config.styles = rec.doc.data.styles;
			const problem = await checkTemplate(config);
			const w = { key: `${uiEntryId}/${item.entry_id}`, rec, ui: rec.doc.data.file, config, servable: !problem, problem, input: null, slots: await templateSlots(config) };
			if (w.servable) w.input = new PieceInput(stubPiece, config.id, config);
			loaded.push(w);
		}
	}
	return loaded;
}

// ---------------------------------------------------------------------------------------------- editing

const layoutOf = (w) => w.rec.doc.data.layout || null;
const labelsOf = (w) => w.rec.doc.data.labels || {};
const stylesOf = (w) => w.rec.doc.data.styles || {};

/** The widget's inner styling (Details): saved on its PieceUi entry and injected into its page at once. */
function setStyles(w, styles) {
	if (styles && Object.keys(styles).length) w.rec.doc.data.styles = styles;
	else delete w.rec.doc.data.styles;
	const frame = w.input && w.input.call.getFrame();
	if (frame) applyWidgetStyles(frame.contentDocument, w.rec.doc.data.styles || null);
	saveBar.mark(w.rec);
	showList();
}

// The Details panel: the widget's inner elements and their styling. It follows the selected widget while open.
let detailsFor = null;
const details = new DetailsEditor(el('details-root'), {
	getStyles: () => (detailsFor ? stylesOf(detailsFor) : {}),
	setStyles: (styles) => { if (detailsFor) setStyles(detailsFor, styles); },
});

function openDetails(w) {
	const frame = w && w.input && w.input.call.getFrame();
	if (!frame) return;
	detailsFor = w;
	el('details').hidden = false;
	el('details-title').textContent = `Details: ${w.config.id}`;
	details.open(frame);
	el('details').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function closeDetails() {
	if (!detailsFor) return;
	details.close();
	detailsFor = null;
	el('details').hidden = true;
}

function setLayout(w, layout) {
	const frame = w.input && w.input.call.getFrame();
	if (layout) {
		w.rec.doc.data.layout = layout;
		if (frame) applyWidgetLayout(frame, layout);
	} else {
		delete w.rec.doc.data.layout;
		if (frame) clearWidgetLayout(frame);
	}
	saveBar.mark(w.rec);
	showSelected();
	showList();
}

/** The widget's placement as a layout: the saved one, else one measured from where its CSS puts it. */
function currentLayout(w, anchor) {
	const saved = layoutOf(w);
	const frame = w.input.call.getFrame();
	if (saved && (!anchor || anchor === saved.anchor)) return saved;
	const rect = frameRect(frame);
	return snapLayout(rectToLayout(rect, anchor || (saved && saved.anchor) || nearestAnchor(rect)));
}

function setLabel(w, slot, text) {
	const labels = { ...labelsOf(w) };
	const def = (w.slots.find((s) => s.slot === slot) || {}).def;
	if (text === '' || text === def) delete labels[slot];
	else labels[slot] = text;
	if (Object.keys(labels).length) w.rec.doc.data.labels = labels;
	else delete w.rec.doc.data.labels;
	applyLabelLive(w, slot, labels[slot] ?? def);
	saveBar.mark(w.rec);
	showList();
}

function applyLabelLive(w, slot, text) {
	const frame = w.input && w.input.call.getFrame();
	const doc = frame && frame.contentDocument;
	if (!doc) return;
	const s = w.slots.find((x) => x.slot === slot);
	if (s && s.button !== undefined) {
		const btn = doc.getElementById(`btn_${s.button}`);
		if (btn) btn.textContent = text;
	} else {
		for (const node of doc.querySelectorAll(`[data-label="${slot}"]`)) node.textContent = text;
	}
}

function select(w) {
	if (detailsFor && w && w !== detailsFor) openDetails(w);
	else if (!w) closeDetails();
	selected = w;
	for (const x of widgets) if (x.box) x.box.classList.toggle('selected', x === w);
	showSelected();
	showList();
}

// Dragging a box moves its widget; dragging a corner resizes it. Both keep the anchor and edit the stage rectangle.
function startDrag(e, w, corner) {
	if (e.button !== 0) return;
	e.preventDefault();
	e.stopPropagation();
	select(w);
	const frame = w.input.call.getFrame();
	const start = { x: e.clientX, y: e.clientY, rect: frameRect(frame) };
	const anchor = currentLayout(w).anchor;
	const box = w.box;
	box.setPointerCapture(e.pointerId);
	const move = (ev) => {
		const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
		const r = { ...start.rect };
		const min = MIN_SIZE * emPx();
		if (!corner) { r.left += dx; r.top += dy; }
		else {
			if (corner.includes('w')) { const nw = Math.max(min, r.width - dx); r.left += r.width - nw; r.width = nw; }
			if (corner.includes('e')) r.width = Math.max(min, r.width + dx);
			if (corner.includes('n')) { const nh = Math.max(min, r.height - dy); r.top += r.height - nh; r.height = nh; }
			if (corner.includes('s')) r.height = Math.max(min, r.height + dy);
		}
		setLayout(w, snapLayout(rectToLayout(r, anchor)));
	};
	const up = () => {
		box.removeEventListener('pointermove', move);
		box.removeEventListener('pointerup', up);
		box.removeEventListener('pointercancel', up);
	};
	box.addEventListener('pointermove', move);
	box.addEventListener('pointerup', up);
	box.addEventListener('pointercancel', up);
}

function makeBox(w) {
	const box = document.createElement('div');
	box.className = 'ud-box';
	box.innerHTML = `<div class="ud-name"></div>${['nw', 'ne', 'sw', 'se'].map((c) => `<div class="ud-handle ${c}" data-corner="${c}"></div>`).join('')}`;
	box.querySelector('.ud-name').textContent = w.config.id;
	box.addEventListener('pointerdown', (e) => startDrag(e, w, e.target.dataset.corner || null));
	document.body.appendChild(box);
	return box;
}

/** Keeps each box over its widget (CSS placement, window resizes and show animations move them). */
function updateBoxes() {
	for (const w of widgets) {
		const frame = w.input && w.input.call.getFrame();
		if (!frame || !w.input.call.isReady()) continue;
		if (!w.box) w.box = makeBox(w);
		const r = frameRect(frame);
		const s = w.box.style;
		s.left = r.left + 'px'; s.top = r.top + 'px'; s.width = r.width + 'px'; s.height = r.height + 'px';
		w.box.classList.toggle('css', !layoutOf(w));
	}
}

// ---------------------------------------------------------------------------------------------- sidebar

function showList() {
	const root = el('widgets');
	root.innerHTML = '';
	if (!widgets.length) {
		root.innerHTML = '<div class="muted small">This piece has no widgets.</div>';
		return;
	}
	for (const w of widgets) {
		const b = document.createElement('button');
		const edited = [layoutOf(w) && 'placed', Object.keys(labelsOf(w)).length && 'labels', Object.keys(stylesOf(w)).length && 'styled'].filter(Boolean).join(', ');
		b.innerHTML = `<span></span><span class="ud-tag"></span>`;
		b.firstChild.textContent = w.config.id;
		b.lastChild.textContent = w.servable ? (edited || 'CSS') : 'failed';
		b.classList.toggle('selected', w === selected);
		b.disabled = !w.servable;
		b.addEventListener('click', () => select(w));
		root.appendChild(b);
		if (!w.servable) {
			const p = document.createElement('div');
			p.className = 'ud-failed';
			p.textContent = w.problem;
			root.appendChild(p);
		}
	}
}

function showSelected() {
	const section = el('selected');
	const w = selected;
	section.hidden = !w;
	if (!w || !w.input.call.getFrame()) return;
	el('sel-title').textContent = w.config.id;
	const layout = currentLayout(w);
	el('sel-info').textContent = `${w.config.ui} · ui/${w.config.html} · class ${w.config.class} · saved on ${w.rec.id}` +
		(layoutOf(w) ? '' : ' · placed by CSS until edited') + (w.ui ? ` · widget doc ${w.ui}` : '');
	el('sel-anchor').value = layout.anchor;
	for (const k of ['x', 'y', 'w', 'h']) {
		const input = el(`sel-${k}`);
		if (document.activeElement !== input) input.value = Math.round(layout[k] * 10) / 10;
	}
	el('sel-reset-layout').disabled = !layoutOf(w);
	const labelsRoot = el('sel-labels');
	if (labelsRoot.dataset.widget !== w.key) {
		labelsRoot.dataset.widget = w.key;
		labelsRoot.innerHTML = w.slots.length ? '' : '<div class="muted small">No text slots in this widget.</div>';
		for (const s of w.slots) {
			const row = document.createElement('label');
			row.innerHTML = '<span></span><input type="text">';
			row.firstChild.textContent = s.slot;
			const input = row.lastChild;
			input.placeholder = s.def;
			input.value = labelsOf(w)[s.slot] ?? '';
			input.addEventListener('input', () => setLabel(w, s.slot, input.value));
			labelsRoot.appendChild(row);
		}
	}
	el('sel-reset-labels').disabled = !Object.keys(labelsOf(w)).length;
}

function showPieces(pieces) {
	const pieceSelect = el('piece');
	pieceSelect.replaceChildren(...pieces.map((p) => new Option(`${p.id.replace(/^controllable_|^piece_/, '')} (${p.count})`, p.id)));
	if (!pieces.some((p) => p.id === settings.piece)) settings.piece = (pieces.find((p) => p.id === 'controllable_f14') || pieces[0] || {}).id || '';
	pieceSelect.value = settings.piece;
}

/** What the page shows, over a new start. */
const keepView = () => ({ selected: selected && selected.key, details: !!detailsFor, sidebar: placeOf(el('sidebar')) });

/** Selects what was selected once its widget has opened. */
function restoreView({ selected: key, details: open, sidebar }) {
	const w = widgets.find((x) => x.key === key);
	if (w && w.servable) {
		if (!w.input.call.getFrame() || !w.input.call.isReady()) {
			setTimeout(restoreView, 100, { selected: key, details: open, sidebar });
			return;
		}
		select(w);
		if (open) openDetails(w);
	}
	setPlace(el('sidebar'), sidebar);
}

async function followList(change) {
	if (change.any((id) => /^(controllable|piece)_/.test(id))) showPieces(await listPieces());
}

/** The documents the widgets were opened with. */
const widgetDocs = () => new Set([settings.piece, ...widgets.flatMap((w) => [w.rec.id, w.ui, `${w.ui}__${w.config.id.toLowerCase()}`])]);

function buildSidebar(pieces) {
	const pieceSelect = el('piece');
	showPieces(pieces);
	// Widgets keep listeners and pooled elements: a new piece starts a fresh page.
	pieceSelect.addEventListener('change', () => {
		if (saveBar && saveBar.hasUnsavedChanges() && !confirm('Discard the unsaved changes?')) {
			pieceSelect.value = settings.piece;
			return;
		}
		leaving = true;
		settings.piece = pieceSelect.value;
		saveSettings();
		location.hash = encodeURIComponent(pieceSelect.value);
		location.reload();
	});

	el('snap').value = String(settings.snap);
	el('snap').addEventListener('change', () => { settings.snap = Number(el('snap').value); saveSettings(); });

	el('try').addEventListener('change', () => {
		document.body.classList.toggle('ud-trying', el('try').checked);
		if (el('try').checked) select(null);
	});

	for (const a of WIDGET_ANCHORS) el('sel-anchor').add(new Option(a.replace('_', ' '), a));
	el('sel-anchor').addEventListener('change', () => { if (selected) setLayout(selected, currentLayout(selected, el('sel-anchor').value)); });
	for (const k of ['x', 'y', 'w', 'h']) {
		el(`sel-${k}`).addEventListener('change', () => {
			if (!selected) return;
			const layout = { ...currentLayout(selected) };
			const v = Number(el(`sel-${k}`).value);
			if (!Number.isFinite(v)) return;
			layout[k] = (k === 'w' || k === 'h') ? Math.max(MIN_SIZE, v) : v;
			setLayout(selected, layout);
		});
	}
	el('sel-reset-layout').addEventListener('click', () => { if (selected) setLayout(selected, null); });
	el('sel-details').addEventListener('click', () => { if (selected) openDetails(selected); });
	el('details-close').addEventListener('click', closeDetails);
	el('sel-reset-labels').addEventListener('click', () => {
		const w = selected;
		if (!w) return;
		delete w.rec.doc.data.labels;
		for (const s of w.slots) applyLabelLive(w, s.slot, s.def);
		el('sel-labels').dataset.widget = '';
		saveBar.mark(w.rec);
		showSelected();
		showList();
	});

	// Arrow keys nudge the selected widget (shift: 10 em), unless a sidebar field has the focus.
	document.addEventListener('keydown', (e) => {
		if (!selected || el('try').checked || e.target.closest('input, select, textarea')) return;
		const step = e.shiftKey ? 10 : 1;
		const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
		if (!d) return;
		e.preventDefault();
		const layout = { ...currentLayout(selected) };
		const { v, h } = sidesOf(layout.anchor);
		layout.x += h === 'right' ? -d[0] : d[0];
		layout.y += v === 'bottom' ? -d[1] : d[1];
		setLayout(selected, layout);
	});

	saveBar = new SaveBar(el('save'), async () => { leaving = true; location.reload(); });
}

function showStageInfo() {
	const s = stageSize();
	el('stage-info').textContent = `Screen ${s.w} × ${s.h} px · 1 em = ${emPx().toFixed(2)} px (${Math.round(s.w / emPx())} × ${Math.round(s.h / emPx())} em)`;
}

// ---------------------------------------------------------------------------------------------- loop and start

function startLoop() {
	const frame = getFrame();
	let last = performance.now();
	function tick(now) {
		requestAnimationFrame(tick);
		frame.tpf = MATH.clamp((now - last) / 1000, 0, 0.1);
		last = now;
		frame.frame++;
		frame.avgTpf = frame.tpf;
		frame.elapsedTime = (frame.elapsedTime || 0) + frame.tpf;
		frame.systemTime += frame.tpf;
		frame.gameTime = frame.systemTime;
		updateKeyboardFrame(frame.frame);
		for (const w of widgets) if (w.input) w.input.call.update();
		runPrerenderCallbacks(frame.tpf);
		updateBoxes();
		if (frame.frame % 30 === 0) showStageInfo();
		if (selected && frame.frame % 10 === 0) showSelected();
	}
	requestAnimationFrame(tick);
}

function failed(what) {
	return (e) => {
		console.error(e);
		setLoadState(`Could not load ${what}: ${e.message}`);
	};
}

createEngine({ renderer: false });

setLoadState('Loading content index…');
loadContentIndex(async () => {
	try {
		const rules = await loadGameWidgetCss();
		const pieces = await listPieces();
		buildSidebar(pieces);
		if (!settings.piece) { setLoadState('No piece has a ui list.'); return; }
		setLoadState(`Loading ${settings.piece}…`);
		widgets = await loadPiece(settings.piece);
		showList();
		startLoop();
		const broken = widgets.filter((w) => !w.servable).length;
		const kept = keptView();
		if (kept) restoreView(kept);
		// Widgets open once: a change to them shows after a new start, which keeps the selection.
		followGame({
			update: followList, view: keepView,
			restartsFor: (change) => [...widgetDocs()].filter(change.has),
			unsaved: () => saveBar.hasUnsavedChanges(),
		});
		setLoadState(`${widgets.length} widgets${broken ? `, ${broken} failed` : ''} · ${rules} CSS placements from base.css`);
	} catch (e) {
		failed(settings.piece || 'the pieces')(e);
	}
});

window.addEventListener('beforeunload', (e) => {
	if (!leaving && saveBar && saveBar.hasUnsavedChanges()) {
		e.preventDefault();
		e.returnValue = '';
	}
});

// For the browser console and automated checks.
window.uiDesign = {
	settings,
	get widgets() { return widgets; },
	get selected() { return selected; },
	select: (id) => select(widgets.find((w) => w.config.id === id) || null),
	inputValues,
};
