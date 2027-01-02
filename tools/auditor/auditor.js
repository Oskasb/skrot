// Content auditor page. Drives the stepped audit session on the server (tools/launcher/routes.js)
// and renders its snapshot: stage progress, schema and data file reports, failures and the trace.

import { parentIdOf } from '/client/js/data_pipeline/ContentEnvelope.js';
import { followContent, tellUpdated } from '/tools/shared/liveContent.js';

const $ = (sel) => document.querySelector(sel);

const SCHEMA_GROUPS = ['meta', 'enums', 'fragments', 'roots'];
const GROUP_TITLES = { meta: 'Meta', enums: 'Enums', fragments: 'Fragments', roots: 'Roots' };
const TOOLBAR = {
	schemas: [
		{ label: 'Index', stages: ['schemas-index'] },
		...SCHEMA_GROUPS.map((g) => ({ label: GROUP_TITLES[g], stages: [`schemas-add-${g}`, `schemas-validate-${g}`] })),
	],
	data: [
		{ label: 'Index', stages: ['content-index'] },
		{ label: 'Validate', stages: ['content-validate'] },
		{ label: 'Refs', stages: ['content-refs'] },
	],
};
const SCHEMA_CHECKS = ['index', 'add', 'refs', 'defs', 'valid'];
const FILE_CHECKS = ['schema', 'meta', 'id', 'valid', 'refs'];

const ui = { snap: null, busy: false, traceId: null, expanded: new Set(['schemas-indexed', 'schemas-meta', 'schemas-enums', 'schemas-fragments', 'schemas-roots']) };

// --- DOM helpers -----------------------------------------------------------------------

function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === undefined || v === null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : v);
	}
	for (const c of children.flat(Infinity)) if (c != null && c !== false) node.append(c);
	return node;
}

const stateClass = (pass) => (pass === true ? 'status-pass' : pass === false ? 'status-fail' : 'status-neutral');

/** A per-item check box: green pass, red fail, grey not applicable / not run yet. Tooltip carries the detail. */
function checkBox(label, check) {
	return el('div', { class: `status-box ${stateClass(check?.pass)}`, title: check?.info || '' }, label);
}

/**
 * An aggregate box: passed/total with a progress bar, as in the Mimir section headers.
 * Red only once a check has actually failed; grey while checks are still pending or not applicable.
 */
function countBox(label, { passed, failed, total }, title) {
	const pass = failed > 0 ? false : total > 0 && passed === total ? true : null;
	const pct = total ? Math.round((passed / total) * 100) : 0;
	return el('div', { class: `status-box ${stateClass(pass)}`, title: title || `${passed} of ${total} pass` },
		label,
		el('div', { class: 'subcount', text: `${passed}/${total}` }),
		el('div', { class: 'status-progress' }, el('div', { class: 'status-progress__bar', style: `width:${pct}%` })));
}

/** A collapsible sub-section whose open state survives re-renders. */
function collapsible(id, headerChildren, bodyFactory, { top = false } = {}) {
	const open = ui.expanded.has(id);
	const body = el('div', { hidden: !open });
	if (open) body.append(bodyFactory());
	const toggle = el('button', {
		class: 'collapse-toggle',
		type: 'button',
		'aria-expanded': String(open),
		text: open ? '▼' : '▶',
		onclick: () => {
			if (ui.expanded.has(id)) ui.expanded.delete(id);
			else ui.expanded.add(id);
			render();
		},
	});
	return el('div', { class: 'schema-list__section' },
		el('div', { class: `schema-list__header${top ? ' schema-list__header--top' : ''}` }, toggle, ...headerChildren),
		body);
}

const tally = (items, pick) => ({
	passed: items.filter((i) => pick(i)?.pass === true).length,
	failed: items.filter((i) => pick(i)?.pass === false).length,
	total: items.length,
});

// --- API --------------------------------------------------------------------------------

async function api(method, url) {
	const res = await fetch(url, { method, cache: 'no-store' });
	const body = await res.json();
	if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
	return body;
}

async function act(fn) {
	if (ui.busy) return;
	ui.busy = true;
	setBusy(true);
	try {
		await fn();
	} catch (e) {
		const box = $('#state-controls');
		box.className = 'status-box status-fail';
		box.textContent = 'error';
		box.title = e.message;
		console.error(e);
	} finally {
		ui.busy = false;
		setBusy(false);
	}
}

function setBusy(busy) {
	for (const b of document.querySelectorAll('.toolbar-btn')) b.disabled = busy || (ui.snap?.finished && b.dataset.run !== 'reset');
	const box = $('#state-controls');
	if (busy) {
		box.className = 'status-box status-neutral';
		box.textContent = 'active';
	} else if (box.textContent === 'active') {
		box.className = `status-box ${ui.snap?.finished ? stateClass(ui.snap.ok) : 'status-neutral'}`;
		box.textContent = ui.snap?.finished ? 'done' : 'ready';
		box.title = '';
	}
}

const load = (snap) => { ui.snap = snap; render(); };
const step = () => act(async () => load(await api('POST', `/api/audit/step${$('#chk-batch').checked ? '?batch=1' : ''}`)));
const runThrough = (stageId) => act(async () => load(await api('POST', `/api/audit/run?through=${encodeURIComponent(stageId)}`)));
const reset = () => act(async () => load(await api('POST', '/api/audit/reset')));
const auto = () => act(async () => {
	// One stage per request so the progress is visible while it runs.
	let snap = ui.snap;
	while (!snap.finished) {
		snap = await api('POST', '/api/audit/step?batch=1');
		load(snap);
	}
});

// --- Rendering ------------------------------------------------------------------------------

function render() {
	const snap = ui.snap;
	if (!snap) return;
	renderToolbar(snap);
	renderPhase(snap);
	renderSchemas(snap);
	renderData(snap);
	renderDepTrace(snap);
	renderFailures(snap);
	renderTrace(snap);
	setBusy(ui.busy);
}

function renderToolbar(snap) {
	const byId = new Map(snap.stages.map((s) => [s.id, s]));
	for (const section of ['schemas', 'data']) {
		const container = $(`#toolbar-${section}`);
		container.replaceChildren(...TOOLBAR[section].map((btn) => {
			const stages = btn.stages.map((id) => byId.get(id));
			const total = stages.reduce((n, s) => n + (s.total ?? 0), 0);
			const done = stages.reduce((n, s) => n + s.done, 0);
			const complete = stages.every((s) => s.status === 'pass' || s.status === 'fail');
			const failed = stages.some((s) => s.status === 'fail');
			const pct = complete ? 100 : total ? Math.round((done / total) * 100) : 0;
			const active = stages.some((s) => s.id === snap.current?.id);
			return el('button', {
				class: 'toolbar-btn',
				type: 'button',
				'data-active': String(active),
				title: `${stages.map((s) => `${s.label}: ${s.done}/${s.total ?? '?'} (${s.status})`).join('\n')}\nClick to run through ${stages.at(-1).label}`,
				onclick: () => runThrough(btn.stages.at(-1)),
			}, btn.label, el('div', { class: 'progress_container' },
				el('div', { class: 'progress_bar', 'data-state': complete ? (failed ? 'fail' : 'pass') : null, style: `width:${pct}%` })));
		}));

		const sectionStages = snap.stages.filter((s) => s.section === (section === 'data' ? 'content' : 'schemas'));
		const box = $(`#state-${section}`);
		const allDone = sectionStages.every((s) => s.status === 'pass' || s.status === 'fail');
		const anyFail = sectionStages.some((s) => s.status === 'fail');
		const current = sectionStages.find((s) => s.id === snap.current?.id);
		if (allDone) {
			box.className = `status-box ${anyFail ? 'status-fail' : 'status-pass'}`;
			box.textContent = anyFail ? 'issues' : 'ready';
		} else {
			box.className = 'status-box status-neutral';
			box.textContent = current ? current.label.split(' ')[0] + ' ' + (current.group || current.label.split(' ')[1] || '') : 'idle';
		}
	}
}

function renderPhase(snap) {
	const phase = $('#phase-indicator');
	phase.classList.remove('pass', 'fail');
	if (snap.finished) {
		phase.classList.add(snap.ok ? 'pass' : 'fail');
		phase.querySelector('.phase-indicator__label').textContent = 'Complete:';
		phase.querySelector('.phase-indicator__counts').textContent = `${snap.summary.errors} error(s), ${snap.summary.warnings} warning(s)`;
	} else {
		const c = snap.current;
		phase.querySelector('.phase-indicator__label').textContent = `${c.label}:`;
		phase.querySelector('.phase-indicator__counts').textContent = `${c.done}/${c.total ?? '?'}`;
	}
}

function renderSchemas(snap) {
	const schemas = snap.schemas;
	$('#schemas-top-status').replaceChildren(countBox('valid', tally(schemas, (s) => s.checks.valid)));
	const list = $('#schema-lists');
	if (schemas.length === 0) {
		list.replaceChildren(el('div', { class: 'empty-note', text: 'Step or run Index to discover the schemas under data/schemas/.' }));
		return;
	}
	const unclassified = schemas.filter((s) => !s.group);
	const sections = SCHEMA_GROUPS.map((g) => {
		const items = schemas.filter((s) => s.group === g);
		return collapsible(`schemas-${g}`, [
			el('h3', { text: GROUP_TITLES[g] }),
			el('span', { class: 'muted', text: `${items.length} schema${items.length === 1 ? '' : 's'}` }),
			el('div', { class: 'header-right' },
				countBox('refs', tally(items, (s) => s.checks.refs)),
				countBox('defs', tally(items, (s) => s.checks.defs)),
				countBox('valid', tally(items, (s) => s.checks.valid))),
		], () => items.length ? el('ul', { class: 'audit-items' }, items.map((s) => schemaItem(s, snap))) : el('div', { class: 'empty-note', text: 'No schemas in this group.' }));
	});
	if (unclassified.length) {
		sections.unshift(collapsible('schemas-indexed', [el('h3', { text: 'Indexed (not yet classified)' }), el('span', { class: 'muted', text: String(unclassified.length) })],
			() => el('ul', { class: 'audit-items' }, unclassified.map((s) => schemaItem(s, snap)))));
	}
	list.replaceChildren(...sections);
}

function issuesFor(snap, file) {
	if (!ui.issueIndex || ui.issueIndexFor !== snap) {
		ui.issueIndex = new Map();
		ui.issueIndexFor = snap;
		for (const i of snap.issues) {
			if (!ui.issueIndex.has(i.file)) ui.issueIndex.set(i.file, []);
			ui.issueIndex.get(i.file).push(i);
		}
	}
	return ui.issueIndex.get(file) || [];
}

function schemaItem(s, snap) {
	const issues = issuesFor(snap, s.file);
	return el('li', { class: `audit-item${issues.some((i) => i.severity === 'error') ? ' audit-item--has-issues' : ''}` },
		el('div', { class: 'file-info' },
			el('h4', { text: s.urn }),
			el('span', { class: 'file-path', text: s.file }),
			issues.length ? el('ul', { class: 'item-issues' }, issues.map((i) => el('li', { text: `[${i.code}] ${i.message}` }))) : null),
		el('div', { class: 'status-indicators' }, SCHEMA_CHECKS.map((c) => checkBox(c, s.checks[c]))));
}

const UNTYPED_URN = 'urn:skrot:shared:Untyped';
const shortUrn = (urn) => (urn === UNTYPED_URN ? 'untyped' : urn.replace('urn:skrot:', ''));

function renderData(snap) {
	const files = snap.files;
	const typed = files.filter((f) => f.typed);
	$('#data-top-status').replaceChildren(
		countBox('typed', { passed: typed.length, failed: 0, total: files.length }, `${typed.length} of ${files.length} files have a schema for their content type (the rest are on ${UNTYPED_URN})`),
		countBox('valid', tally(files, (f) => f.checks.valid)),
		countBox('ids', tally(files, (f) => f.checks.id), 'data.id present, equal to the file name and unique'),
		countBox('refs', tally(files, (f) => f.checks.refs)));
	const list = $('#data-file-lists');
	if (files.length === 0) {
		list.replaceChildren(el('div', { class: 'empty-note', text: 'Data files are indexed after the schema stages. Step, or click Data → Index.' }));
		return;
	}
	// Mimir-style: sections per root schema URN (the schema of top-level documents), grouped by URN category.
	// Entry documents are not listed on their own: they open as a tree under the document that lists them.
	const tree = documentTree(snap);
	const byUrn = new Map();
	for (const root of tree.roots) {
		const urn = root.schema || '(not indexed)';
		if (!byUrn.has(urn)) byUrn.set(urn, []);
		byUrn.get(urn).push(root);
	}
	const byCategory = new Map();
	for (const urn of [...byUrn.keys()].sort()) {
		const cat = urn.startsWith('urn:skrot:') ? urn.slice('urn:skrot:'.length).split(':').slice(0, -1).join(':') || '(root)' : urn;
		if (!byCategory.has(cat)) byCategory.set(cat, []);
		byCategory.get(cat).push(urn);
	}
	const statusBoxes = (docs) => [
		countBox('valid', tally(docs, (f) => f.checks.valid)),
		countBox('ids', tally(docs, (f) => f.checks.id)),
		countBox('refs', tally(docs, (f) => f.checks.refs)),
	];
	list.replaceChildren(...[...byCategory].map(([cat, urns]) => {
		const catRoots = urns.flatMap((u) => byUrn.get(u));
		const catAll = catRoots.flatMap((r) => [r, ...tree.descendants(r)]);
		return collapsible(`data-cat-${cat}`, [
			el('h3', { class: 'mono', text: cat }),
			el('span', { class: 'muted', text: `${urns.length} schema${urns.length === 1 ? '' : 's'} · ${catRoots.length} files · ${catAll.length - catRoots.length} entries` }),
			el('div', { class: 'header-right' }, statusBoxes(catAll)),
		], () => el('div', { class: 'urn-sections' }, urns.map((urn) => {
			const roots = byUrn.get(urn);
			const all = roots.flatMap((r) => [r, ...tree.descendants(r)]);
			const entryTypes = [...new Set(all.filter((d) => !roots.includes(d)).map((d) => shortUrn(d.schema || '')))];
			return collapsible(`data-urn-${urn}`, [
				el('h3', { class: 'mono', text: shortUrn(urn) }),
				el('span', { class: 'muted', title: entryTypes.length ? `Entry types: ${entryTypes.join(', ')}` : '', text: `${roots.length} file${roots.length === 1 ? '' : 's'}${all.length > roots.length ? ` · ${all.length - roots.length} entries (${entryTypes.length} type${entryTypes.length === 1 ? '' : 's'})` : ''}` }),
				el('div', { class: 'header-right' }, statusBoxes(all)),
			], () => el('ul', { class: 'audit-items' }, roots.map((f) => fileItem(f, snap, tree))));
		})));
	}));
}

/**
 * Documents as a tree: top-level documents, and each document's entry documents in the order its lists hold them.
 * An entry whose parent does not exist is shown as a top-level document (the audit reports it).
 */
function documentTree(snap) {
	if (ui.treeFor === snap) return ui.tree;
	const byId = new Map(snap.files.filter((f) => f.id).map((f) => [f.id, f]));
	const children = new Map();
	const roots = [];
	for (const f of snap.files) {
		const parentId = f.id ? parentIdOf(f.id) : null;
		if (parentId && byId.has(parentId)) {
			if (!children.has(parentId)) children.set(parentId, []);
			children.get(parentId).push(f);
		} else roots.push(f);
	}
	for (const [parentId, list] of children) {
		const order = new Map((byId.get(parentId).dependsOn || []).map((d, i) => [d.id, i]));
		list.sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9) || a.id.localeCompare(b.id));
	}
	const childrenOf = (f) => (f.id && children.get(f.id)) || [];
	const descendants = (f) => childrenOf(f).flatMap((c) => [c, ...descendants(c)]);
	ui.treeFor = snap;
	ui.tree = { roots, childrenOf, descendants };
	return ui.tree;
}

/** A clickable data.id that opens it in the Dependency Trace. */
function idChip(id, extra = {}) {
	return el('button', { type: 'button', class: `id-chip${extra.missing ? ' id-chip--missing' : ''}${extra.implied ? ' id-chip--implied' : ''}`, title: extra.title || `Trace ${id}`, onclick: () => traceId(id) }, id);
}

function uniqueIds(list) {
	return [...new Map(list.map((d) => [d.id, d])).values()];
}

function fileItem(f, snap, tree) {
	const issues = issuesFor(snap, f.file);
	const entries = tree ? tree.childrenOf(f) : [];
	const entryIds = new Set(entries.map((e) => e.id));
	// Entries are shown in the tree below; list only the other documents this one depends on.
	const deps = uniqueIds((f.dependsOn || []).filter((d) => !entryIds.has(d.id)));
	const users = uniqueIds(f.usedBy || []);
	const key = `doc-${f.id || f.file}`;
	const open = ui.expanded.has(key);
	const subtree = tree ? tree.descendants(f) : [];
	const entryFailures = subtree.filter((d) => FILE_CHECKS.some((c) => d.checks[c]?.pass === false)).length;
	const item = el('li', { class: `audit-item-wrap${entries.length ? ' has-entries' : ''}` },
		el('div', { class: `audit-item${issues.some((i) => i.severity === 'error') ? ' audit-item--has-issues' : ''}` },
			entries.length ? el('button', {
				class: 'collapse-toggle entry-toggle',
				type: 'button',
				'aria-expanded': String(open),
				title: `${open ? 'Hide' : 'Show'} the entry documents`,
				text: open ? '▼' : '▶',
				onclick: () => {
					if (ui.expanded.has(key)) ui.expanded.delete(key);
					else ui.expanded.add(key);
					render();
				},
			}) : el('span', { class: 'entry-toggle-spacer' }),
			el('div', { class: 'file-info' },
				el('h4', {}, f.id ? idChip(f.id, { title: `Trace ${f.id}` }) : el('span', { text: f.file }),
					f.entry_id ? el('span', { class: 'muted entry-id', text: ` entry ${f.entry_id}` }) : null),
				el('span', { class: 'file-path' },
					el('a', { href: `/data/json/${f.file}`, target: '_blank', rel: 'noopener', text: f.file }),
					f.schema ? ` · ${shortUrn(f.schema)}` : '',
					entries.length ? el('span', { class: entryFailures ? 'entry-count entry-count--fail' : 'entry-count', text: ` · ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}${subtree.length > entries.length ? ` (${subtree.length} with nested)` : ''}${entryFailures ? `, ${entryFailures} failing` : ''}` }) : null),
				deps.length || users.length ? el('div', { class: 'dep-line' },
					deps.length ? [el('span', { class: 'dep-label', text: '→ depends on' }), deps.map((d) => idChip(d.id, { missing: !d.resolved, implied: d.kind === 'implied', title: `${d.kind} ref at ${d.path}` }))] : null,
					users.length ? [el('span', { class: 'dep-label', text: '← used by' }), users.map((u) => idChip(u.id, { implied: u.kind === 'implied', title: `${u.kind} ref at ${u.path} in ${u.file}` }))] : null) : null,
				issues.length ? el('ul', { class: 'item-issues' }, issues.map((i) => el('li', { text: `[${i.code}] ${i.message}` }))) : null),
			el('div', { class: 'status-indicators' }, FILE_CHECKS.map((c) => checkBox(c, f.checks[c])))),
		open && entries.length ? el('ul', { class: 'audit-items entry-items' }, entries.map((e) => fileItem(e, snap, tree))) : null);
	return item;
}

// --- Dependency trace ---------------------------------------------------------------------------

function traceId(id) {
	ui.traceId = id;
	$('#trace-id').value = id;
	const toggle = document.querySelector('[aria-controls="dep-trace"]');
	if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
	renderDepTrace(ui.snap);
	$('[data-section="deps"]').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderDepTrace(snap) {
	const ids = $('#trace-ids');
	if (ids.childElementCount !== snap.files.length) {
		ids.replaceChildren(...snap.files.filter((f) => f.id).map((f) => el('option', { value: f.id })));
	}
	const total = snap.files.reduce((n, f) => n + (f.dependsOn?.length || 0), 0);
	$('#deps-top-status').replaceChildren(el('div', { class: 'status-box status-neutral', title: 'References between documents found so far (declared + implied)' }, 'deps', el('div', { class: 'subcount', text: String(total) })));
	const out = $('#dep-trace-result');
	const byId = new Map(snap.files.filter((f) => f.id).map((f) => [f.id, f]));
	const doc = byId.get(ui.traceId);
	if (!ui.traceId) {
		out.replaceChildren(el('div', { class: 'empty-note', text: 'Pick a data.id, or click any id in the Data Files list. Dependencies appear after the Resolve Refs stage.' }));
		return;
	}
	if (!doc) {
		out.replaceChildren(el('div', { class: 'empty-note', text: `No document has data.id "${ui.traceId}" (yet).` }));
		return;
	}
	const tree = (edge, edges, seen, depth) => {
		const id = edge.id;
		const node = byId.get(id);
		const children = node ? uniqueIds(edges(node)) : [];
		const cycle = seen.has(id);
		const label = el('span', { class: 'tree-node' }, idChip(id, { missing: !node || edge.resolved === false, implied: edge.kind === 'implied', title: `${edge.kind} ref at ${edge.path}${edge.file ? ` in ${edge.file}` : ''}` }), node ? el('span', { class: 'muted', text: ` ${shortUrn(node.schema || '')}` }) : el('span', { class: 'muted', text: ' (missing)' }), cycle ? el('span', { class: 'muted', text: ' ↺ cycle' }) : null);
		if (!children.length || cycle) return el('li', {}, label);
		if (depth >= 6) return el('li', {}, label, el('span', { class: 'muted', text: ` … ${children.length} more` }));
		const next = new Set(seen).add(id);
		return el('li', {}, el('details', { open: depth < 1 }, el('summary', {}, label, el('span', { class: 'muted', text: ` (${children.length})` })),
			el('ul', { class: 'dep-tree' }, children.map((c) => tree(c, edges, next, depth + 1)))));
	};
	const column = (title, edges) => {
		const children = uniqueIds(edges(doc));
		return el('div', { class: 'dep-col' }, el('h3', { text: `${title} (${children.length})` }),
			children.length ? el('ul', { class: 'dep-tree' }, children.map((c) => tree(c, edges, new Set([doc.id]), 0))) : el('div', { class: 'empty-note', text: 'none' }));
	};
	out.replaceChildren(
		el('div', { class: 'dep-head' }, el('h4', { class: 'mono', text: doc.id }), el('span', { class: 'file-path' }, el('a', { href: `/data/json/${doc.file}`, target: '_blank', rel: 'noopener', text: doc.file }), ` · ${doc.schema}`)),
		el('div', { class: 'dep-cols' },
			column('Depends on', (n) => n.dependsOn || []),
			column('Used by', (n) => n.usedBy || [])));
}

function renderFailures(snap) {
	const errors = snap.issues.filter((i) => i.severity === 'error').length;
	const warnings = snap.issues.length - errors;
	$('#failures-top-status').replaceChildren(
		el('div', { class: `status-box ${errors ? 'status-fail' : 'status-pass'}` }, 'errors', el('div', { class: 'subcount', text: String(errors) })),
		el('div', { class: `status-box ${warnings ? 'status-warn' : 'status-pass'}` }, 'warnings', el('div', { class: 'subcount', text: String(warnings) })));
	$('#failure-list').replaceChildren(snap.issues.length === 0
		? el('div', { class: 'empty-note', text: 'No failures so far.' })
		: el('table', { class: 'failure-table' },
			el('thead', {}, el('tr', {}, el('th', { text: 'File' }), el('th', { text: 'Code' }), el('th', { text: 'Message' }))),
			el('tbody', {}, snap.issues.map((i) => el('tr', { 'data-severity': i.severity },
				el('td', { class: 'col-file', text: i.file }),
				el('td', { class: 'col-code', text: i.code }),
				el('td', { class: 'col-msg', text: i.message }))))));
}

function renderTrace(snap) {
	const list = $('#trace-list');
	const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
	$('#trace-top-status').replaceChildren(el('div', { class: 'status-box status-neutral', title: 'Steps recorded in this run' }, 'steps', el('div', { class: 'subcount', text: String(snap.traceTotal) })));
	list.replaceChildren(...(snap.trace.length ? snap.trace.map((t) => el('li', { 'data-ok': String(t.ok) },
		el('span', { class: 'trace-seq', text: `#${t.seq}` }),
		el('span', { class: 'trace-stage', text: t.label }),
		el('span', { class: 'trace-item', text: t.item ?? '—' }),
		el('span', { class: 'trace-msg', text: t.message }))) : [el('li', {}, el('span'), el('span', { class: 'trace-msg', text: 'No steps yet. Press Step to process the first item.' }))]));
	if (nearBottom) list.scrollTop = list.scrollHeight;
}

// --- Wiring ----------------------------------------------------------------------------------

function init() {
	$('#btn-step').addEventListener('click', step);
	$('#btn-auto').addEventListener('click', auto);
	$('#btn-reset').addEventListener('click', reset);
	$('#trace-id').addEventListener('change', (e) => { ui.traceId = e.target.value.trim() || null; if (ui.snap) renderDepTrace(ui.snap); });
	$('#btn-reset').dataset.run = 'reset';
	for (const btn of document.querySelectorAll('.top-collapse-toggle')) {
		btn.addEventListener('click', () => {
			const target = document.getElementById(btn.getAttribute('aria-controls'));
			const open = btn.getAttribute('aria-expanded') !== 'true';
			btn.setAttribute('aria-expanded', String(open));
			btn.textContent = open ? '▼' : '▶';
			target.hidden = !open;
		});
	}
	act(async () => load(await api('GET', '/api/audit/state')));
	// Content changed: an audit that was finished is done again; one under way starts over.
	followContent({
		isBusy: () => ui.busy,
		async update({ ids, removed }) {
			const wasFinished = ui.snap?.finished;
			await reset();
			if (wasFinished) await auto();
			tellUpdated(new Set([...ids, ...removed]));
		},
	});
}

init();
