// The content audit, as a run of explicit stages that can be stepped one item at a time
// (the auditor page traces it) or run to the end (the CLI and tests). Both paths execute the same code.
//
//   Schemas  Index Schemas → for each group (meta, enums, fragments, roots): Add → Validate
//   Content  Index Content (parse + bind) → Validate Content (AJV) → Resolve Refs (keys + x-ref)
//
// A document's key is its file basename without `.json`. The client resolves JSON assets by that
// name through data/json/index.json, so keys must be unique across the whole content tree. The editor
// server builds that index from everything under data/, using the file name before its first dot, so
// schema files (Dynamic.schema.json -> "Dynamic") and bindings.json take names in the same index.
//
// A document is bound to a schema by, in order:
//   1. its own envelope:  { "_meta": { "$schema": "urn:skrot:..." }, ... }
//   2. the first matching entry in data/schemas/bindings.json
// Unbound documents are not errors; they are reported as coverage so schemas can be adopted gradually.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SchemaRegistry, SCHEMA_GROUPS, META_URN } from './schemaRegistry.js';
import { matchesGlob } from './glob.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const DEFAULTS = {
	contentRoot: path.join(REPO_ROOT, 'data', 'json'),
	schemaRoot: path.join(REPO_ROOT, 'data', 'schemas'),
	bindingsFile: path.join(REPO_ROOT, 'data', 'schemas', 'bindings.json'),
};

const toPosix = (p) => p.replace(/\\/g, '/');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const pass = (info) => ({ pass: true, info });
const fail = (info) => ({ pass: false, info });
const na = (info) => ({ pass: null, info });
const TRACE_LIMIT = 400;

function listJsonFiles(dir) {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) out.push(...listJsonFiles(full));
		else if (ent.name.toLowerCase().endsWith('.json')) out.push(full);
	}
	return out.sort();
}

function readBindings(file) {
	if (!fs.existsSync(file)) return { exclude: [], bindings: [] };
	const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
	return { exclude: raw.exclude || [], bindings: raw.bindings || [] };
}

export function formatAjvError(err) {
	const at = err.instancePath || '/';
	const p = err.params || {};
	let detail = err.message;
	if (err.keyword === 'additionalProperties') detail = `unexpected property "${p.additionalProperty}"`;
	else if (err.keyword === 'enum') detail = `${err.message}: ${p.allowedValues.map((v) => JSON.stringify(v)).join(', ')}`;
	else if (err.keyword === 'required') detail = `missing required property "${p.missingProperty}"`;
	return `${at}: ${detail}`;
}

export function stageList() {
	const stages = [{ id: 'schemas-index', section: 'schemas', label: 'Index Schemas' }];
	for (const g of SCHEMA_GROUPS) {
		stages.push({ id: `schemas-add-${g}`, section: 'schemas', group: g, label: `Add ${cap(g)}` });
		stages.push({ id: `schemas-validate-${g}`, section: 'schemas', group: g, label: `Validate ${cap(g)}` });
	}
	stages.push(
		{ id: 'content-index', section: 'content', label: 'Index Content' },
		{ id: 'content-validate', section: 'content', label: 'Validate Content' },
		{ id: 'content-refs', section: 'content', label: 'Resolve Refs' },
	);
	return stages;
}

export class AuditRun {
	constructor(opts = {}) {
		this.opts = { ...DEFAULTS, ...opts };
		this.startedAt = new Date().toISOString();
		this.registry = new SchemaRegistry(this.opts.schemaRoot);
		this.stages = stageList().map((s) => ({ ...s, items: null, done: 0, failed: 0, status: 'pending' }));
		this.current = 0;
		this.issues = [];
		this.trace = [];
		this.schemaReports = new Map(); // urn -> report
		this.docs = []; // file reports (with parsed doc)
		this.refs = [];
		this.byKey = new Map();
		this.reservedKeys = new Map();
		this.bindingHits = new Map();
		const { exclude, bindings } = readBindings(this.opts.bindingsFile);
		this.exclude = exclude;
		this.bindings = bindings;
	}

	get finished() {
		return this.current >= this.stages.length;
	}

	relSchema(file) {
		return toPosix(path.relative(path.dirname(this.opts.schemaRoot), file));
	}

	issue(severity, code, file, message, extra = {}) {
		this.issues.push({ severity, code, file, message, ...extra });
	}

	log(stage, item, ok, message) {
		this.trace.push({ seq: this.trace.length + 1, stage: stage.id, label: stage.label, item, ok, message });
	}

	// --- Stage entry: compute the items a stage works through --------------------------------

	enter(stage) {
		stage.status = 'active';
		if (stage.id === 'schemas-index') {
			stage.items = this.registry.listFiles();
		} else if (stage.section === 'schemas') {
			stage.items = [...this.schemaReports.values()].filter((r) => r.group === stage.group && this.registry.schemas.has(r.urn)).map((r) => r.urn).sort();
			if (stage.id.startsWith('schemas-validate')) stage.items = stage.items.filter((u) => this.schemaReports.get(u).checks.add.pass);
		} else if (stage.id === 'content-index') {
			this.bindingHits = new Map(this.bindings.map((b) => [b, 0]));
			stage.items = listJsonFiles(this.opts.contentRoot)
				.map((abs) => toPosix(path.relative(this.opts.contentRoot, abs)))
				.filter((file) => !this.exclude.some((g) => matchesGlob(file, g)));
		} else if (stage.id === 'content-validate') {
			stage.items = this.docs.filter((d) => d.schema && d.doc !== undefined && d.checks.schema.pass).map((d) => d.file);
		} else if (stage.id === 'content-refs') {
			this.byKey = new Map();
			for (const d of this.docs) {
				if (!this.byKey.has(d.key)) this.byKey.set(d.key, []);
				this.byKey.get(d.key).push(d);
			}
			// Names the schema side takes in the editor server's index (see the header comment).
			this.reservedKeys = new Map();
			const schemaFiles = [...this.registry.schemas.values()].map((s) => s.file);
			for (const f of [...schemaFiles, this.opts.bindingsFile]) {
				this.reservedKeys.set(path.basename(f).split('.')[0], this.relSchema(f));
			}
			stage.items = this.docs.filter((d) => d.doc !== undefined).map((d) => d.file);
		}
	}

	exit(stage) {
		stage.status = stage.failed ? 'fail' : 'pass';
		if (stage.id === 'schemas-index') {
			const roots = new Set(this.bindings.map((b) => b.schema));
			for (const r of this.schemaReports.values()) {
				if (!this.registry.schemas.has(r.urn)) continue; // unparseable: never added
				r.group = this.registry.classify(r.urn, roots);
			}
		} else if (stage.id === 'content-index') {
			for (const [b, hits] of this.bindingHits) {
				if (hits === 0) this.issue('warning', 'BINDING_UNUSED', this.relSchema(this.opts.bindingsFile), `binding "${b.files}" -> ${b.schema} matches no files`);
			}
		}
	}

	// --- Item processing ----------------------------------------------------------------------

	process(stage, item) {
		switch (stage.id) {
			case 'schemas-index': return this.indexSchema(item);
			case 'content-index': return this.indexDoc(item);
			case 'content-validate': return this.validateDoc(item);
			case 'content-refs': return this.resolveDoc(item);
			default: return stage.id.startsWith('schemas-add') ? this.addSchema(item) : this.validateSchema(item);
		}
	}

	indexSchema(file) {
		const { urn, check, issues } = this.registry.index(file);
		const rel = this.relSchema(file);
		this.schemaReports.set(urn, { urn, file: rel, group: null, checks: { index: check, add: na('not added'), refs: na('not checked'), defs: na('not checked'), valid: na('not checked') } });
		for (const i of issues) this.issue('error', i.code, rel, i.message, { scope: 'schema' });
		return { item: rel, ok: check.pass, message: check.info };
	}

	addSchema(urn) {
		const r = this.schemaReports.get(urn);
		const { check, issues } = this.registry.add(urn);
		r.checks.add = check;
		for (const i of issues) this.issue('error', i.code, r.file, i.message, { scope: 'schema' });
		return { item: urn, ok: check.pass, message: check.info };
	}

	validateSchema(urn) {
		const r = this.schemaReports.get(urn);
		const { refs, defs, valid, issues } = this.registry.validate(urn);
		Object.assign(r.checks, { refs, defs, valid });
		for (const i of issues) this.issue('error', i.code, r.file, i.message, { scope: 'schema' });
		const ok = refs.pass && defs.pass && valid.pass;
		return { item: urn, ok, message: ok ? 'refs, defs and compile OK' : [refs, defs, valid].find((c) => !c.pass).info };
	}

	indexDoc(file) {
		const entry = {
			file,
			key: path.posix.basename(file).replace(/\.json$/i, ''),
			schema: null,
			bindingSource: null,
			status: 'unbound',
			doc: undefined,
			checks: { schema: na('not bound'), meta: na('no _meta envelope'), key: na('not checked'), valid: na('not validated'), refs: na('not checked') },
		};
		this.docs.push(entry);
		try {
			entry.doc = JSON.parse(fs.readFileSync(path.join(this.opts.contentRoot, file), 'utf8').replace(/^﻿/, ''));
		} catch (e) {
			entry.status = 'invalid';
			entry.checks.schema = fail(`invalid JSON: ${e.message}`);
			this.issue('error', 'JSON_PARSE', file, `invalid JSON: ${e.message}`);
			return { item: file, ok: false, message: `invalid JSON: ${e.message}` };
		}

		const binding = this.bindings.find((b) => matchesGlob(file, b.files));
		if (binding) this.bindingHits.set(binding, this.bindingHits.get(binding) + 1);
		const envelopeSchema = entry.doc?._meta?.$schema;
		if (typeof envelopeSchema === 'string') {
			entry.schema = envelopeSchema;
			entry.bindingSource = '_meta';
			if (binding && binding.schema !== envelopeSchema) {
				this.issue('warning', 'BINDING_CONFLICT', file, `_meta.$schema "${envelopeSchema}" overrides binding "${binding.schema}" (${binding.files})`);
			}
			const meta = this.registry.has(META_URN) ? this.registry.validateDoc(META_URN, entry.doc._meta) : null;
			entry.checks.meta = !meta ? na('meta schema not available') : meta.ok ? pass('_meta block valid') : fail(meta.errors.map(formatAjvError).join('; '));
		} else if (binding) {
			entry.schema = binding.schema;
			entry.bindingSource = 'bindings';
			entry.checks.meta = na(`no _meta envelope (bound by bindings.json: ${binding.files})`);
		}

		if (!entry.schema) return { item: file, ok: true, message: 'unbound' };
		if (!this.registry.has(entry.schema)) {
			entry.status = 'invalid';
			entry.checks.schema = fail(`unknown or broken schema "${entry.schema}"`);
			this.issue('error', 'SCHEMA_UNKNOWN', file, `bound to unknown or broken schema "${entry.schema}"`);
			return { item: file, ok: false, message: entry.checks.schema.info };
		}
		entry.checks.schema = pass(`${entry.schema} (via ${entry.bindingSource})`);
		return { item: file, ok: true, message: `bound to ${entry.schema} via ${entry.bindingSource}` };
	}

	doc(file) {
		return this.docs.find((d) => d.file === file);
	}

	validateDoc(file) {
		const entry = this.doc(file);
		const result = this.registry.validateDoc(entry.schema, entry.doc);
		entry.status = result.ok ? 'valid' : 'invalid';
		const messages = result.errors.map(formatAjvError);
		for (const err of result.errors) this.issue('error', 'VALIDATION', file, formatAjvError(err), { path: err.instancePath || '/' });
		entry.refList = result.refs;
		for (const r of result.refs) this.refs.push({ ...r, file });
		entry.checks.valid = result.ok ? pass('valid') : fail(messages.join('\n'));
		return { item: file, ok: result.ok, message: result.ok ? `valid, ${result.refs.length} ref(s) collected` : `${messages.length} error(s): ${messages[0]}` };
	}

	resolveDoc(file) {
		const entry = this.doc(file);
		const problems = [];

		const sameKey = this.byKey.get(entry.key) || [];
		const reserved = this.reservedKeys.get(entry.key);
		if (sameKey.length > 1 || reserved) {
			const others = sameKey.filter((o) => o !== entry).map((o) => o.file);
			if (reserved) others.push(reserved);
			const msg = `key "${entry.key}" is also used by ${others.join(', ')} — the client index can only resolve one of them`;
			this.issue('error', 'DUPLICATE_KEY', file, msg);
			entry.checks.key = fail(msg);
			problems.push('duplicate key');
		} else {
			entry.checks.key = pass(`unique key "${entry.key}"`);
		}

		const refList = entry.refList || [];
		const refFailures = [];
		for (const r of refList) {
			const targets = this.byKey.get(r.value) || [];
			let msg = null;
			let code = null;
			if (targets.length === 0) {
				code = 'REF_UNRESOLVED';
				msg = `${r.instancePath}: "${r.value}" does not name any document${r.target === true ? '' : ` (expected ${r.target})`}`;
			} else if (r.target !== true && !targets.some((t) => t.schema === r.target)) {
				code = 'REF_WRONG_TYPE';
				msg = `${r.instancePath}: "${r.value}" is ${targets.map((t) => t.schema || 'unbound').join(', ')}, expected ${r.target}`;
			}
			if (msg) {
				this.issue('error', code, file, msg, { path: r.instancePath });
				refFailures.push(msg);
			}
		}
		if (!entry.schema) entry.checks.refs = na('not bound');
		else if (entry.status !== 'valid' && refList.length === 0) entry.checks.refs = na('not validated');
		else entry.checks.refs = refFailures.length ? fail(refFailures.join('\n')) : pass(`${refList.length} ref(s) resolved`);
		if (refFailures.length) problems.push(`${refFailures.length} unresolved ref(s)`);

		return { item: file, ok: problems.length === 0, message: problems.length ? problems.join(', ') : `key unique, ${refList.length} ref(s) resolved` };
	}

	// --- Driving the run -------------------------------------------------------------------------

	/** Process one item of the current stage (or the rest of the stage with batch). Returns the trace events. */
	step({ batch = false } = {}) {
		const events = [];
		while (!this.finished) {
			const stage = this.stages[this.current];
			if (stage.items === null) this.enter(stage);
			if (stage.done < stage.items.length) {
				const item = stage.items[stage.done];
				const res = this.process(stage, item);
				stage.done++;
				if (res.ok === false) stage.failed++;
				this.log(stage, res.item, res.ok, res.message);
				events.push(this.trace[this.trace.length - 1]);
			}
			if (stage.done >= stage.items.length) {
				this.exit(stage);
				if (stage.items.length === 0) this.log(stage, null, true, 'nothing to process');
				this.current++;
				if (batch || events.length) break;
				continue; // skip empty stages without consuming the step
			}
			if (!batch) break;
		}
		return events;
	}

	/** Run until the stage with this id has completed. */
	runThrough(stageId) {
		const target = this.stages.findIndex((s) => s.id === stageId);
		if (target < 0) throw new Error(`Unknown stage ${stageId}`);
		while (!this.finished && this.current <= target) this.step({ batch: true });
	}

	runToEnd() {
		while (!this.finished) this.step({ batch: true });
		return this;
	}

	summary() {
		const docs = this.docs;
		const count = (pred) => docs.filter(pred).length;
		return {
			schemas: this.registry.schemas.size,
			files: docs.length,
			unparseable: this.issues.filter((i) => i.code === 'JSON_PARSE').length,
			bound: count((d) => d.schema),
			unbound: count((d) => !d.schema && d.doc !== undefined),
			valid: count((d) => d.schema && d.status === 'valid'),
			invalid: count((d) => d.schema && d.status === 'invalid'),
			refsChecked: this.refs.length,
			errors: this.issues.filter((i) => i.severity === 'error').length,
			warnings: this.issues.filter((i) => i.severity === 'warning').length,
		};
	}

	/** The final report (same shape the CLI writes with --json). */
	report() {
		const summary = this.summary();
		return {
			ok: this.finished && summary.errors === 0,
			finished: this.finished,
			summary,
			issues: this.issues,
			files: this.docs.map(({ doc, refList, ...rest }) => rest),
			schemas: [...this.schemaReports.values()],
		};
	}

	/** Full state for the auditor page: stages with progress, per-item reports, issues and the trace. */
	snapshot() {
		const stage = this.stages[this.current] || null;
		return {
			startedAt: this.startedAt,
			finished: this.finished,
			current: stage ? { id: stage.id, label: stage.label, done: stage.done, total: stage.items ? stage.items.length : null } : null,
			stages: this.stages.map(({ items, ...s }) => ({ ...s, total: items ? items.length : null })),
			trace: this.trace.slice(-TRACE_LIMIT),
			traceTotal: this.trace.length,
			...this.report(),
		};
	}
}

/**
 * Run the whole audit. All content paths in the report are relative to contentRoot with forward slashes;
 * schema-side paths are relative to the folder holding the schema root (e.g. schemas/vehicles/X.schema.json).
 */
export function runAudit(opts = {}) {
	return new AuditRun(opts).runToEnd().report();
}
