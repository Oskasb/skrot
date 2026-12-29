import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAudit, AuditRun } from '../../tools/content/audit.js';
import { urnFromSchemaPath } from '../../tools/content/schemaRegistry.js';
import { matchesGlob } from '../../tools/content/glob.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const report = runAudit({
	contentRoot: path.join(FIX, 'content'),
	schemaRoot: path.join(FIX, 'schemas'),
	bindingsFile: path.join(FIX, 'schemas', 'bindings.json'),
});
const codes = (file) => report.issues.filter((i) => i.file === file).map((i) => i.code).sort();
const fileEntry = (file) => report.files.find((f) => f.file === file);

test('urn is derived from the schema path, dropping leading underscores', () => {
	assert.equal(urnFromSchemaPath('/s', '/s/_shared/Meta.schema.json'), 'urn:skrot:shared:Meta');
	assert.equal(urnFromSchemaPath('/s', '/s/vehicles/Dynamic.schema.json'), 'urn:skrot:vehicles:Dynamic');
});

test('glob matching', () => {
	assert.ok(matchesGlob('a/b/c.json', 'a/*/c.json'));
	assert.ok(matchesGlob('a/c.json', 'a/**/c.json'));
	assert.ok(matchesGlob('a/x/y/c.json', 'a/**/c.json'));
	assert.ok(!matchesGlob('a/x/y/c.json', 'a/*/c.json'));
	assert.ok(!matchesGlob('a/b.jsonx', 'a/*.json'));
});

test('excluded files are not indexed', () => {
	assert.equal(fileEntry('index.json'), undefined);
});

test('a valid bound document passes', () => {
	assert.equal(fileEntry('parts/part_bolt.json').status, 'valid');
	assert.deepEqual(codes('parts/part_bolt.json'), ['DUPLICATE_KEY']);
});

test('schema violations are reported with their instance path', () => {
	const msgs = report.issues.filter((i) => i.file === 'parts/part_bad.json').map((i) => i.message);
	assert.equal(fileEntry('parts/part_bad.json').status, 'invalid');
	assert.ok(msgs.some((m) => m.startsWith('/size:')));
	assert.ok(msgs.some((m) => m.includes('unexpected property "color"')));
});

test('unparseable JSON is an error', () => {
	assert.deepEqual(codes('parts/part_broken.json'), ['JSON_PARSE']);
});

test('duplicate keys across folders are reported on every file', () => {
	assert.deepEqual(codes('dupe/part_bolt.json'), ['DUPLICATE_KEY']);
});

test('x-ref: unresolved and wrong-type references', () => {
	const issues = report.issues.filter((i) => i.file === 'kits/kit_a.json');
	assert.deepEqual(issues.map((i) => [i.code, i.path]).sort(), [
		['REF_UNRESOLVED', '/parts/1'],
		['REF_WRONG_TYPE', '/parts/2'],
	]);
	// `x-ref: true` accepts any existing document, so /model is fine in kit_a but not in kit_b.
	assert.deepEqual(codes('kits/kit_b.json'), ['REF_UNRESOLVED']);
});

test('_meta.$schema binds a document and overrides bindings.json with a warning', () => {
	const e = fileEntry('kits/kit_wrapped.json');
	assert.equal(e.schema, 'urn:skrot:things:Wrapped');
	assert.equal(e.bindingSource, '_meta');
	assert.equal(e.status, 'valid');
	assert.deepEqual(codes('kits/kit_wrapped.json'), ['BINDING_CONFLICT']);
});

test('unknown schema, unbound files, unused bindings, mismatched $id', () => {
	assert.deepEqual(codes('loose/loose_unknown.json'), ['SCHEMA_UNKNOWN']);
	assert.equal(fileEntry('loose/loose_model.json').schema, null);
	assert.ok(report.issues.some((i) => i.code === 'BINDING_UNUSED' && i.message.includes('nowhere/')));
	assert.ok(report.issues.some((i) => i.code === 'SCHEMA_ID_MISMATCH' && i.file === 'schemas/things/Wrapped.schema.json'));
});

test('summary', () => {
	assert.equal(report.ok, false);
	assert.deepEqual(
		{ ...report.summary, errors: undefined, warnings: undefined },
		{ schemas: 4, files: 9, unparseable: 1, bound: 6, unbound: 2, valid: 4, invalid: 2, refsChecked: 5, errors: undefined, warnings: undefined },
	);
});

test('stepping one item at a time produces the same report as a full run', () => {
	const opts = {
		contentRoot: path.join(FIX, 'content'),
		schemaRoot: path.join(FIX, 'schemas'),
		bindingsFile: path.join(FIX, 'schemas', 'bindings.json'),
	};
	const run = new AuditRun(opts);
	let steps = 0;
	while (!run.finished) {
		const events = run.step();
		assert.ok(events.length <= 1, 'a single step processes at most one item');
		steps++;
	}
	const stepped = run.report();
	const full = runAudit(opts);
	assert.deepEqual(stepped.summary, full.summary);
	assert.deepEqual(stepped.issues.map((i) => i.code).sort(), full.issues.map((i) => i.code).sort());
	assert.ok(steps >= run.trace.length - run.stages.length);
	// Trace follows the stage order.
	const order = run.stages.map((s) => s.id);
	const seen = run.trace.map((t) => order.indexOf(t.stage));
	assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
});

test('schemas are grouped meta → enums → fragments → roots', () => {
	const run = new AuditRun({
		contentRoot: path.join(FIX, 'content'),
		schemaRoot: path.join(FIX, 'schemas'),
		bindingsFile: path.join(FIX, 'schemas', 'bindings.json'),
	});
	run.runThrough('schemas-index');
	const groups = Object.fromEntries([...run.schemaReports.values()].map((r) => [r.urn, r.group]));
	assert.deepEqual(groups, {
		'urn:skrot:shared:Meta': 'meta',
		'urn:skrot:things:Kit': 'roots',
		'urn:skrot:things:Part': 'roots',
		'urn:skrot:things:Wrapped': 'roots',
	});
	assert.equal(run.stages[0].status, 'fail'); // Wrapped has a mismatched $id
	assert.equal(run.snapshot().current.id, 'schemas-add-meta');
});

test('a content key that a schema file also takes in the server index is a duplicate', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skrot-audit-'));
	try {
		fs.writeFileSync(path.join(dir, 'Kit.json'), '{}');
		fs.writeFileSync(path.join(dir, 'bindings.json'), '{}');
		const r = runAudit({ contentRoot: dir, schemaRoot: path.join(FIX, 'schemas'), bindingsFile: path.join(FIX, 'schemas', 'bindings.json') });
		const dupes = r.issues.filter((i) => i.code === 'DUPLICATE_KEY');
		assert.deepEqual(dupes.map((i) => i.file).sort(), ['Kit.json', 'bindings.json']);
		assert.ok(dupes.find((i) => i.file === 'Kit.json').message.includes('schemas/things/Kit.schema.json'));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
