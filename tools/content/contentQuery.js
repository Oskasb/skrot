// Questions about the content, for people and Claude at the command line (cli/content.mjs): a document with its entries
// in place, what it uses, what uses it, and what its schema allows. Reads only.

import fs from 'node:fs';
import path from 'node:path';
import { AuditRun, DEFAULTS } from './audit.js';
import { urnFromSchemaPath, listSchemaFiles } from './schemaRegistry.js';
import { assemblePayload, parentIdOf } from '../../client/js/data_pipeline/ContentEnvelope.js';

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const posix = (p) => p.replace(/\\/g, '/');
const schemaName = (urn) => String(urn).replace(/^urn:skrot:/, '');

export class ContentQuery {
	constructor(opts = {}) {
		this.opts = { ...DEFAULTS, ...opts };
		this.files = new Map(); // data.id (the file name) -> file
		for (const name of fs.readdirSync(this.opts.contentRoot, { recursive: true }).sort()) {
			if (!name.endsWith('.json') || this.opts.exclude.includes(posix(name))) continue;
			const id = path.basename(name, '.json');
			if (!this.files.has(id)) this.files.set(id, path.join(this.opts.contentRoot, name));
		}
	}

	/** An id from what was typed: an id, or the path of a document. */
	idOf(text) {
		const id = path.posix.basename(posix(text)).replace(/\.json$/i, '');
		if (this.files.has(id)) return id;
		const near = this.near(id);
		throw new Error(`no document "${id}"${near.length ? `; did you mean ${near.join(', ')}` : ''}`);
	}

	document(id) {
		return readJson(this.files.get(id));
	}

	/** Ids with this text in them: top-level documents first, entries only when asked for or when nothing else matches. */
	find(text, { entries = false } = {}) {
		const found = [...this.files.keys()].filter((id) => id.toLowerCase().includes(text.toLowerCase()));
		const top = found.filter((id) => !parentIdOf(id));
		return entries || !top.length ? found : top;
	}

	/** Ids that look like one that does not exist: with its text in them, or most of its words. */
	near(id) {
		const inside = this.find(id);
		if (inside.length) return inside.slice(0, 8);
		const words = id.toLowerCase().split('_');
		const shared = (other) => other.split('_').filter((word) => words.includes(word)).length;
		return [...this.files.keys()].filter((other) => !parentIdOf(other) && shared(other) * 2 >= words.length)
			.sort((a, b) => shared(b) - shared(a) || Math.abs(a.length - id.length) - Math.abs(b.length - id.length)).slice(0, 8);
	}

	/** The document as the game gets it: entries in place, no envelope. An entry that is missing is marked. */
	show(id) {
		const doc = this.document(id);
		const payload = assemblePayload(doc, (entryId) => (this.files.has(entryId)
			? this.document(entryId)
			: { _meta: {}, data: { id: entryId, MISSING_ENTRY: entryId } }));
		return { id, schema: schemaName(doc._meta?.$schema), file: this.files.get(id), payload };
	}

	/** The audit's file reports by id: who depends on whom. Validates everything, so only when it is needed. */
	get reports() {
		this._reports ??= new Map(new AuditRun(this.opts).runToEnd().report().files.map((report) => [report.id, report]));
		return this._reports;
	}

	/** The top-level document an id belongs to. */
	ownerOf(id) {
		while (parentIdOf(id) && this.files.has(parentIdOf(id))) id = parentIdOf(id);
		return id;
	}

	isPartOf(id, whole) {
		return id === whole || id.startsWith(`${whole}__`);
	}

	/** What a document and its entries name outside themselves: [{id, kind, schema, at}]. */
	uses(id) {
		const found = new Map();
		for (const [partId, report] of this.reports) {
			if (partId === null || !this.isPartOf(partId, id)) continue;
			for (const ref of report.dependsOn) {
				if (this.isPartOf(ref.id, id)) continue;
				const known = found.get(ref.id);
				if (!known || (known.kind === 'implied' && ref.kind === 'declared')) {
					found.set(ref.id, { id: ref.id, kind: ref.resolved ? ref.kind : 'UNRESOLVED', schema: schemaName(this.reports.get(ref.id)?.schema), at: `${partId}${ref.path.replace(/^\/data/, '')}` });
				}
			}
		}
		return [...found.values()];
	}

	/** Who names a document or one of its entries: [{id, kind, schema, at}]. */
	usedBy(id) {
		const found = new Map();
		for (const [partId, report] of this.reports) {
			if (partId === null || !this.isPartOf(partId, id)) continue;
			for (const user of report.usedBy) {
				if (this.isPartOf(user.id, id) || found.has(user.id)) continue;
				found.set(user.id, { id: user.id, kind: user.kind, schema: schemaName(this.reports.get(user.id)?.schema), at: user.path.replace(/^\/data/, '') });
			}
		}
		return [...found.values()];
	}

	/** A document and the ones it declares it uses, up to some steps away, each once, nearest first. */
	follow(id, steps) {
		const order = [id];
		let edge = [id];
		for (let step = 0; step < steps; step++) {
			const next = [];
			for (const from of edge) {
				for (const { id: to, kind } of this.uses(from)) {
					if (kind !== 'declared' || order.some((known) => this.isPartOf(to, known))) continue;
					order.push(to);
					next.push(to);
				}
			}
			edge = next;
		}
		return order;
	}

	/** The fields of a schema, one line each. name: a URN, its end ("game:Weapon"), or the id of a document. */
	schema(name, { depth = 6 } = {}) {
		const schemas = new Map(listSchemaFiles(this.opts.schemaRoot).map((file) => [urnFromSchemaPath(this.opts.schemaRoot, file), file]));
		let urn = [name, `urn:skrot:${name}`].find((u) => schemas.has(u));
		if (!urn && this.files.has(name)) urn = this.document(name)._meta?.$schema;
		if (!urn) {
			const ends = [...schemas.keys()].filter((u) => u.toLowerCase().endsWith(`:${name.toLowerCase()}`));
			if (ends.length !== 1) throw new Error(ends.length ? `several schemas: ${ends.map(schemaName).join(', ')}` : `no schema or document "${name}"`);
			[urn] = ends;
		}
		const file = schemas.get(urn);
		if (!file) throw new Error(`no schema "${urn}"`);
		const root = readJson(file);
		const lines = [];
		describe(root.properties?.data ?? root, '', { lines, root, schemas, depth });
		return { urn, file, title: root.title, description: root.description, lines };
	}
}

function resolveRef(node, root, schemas) {
	if (!node.$ref) return { node, root };
	const [urn, pointer = ''] = node.$ref.split('#');
	const base = urn ? readJson(schemas.get(urn)) : root;
	const target = pointer.split('/').slice(1).reduce((at, key) => at?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], base);
	const { $ref, ...own } = node;
	return resolveRef({ ...target, ...own }, base, schemas);
}

function typeOf(node) {
	const parts = [];
	if (node.enum) parts.push(node.enum.map((v) => JSON.stringify(v)).join(' | '));
	else if (node.const !== undefined) parts.push(JSON.stringify(node.const));
	else if (node.type) parts.push([].concat(node.type).join(' | '));
	if (node.$refSchema) parts.push(`-> ${node.$refSchema === true ? 'any document' : schemaName(node.$refSchema)}`);
	const low = node.minimum ?? node.exclusiveMinimum, high = node.maximum ?? node.exclusiveMaximum;
	if (low !== undefined || high !== undefined) parts.push(`${low ?? ''}..${high ?? ''}`);
	if (node.pattern) parts.push(`/${node.pattern}/`);
	if (node.default !== undefined) parts.push(`default ${JSON.stringify(node.default)}`);
	return parts.join(' ') || 'any';
}

function describe(raw, indent, context) {
	const { node, root } = resolveRef(raw, context.root, context.schemas);
	const inner = { ...context, root };
	for (const key of ['oneOf', 'anyOf', 'allOf']) {
		(node[key] ?? []).forEach((option, i) => {
			if (!option.if) context.lines.push(`${indent}(${key} ${i + 1})`);
			describe(option, option.if ? indent : `${indent}  `, inner);
		});
	}
	// What holds only for some documents, such as the options of each class.
	if (node.if) {
		const when = Object.entries(node.if.properties ?? {}).map(([name, field]) => `${name} is ${typeOf(field)}`).join(', ');
		for (const [key, text] of [['then', `when ${when}`], ['else', `unless ${when}`]]) {
			if (!node[key]) continue;
			context.lines.push(`${indent}(${text})`);
			describe(node[key], `${indent}  `, inner);
		}
	}
	const fields = Object.entries(node.properties ?? {}).filter(([name]) => indent || name !== 'id').map(([name, field]) => [`${name}${node.required?.includes(name) ? '' : '?'}`, field]);
	for (const [pattern, field] of Object.entries(node.patternProperties ?? {})) fields.push([`[/${pattern}/]`, field]);
	if (node.additionalProperties && typeof node.additionalProperties === 'object') fields.push(['[any name]', node.additionalProperties]);
	for (const [name, rawField] of fields) {
		let { node: field, root: fieldRoot } = resolveRef(rawField, root, context.schemas);
		const text = field.description;
		let suffix = '';
		while (field.items && typeof field.items === 'object') {
			suffix += '[]';
			({ node: field, root: fieldRoot } = resolveRef(field.items, fieldRoot, context.schemas));
		}
		const about = text ?? field.description;
		context.lines.push(`${indent}${name}: ${typeOf(field)}${suffix}${about ? `  // ${about}` : ''}`);
		if (!field.properties && !field.patternProperties && !field.oneOf && !field.anyOf && !field.allOf && typeof field.additionalProperties !== 'object') continue;
		if (indent.length / 2 + 1 >= context.depth) context.lines.push(`${indent}  ...`);
		else describe(field, `${indent}  `, { ...context, root: fieldRoot });
	}
}
