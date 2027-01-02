// The content query command (tools/content/contentQuery.js) on the audit's fixtures and on the real content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentQuery } from '../../tools/content/contentQuery.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const small = new ContentQuery({ contentRoot: path.join(FIX, 'content'), schemaRoot: path.join(FIX, 'schemas') });
const real = new ContentQuery();

test('a document is shown with its entries in place, and a missing entry is marked', () => {
	const { payload } = small.show('kit_c');
	assert.equal(payload.slots.length, 2);
	assert.equal(typeof payload.slots[0], 'object');
	assert.deepEqual(payload.slots[1], { MISSING_ENTRY: 'kit_c__slots_missing' });
	assert.equal(payload._meta, undefined);
});

test('a document is found by its id or its path, and a wrong name brings suggestions', () => {
	assert.equal(small.idOf('data/json/parts/part_bolt.json'), 'part_bolt');
	assert.throws(() => small.idOf('part_bolts'), /no document "part_bolts"; did you mean part_bolt/);
});

test('uses and used-by are each other\'s reverse', () => {
	assert.ok(small.uses('kit_a').some(({ id, kind }) => id === 'part_missing' && kind === 'UNRESOLVED'));
	assert.ok(small.usedBy('loose_model').some(({ id }) => id === 'kit_a'));
	const used = real.uses('controllable_f14').map(({ id }) => id);
	assert.ok(used.includes('cannon_vulcan'));
	assert.ok(!used.some((id) => id.startsWith('controllable_f14__')), 'its own entries are not uses');
	assert.ok(real.usedBy('cannon_vulcan').some(({ id }) => id === 'controllable_f14'));
});

test('following shows each document once, the first one first', () => {
	const ids = real.follow('controllable_f14', 2);
	assert.equal(ids[0], 'controllable_f14');
	assert.equal(new Set(ids).size, ids.length);
	assert.deepEqual(real.follow('controllable_f14', 0), ['controllable_f14']);
	assert.ok(ids.length > real.follow('controllable_f14', 1).length);
});

test('a schema is found by name, urn or document, and every schema can be shown', () => {
	const { lines } = real.schema('game:Weapon');
	assert.ok(lines.some((line) => line.includes('when attach is "WeaponCannon"')));
	assert.ok(lines.some((line) => /rate: number 0\.\./.test(line)));
	assert.deepEqual(real.schema('cannon_vulcan').lines, lines);
	assert.deepEqual(real.schema('urn:skrot:game:Weapon').lines, lines);
	assert.throws(() => real.schema('NoSuchThing'), /no schema or document/);
	for (const urn of new Set([...real.reports.values()].map(({ schema }) => schema))) assert.ok(real.schema(urn).lines.length, urn);
});
