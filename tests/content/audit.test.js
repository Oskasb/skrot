import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAudit, AuditRun } from '../../tools/content/audit.js';
import { urnFromSchemaPath } from '../../tools/content/schemaRegistry.js';
import { matchesGlob } from '../../tools/content/glob.js';
import { unwrapContentEnvelope, assemblePayload, directEntryRefs, entryUrl, parentIdOf } from '../../client/js/data_pipeline/ContentEnvelope.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const OPTS = { contentRoot: path.join(FIX, 'content'), schemaRoot: path.join(FIX, 'schemas') };
const report = runAudit(OPTS);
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

test('a valid envelope binds through _meta.$schema and passes', () => {
	const e = fileEntry('parts/part_bolt.json');
	assert.equal(e.id, 'part_bolt');
	assert.equal(e.schema, 'urn:skrot:things:Part');
	assert.equal(e.typed, true);
	assert.equal(e.status, 'valid');
	assert.deepEqual(codes('parts/part_bolt.json'), ['DUPLICATE_ID']); // dupe/part_bolt.json has the same id
});

test('schema violations are reported with their instance path', () => {
	const msgs = report.issues.filter((i) => i.file === 'parts/part_bad.json').map((i) => i.message);
	assert.equal(fileEntry('parts/part_bad.json').status, 'invalid');
	assert.ok(msgs.some((m) => m.startsWith('/data/size:')));
	assert.ok(msgs.some((m) => m.includes('unexpected property "color"')));
});

test('unparseable JSON and documents without an envelope are errors', () => {
	assert.deepEqual(codes('parts/part_broken.json'), ['JSON_PARSE']);
	assert.deepEqual(codes('loose/legacy.json'), ['ENVELOPE_MISSING']);
});

test('data.id must be unique and equal the file name', () => {
	assert.deepEqual(codes('dupe/part_bolt.json'), ['DUPLICATE_ID']);
	assert.deepEqual(codes('loose/misnamed.json'), ['ID_MISMATCH']);
});

test('declared refs ($refSchema): unresolved and wrong-type references', () => {
	const issues = report.issues.filter((i) => i.file === 'kits/kit_a.json');
	assert.deepEqual(issues.map((i) => [i.code, i.path]).sort(), [
		['REF_UNRESOLVED', '/data/parts/1'],
		['REF_WRONG_TYPE', '/data/parts/2'],
	]);
	// `$refSchema: true` accepts any existing document, so /data/model is fine in kit_a but not in kit_b.
	assert.deepEqual(codes('kits/kit_b.json'), ['REF_UNRESOLVED']);
});

test('dependencies are traced by data.id in both directions, including implied refs', () => {
	const kitA = fileEntry('kits/kit_a.json');
	assert.deepEqual(kitA.dependsOn.map((d) => [d.id, d.kind, d.resolved]), [
		['part_bolt', 'declared', true],
		['part_missing', 'declared', false],
		['loose_model', 'declared', false],
		['loose_model', 'declared', true],
	]);
	// loose_model is untyped; its "kit_b" string is an implied reference.
	const looseModel = fileEntry('loose/loose_model.json');
	assert.deepEqual(looseModel.dependsOn, [{ id: 'kit_b', path: '/data/uses/kit', kind: 'implied', resolved: true }]);
	assert.deepEqual(fileEntry('kits/kit_b.json').usedBy.map((u) => [u.id, u.kind]), [['loose_model', 'implied']]);
	assert.deepEqual(looseModel.usedBy.map((u) => [u.id, u.path]), [['kit_a', '/data/model']]);
});

test('entry documents: located next to their parent, listed by it, and every listed entry exists', () => {
	assert.deepEqual(codes('kits/kit_c/kit_c__slots_a.json'), []);
	assert.deepEqual(codes('kits/kit_c.json'), ['ENTRY_MISSING']);
	assert.deepEqual(codes('kits/kit_c/kit_c__slots_orphan.json'), ['ENTRY_ORPHAN']);
	assert.deepEqual(codes('loose/kit_c__slots_lost.json'), ['ENTRY_ORPHAN', 'ENTRY_PATH']);
	assert.deepEqual(codes('loose/nobody__slots_x.json'), ['ENTRY_PARENT_MISSING']);
});

test('entry documents are inlined back into the payload the game code expects', () => {
	const meta = { $schema: 'urn:skrot:x:Y', lineage: {}, status: 'DRAFT' };
	const docs = {
		p__items_b: { _meta: meta, data: { id: 'p__items_b', entry_id: 'B', size: 2, tags: ['p__items_b__tags_x'] } },
		p__items_b__tags_x: { _meta: meta, data: { id: 'p__items_b__tags_x', entry_id: 'X' } },
		p__a: { _meta: meta, data: { id: 'p__a', name: 'first', entry_id: 'A' } },
	};
	const parent = { _meta: meta, data: { id: 'p', label: 'L', items: ['p__a'], more: { items: ['p__items_b'] } } };
	// Nested entries are inlined too, and entry_id goes back to "id" in its original position.
	assert.deepEqual(assemblePayload(parent, (id) => docs[id]), {
		label: 'L',
		items: [{ name: 'first', id: 'A' }],
		more: { items: [{ id: 'B', size: 2, tags: [{ id: 'X' }] }] },
	});
	assert.deepEqual(Object.keys(assemblePayload(parent, (id) => docs[id]).items[0]), ['name', 'id']);
	assert.deepEqual(directEntryRefs(parent), ['p__a', 'p__items_b']);
	assert.equal(entryUrl('data/json/a/p.json', 'p__a'), 'data/json/a/p/p__a.json');
	assert.equal(parentIdOf('p__items_b__tags_x'), 'p__items_b');
	assert.equal(parentIdOf('p'), null);
	assert.throws(() => assemblePayload({ _meta: meta, data: { id: 'q', items: ['q__gone'] } }, () => undefined), /Missing entry document q__gone/);
});

test('unknown schema, untyped documents, mismatched schema $id', () => {
	assert.deepEqual(codes('loose/loose_unknown.json'), ['SCHEMA_UNKNOWN']);
	assert.equal(fileEntry('loose/loose_model.json').typed, false);
	assert.equal(fileEntry('kits/kit_wrapped.json').status, 'valid');
	assert.ok(report.issues.some((i) => i.code === 'SCHEMA_ID_MISMATCH' && i.file === 'schemas/things/Wrapped.schema.json'));
});

test('summary', () => {
	assert.equal(report.ok, false);
	const { errors, warnings, ...rest } = report.summary;
	assert.deepEqual(rest, {
		schemas: 5, files: 16, unparseable: 1, enveloped: 14, typed: 5, untyped: 8,
		valid: 12, invalid: 4, refsChecked: 5, dependencies: 7,
	});
});

test('stepping one item at a time produces the same report as a full run', () => {
	const run = new AuditRun(OPTS);
	while (!run.finished) {
		const events = run.step();
		assert.ok(events.length <= 1, 'a single step processes at most one item');
	}
	const stepped = run.report();
	assert.deepEqual(stepped.summary, report.summary);
	assert.deepEqual(stepped.issues.map((i) => i.code).sort(), report.issues.map((i) => i.code).sort());
	const order = run.stages.map((s) => s.id);
	const seen = run.trace.map((t) => order.indexOf(t.stage));
	assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
});

test('schemas are grouped meta → enums → fragments → roots', () => {
	const run = new AuditRun(OPTS);
	run.runThrough('schemas-index');
	const groups = Object.fromEntries([...run.schemaReports.values()].map((r) => [r.urn, r.group]));
	assert.deepEqual(groups, {
		'urn:skrot:shared:Meta': 'meta',
		'urn:skrot:shared:Untyped': 'roots',
		'urn:skrot:things:Kit': 'roots',
		'urn:skrot:things:Part': 'roots',
		'urn:skrot:things:Wrapped': 'roots',
	});
	assert.equal(run.stages[0].status, 'fail'); // Wrapped has a mismatched $id
	assert.equal(run.snapshot().current.id, 'schemas-add-meta');
});

test('a data.id that a schema file also takes in the server index is a duplicate', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skrot-audit-'));
	try {
		const doc = { _meta: { $schema: 'urn:skrot:shared:Untyped', lineage: {}, status: 'DRAFT' }, data: { id: 'Kit' } };
		fs.writeFileSync(path.join(dir, 'Kit.json'), JSON.stringify(doc));
		const r = runAudit({ contentRoot: dir, schemaRoot: OPTS.schemaRoot });
		const dupes = r.issues.filter((i) => i.code === 'DUPLICATE_ID');
		assert.equal(dupes.length, 1);
		assert.ok(dupes[0].message.includes('schemas/things/Kit.schema.json'));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('the client unwraps an envelope back to the original payload', () => {
	const meta = { $schema: 'urn:skrot:x:Y', lineage: {}, status: 'DRAFT' };
	assert.deepEqual(unwrapContentEnvelope({ _meta: meta, data: { id: 'a', model: 'm', points: [1] } }), { model: 'm', points: [1] });
	assert.deepEqual(unwrapContentEnvelope({ _meta: meta, data: { id: 'b', items: [{ x: 1 }] } }), [{ x: 1 }]);
	assert.deepEqual(unwrapContentEnvelope({ _meta: meta, data: { id: 'c', items: [], extra: 1 } }), { items: [], extra: 1 });
	// Not envelopes: passed through untouched.
	const index = { some_file: { path: 'json/', format: 'json' } };
	assert.equal(unwrapContentEnvelope(index), index);
	const legacy = [{ GAME: {} }];
	assert.equal(unwrapContentEnvelope(legacy), legacy);
});
