// Content auditor page. Drives the stepped audit session on the server (tools/launcher/routes.js)
// and renders its snapshot: stage progress, schema and data file reports, failures and the trace.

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
const FILE_CHECKS = ['schema', 'meta', 'key', 'valid', 'refs'];

const ui = { snap: null, busy: false, expanded: new Set(['schemas-indexed', 'schemas-meta', 'schemas-enums', 'schemas-fragments', 'schemas-roots']) };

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
	for (const c of children.flat()) if (c != null && c !== false) node.append(c);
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

function renderData(snap) {
	const files = snap.files;
	const bound = files.filter((f) => f.schema);
	$('#data-top-status').replaceChildren(
		countBox('bound', { passed: bound.length, failed: 0, total: files.length }, `${bound.length} of ${files.length} files have a schema`),
		countBox('valid', tally(bound, (f) => f.checks.valid)),
		countBox('keys', tally(files, (f) => f.checks.key), 'files with a unique key'),
		countBox('refs', tally(bound, (f) => f.checks.refs)));
	const list = $('#data-file-lists');
	if (files.length === 0) {
		list.replaceChildren(el('div', { class: 'empty-note', text: 'Data files are indexed after the schema stages. Step, or click Data → Index.' }));
		return;
	}
	const folders = new Map();
	for (const f of files) {
		const dir = f.file.includes('/') ? f.file.slice(0, f.file.lastIndexOf('/')) : '.';
		if (!folders.has(dir)) folders.set(dir, []);
		folders.get(dir).push(f);
	}
	list.replaceChildren(...[...folders].sort((a, b) => a[0].localeCompare(b[0])).map(([dir, items]) => {
		const b = items.filter((f) => f.schema);
		const schemasUsed = [...new Set(b.map((f) => f.schema.replace('urn:skrot:', '')))].join(', ');
		return collapsible(`data-${dir}`, [
			el('h3', { class: 'mono', text: dir }),
			el('span', { class: 'muted', text: schemasUsed || 'no schema' }),
			el('div', { class: 'header-right' },
				countBox('schema', tally(items, (f) => f.checks.schema)),
				countBox('valid', tally(b, (f) => f.checks.valid)),
				countBox('keys', tally(items, (f) => f.checks.key)),
				countBox('refs', tally(b, (f) => f.checks.refs))),
		], () => el('ul', { class: 'audit-items' }, items.map((f) => fileItem(f, snap))));
	}));
}

function fileItem(f, snap) {
	const issues = issuesFor(snap, f.file);
	return el('li', { class: `audit-item${issues.some((i) => i.severity === 'error') ? ' audit-item--has-issues' : ''}` },
		el('div', { class: 'file-info' },
			el('h4', { text: f.key }),
			el('span', { class: 'file-path' },
				el('a', { href: `/data/json/${f.file}`, target: '_blank', rel: 'noopener', text: f.file }),
				f.schema ? ` · ${f.schema} (${f.bindingSource})` : ''),
			issues.length ? el('ul', { class: 'item-issues' }, issues.map((i) => el('li', { text: `[${i.code}] ${i.message}` }))) : null),
		el('div', { class: 'status-indicators' }, FILE_CHECKS.map((c) => checkBox(c, f.checks[c]))));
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
}

init();
