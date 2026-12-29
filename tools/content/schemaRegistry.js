// Loads every *.schema.json under a schema root into one AJV (JSON Schema 2020-12) instance.
//
// Schema ids are URNs derived from the file path, so a schema never has to be renamed in two places:
//   schemas/vehicles/Dynamic.schema.json  ->  urn:skrot:vehicles:Dynamic
//   schemas/_shared/Meta.schema.json      ->  urn:skrot:shared:Meta   (leading `_` dropped)
// A schema may declare its own `$id`, but it must equal the derived URN (otherwise it is reported).
//
// Custom keywords (annotations that feed the auditor's cross-file checks):
//   "x-ref": "<schema urn>"   the string value must be the key (file basename) of a document bound to that schema
//   "x-ref": true             the string value must be the key of any JSON document in the content tree

import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export const URN_PREFIX = 'urn:skrot';

export function urnFromSchemaPath(schemaRoot, file) {
	const rel = path.relative(schemaRoot, file).replace(/\\/g, '/');
	const parts = rel.replace(/\.schema\.json$/i, '').split('/').map((p) => p.replace(/^_/, ''));
	return [URN_PREFIX, ...parts].join(':');
}

export function listSchemaFiles(dir) {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) out.push(...listSchemaFiles(full));
		else if (ent.name.endsWith('.schema.json')) out.push(full);
	}
	return out.sort();
}

// The x-ref keyword never fails validation itself. While a document is validated it records each
// reference into the active collector; the auditor resolves them once every document is indexed.
let activeCollector = null;

function addCustomKeywords(ajv) {
	ajv.addKeyword({
		keyword: 'x-ref',
		schemaType: ['string', 'boolean'],
		errors: false,
		validate(target, data, _parentSchema, cxt) {
			if (activeCollector && typeof data === 'string') {
				activeCollector.push({ target, value: data, instancePath: cxt?.instancePath || '/' });
			}
			return true;
		},
	});
}

export class SchemaRegistry {
	constructor(schemaRoot) {
		this.schemaRoot = schemaRoot;
		this.schemas = new Map(); // urn -> { file, schema }
		this.validators = new Map(); // urn -> compiled validate fn
		this.issues = []; // schema-level problems: { code, file, message }
		this.ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
		addFormats(this.ajv);
		addCustomKeywords(this.ajv);
	}

	load() {
		for (const file of listSchemaFiles(this.schemaRoot)) {
			const urn = urnFromSchemaPath(this.schemaRoot, file);
			let schema;
			try {
				schema = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
			} catch (e) {
				this.issues.push({ code: 'SCHEMA_PARSE', file, message: `invalid JSON: ${e.message}` });
				continue;
			}
			if (schema.$id && schema.$id !== urn) {
				this.issues.push({ code: 'SCHEMA_ID_MISMATCH', file, message: `$id "${schema.$id}" does not match path-derived "${urn}"` });
			}
			schema.$id = urn;
			this.schemas.set(urn, { file, schema });
		}
		// Register everything first so cross-schema $refs resolve regardless of load order, then compile.
		for (const [urn, { file, schema }] of this.schemas) {
			try {
				this.ajv.addSchema(schema, urn);
			} catch (e) {
				this.issues.push({ code: 'SCHEMA_INVALID', file, message: e.message });
			}
		}
		for (const [urn, { file }] of this.schemas) {
			try {
				const fn = this.ajv.getSchema(urn);
				if (fn) this.validators.set(urn, fn);
			} catch (e) {
				this.issues.push({ code: 'SCHEMA_INVALID', file, message: e.message });
			}
		}
		// x-ref targets must name schemas that exist.
		for (const [urn, { file, schema }] of this.schemas) {
			walk(schema, (node) => {
				const t = node['x-ref'];
				if (typeof t === 'string' && !this.schemas.has(t)) {
					this.issues.push({ code: 'SCHEMA_REF_TARGET_UNKNOWN', file, message: `${urn}: x-ref targets unknown schema "${t}"` });
				}
			});
		}
		return this;
	}

	has(urn) {
		return this.validators.has(urn);
	}

	/** Validate one document. Returns { ok, errors, refs }. */
	validate(urn, doc) {
		const fn = this.validators.get(urn);
		if (!fn) return { ok: false, errors: [{ instancePath: '', message: `schema "${urn}" is not available` }], refs: [] };
		const refs = [];
		activeCollector = refs;
		try {
			const ok = fn(doc);
			return { ok, errors: ok ? [] : fn.errors.slice(), refs };
		} finally {
			activeCollector = null;
		}
	}
}

function walk(node, visit) {
	if (!node || typeof node !== 'object') return;
	if (!Array.isArray(node)) visit(node);
	for (const v of Object.values(node)) walk(v, visit);
}
