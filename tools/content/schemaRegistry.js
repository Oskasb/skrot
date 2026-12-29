// Schema registry: one AJV (JSON Schema 2020-12) instance holding every *.schema.json under a schema root.
//
// Schema ids are URNs derived from the file path, so a schema never has to be renamed in two places:
//   data/schemas/vehicles/Dynamic.schema.json  ->  urn:skrot:vehicles:Dynamic
//   data/schemas/_shared/Meta.schema.json      ->  urn:skrot:shared:Meta   (leading `_` dropped)
// A schema may declare its own `$id`, but it must equal the derived URN (otherwise it is reported).
//
// The registry is driven in explicit steps by the audit run (tools/content/audit.js), mirroring the
// Mimir auditor's flow: index every file, then per group (meta, enums, fragments, roots) add the
// schemas to AJV and validate them. Each step returns a check result { pass, info } for the UI.
//
// Custom keywords (annotations that feed the auditor's cross-file checks):
//   "$refSchema": "<schema urn>"   the string value must be the data.id of a document of that schema (Mimir convention)
//   "$refSchema": true             the string value must be the data.id of any document

import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export const URN_PREFIX = 'urn:skrot';
export const META_URN = `${URN_PREFIX}:shared:Meta`;
export const SCHEMA_GROUPS = ['meta', 'enums', 'fragments', 'roots'];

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

// The $refSchema keyword never fails validation itself. While a document is validated it records each
// reference into the active collector; the auditor resolves them once every document is indexed.
let activeCollector = null;

function addCustomKeywords(ajv) {
	ajv.addKeyword({
		keyword: '$refSchema',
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

function walk(node, visit, pointer = '') {
	if (!node || typeof node !== 'object') return;
	visit(node, pointer);
	for (const [k, v] of Object.entries(node)) walk(v, visit, `${pointer}/${k}`);
}

function resolvePointer(root, pointer) {
	let node = root;
	for (const raw of pointer.split('/').slice(1)) {
		const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
		if (!node || typeof node !== 'object' || !(key in node)) return undefined;
		node = node[key];
	}
	return node;
}

const pass = (info) => ({ pass: true, info });
const fail = (info) => ({ pass: false, info });

export class SchemaRegistry {
	constructor(schemaRoot) {
		this.schemaRoot = schemaRoot;
		this.schemas = new Map(); // urn -> { file, schema, group }
		this.validators = new Map(); // urn -> compiled validate fn
		this.ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
		addFormats(this.ajv);
		addCustomKeywords(this.ajv);
	}

	listFiles() {
		return listSchemaFiles(this.schemaRoot);
	}

	/**
	 * Index step: parse one schema file and derive its URN.
	 * @returns {{ urn: string, check: {pass, info}, issues: Array<{code, message}> }}
	 */
	index(file) {
		const urn = urnFromSchemaPath(this.schemaRoot, file);
		let schema;
		try {
			schema = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
		} catch (e) {
			return { urn, check: fail(`invalid JSON: ${e.message}`), issues: [{ code: 'SCHEMA_PARSE', message: `invalid JSON: ${e.message}` }] };
		}
		const issues = [];
		if (schema.$id && schema.$id !== urn) {
			issues.push({ code: 'SCHEMA_ID_MISMATCH', message: `$id "${schema.$id}" does not match path-derived "${urn}"` });
		}
		schema.$id = urn;
		this.schemas.set(urn, { file, schema, group: null });
		return { urn, check: issues.length ? fail(issues[0].message) : pass(`indexed as ${urn}`), issues };
	}

	/**
	 * Classify an indexed schema into one of SCHEMA_GROUPS (the order they are added and validated in).
	 *   meta       the shared _meta envelope schema
	 *   enums      schemas in an `enums` folder
	 *   roots      schemas content files are bound to (bindings.json, or an envelope with _meta)
	 *   fragments  everything else: shared building blocks referenced by other schemas
	 */
	classify(urn, rootUrns) {
		const entry = this.schemas.get(urn);
		let group = 'fragments';
		if (urn === META_URN) group = 'meta';
		else if (urn.split(':').includes('enums')) group = 'enums';
		else if (rootUrns.has(urn) || entry.schema?.properties?._meta) group = 'roots';
		entry.group = group;
		return group;
	}

	/** Add step: register the schema with AJV (no reference resolution yet). */
	add(urn) {
		const { schema } = this.schemas.get(urn);
		try {
			this.ajv.addSchema(schema, urn);
			return { check: pass('added to AJV'), issues: [] };
		} catch (e) {
			return { check: fail(e.message), issues: [{ code: 'SCHEMA_INVALID', message: e.message }] };
		}
	}

	/**
	 * Validate step: check external refs ($ref URNs and $refSchema targets), local refs (#/$defs/...),
	 * then compile under strict AJV. Everything a schema references must already be added.
	 * @returns {{ refs, defs, valid, issues }}
	 */
	validate(urn) {
		const { schema } = this.schemas.get(urn);
		const issues = [];
		const missingExternal = [];
		const missingLocal = [];
		walk(schema, (node) => {
			const ref = node.$ref;
			if (typeof ref === 'string') {
				if (ref.startsWith('#')) {
					if (resolvePointer(schema, ref.slice(1)) === undefined) missingLocal.push(ref);
				} else {
					const base = ref.split('#')[0];
					if (!this.ajv.getSchema(base) && !this.schemas.has(base)) missingExternal.push(ref);
				}
			}
			const xref = node.$refSchema;
			if (typeof xref === 'string' && !this.schemas.has(xref)) {
				missingExternal.push(`$refSchema ${xref}`);
				issues.push({ code: 'SCHEMA_REF_TARGET_UNKNOWN', message: `${urn}: $refSchema targets unknown schema "${xref}"` });
			}
		});
		for (const ref of missingExternal.filter((r) => !r.startsWith('$refSchema '))) {
			issues.push({ code: 'SCHEMA_REF_UNRESOLVED', message: `$ref "${ref}" does not name a known schema` });
		}
		for (const ref of missingLocal) {
			issues.push({ code: 'SCHEMA_DEF_UNRESOLVED', message: `$ref "${ref}" does not resolve inside the schema` });
		}

		let valid;
		try {
			const fn = this.ajv.getSchema(urn);
			if (!fn) throw new Error('schema was not added');
			this.validators.set(urn, fn);
			valid = pass('compiles (strict)');
		} catch (e) {
			valid = fail(e.message);
			issues.push({ code: 'SCHEMA_INVALID', message: e.message });
		}

		return {
			refs: missingExternal.length ? fail(`unresolved: ${missingExternal.join(', ')}`) : pass('all external refs resolve'),
			defs: missingLocal.length ? fail(`unresolved: ${missingLocal.join(', ')}`) : pass('all local refs resolve'),
			valid,
			issues,
		};
	}

	has(urn) {
		return this.validators.has(urn);
	}

	/** Validate one document. Returns { ok, errors, refs }. */
	validateDoc(urn, doc) {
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
