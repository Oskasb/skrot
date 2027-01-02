// The designs (data/json/design): every document has one design at most, and the numbers that carry an intent are in
// the range the design gives. Also that designs are not published.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentQuery } from '../../tools/content/contentQuery.js';
import { ContentIndex } from '../../tools/content/contentIndex.js';

const query = new ContentQuery();
const designs = [...query.files.keys()].filter((id) => query.document(id)._meta.$schema.startsWith('urn:skrot:design:')).map((id) => query.document(id).data);

test('a document has one design at most', () => {
	const owner = new Map();
	for (const { id, covers } of designs) for (const document of covers) {
		assert.ok(!owner.has(document), `${document} is covered by ${owner.get(document)} and ${id}`);
		owner.set(document, id);
	}
	assert.ok(designs.length > 40);
});

test('the numbers a design counts on are in its range', () => {
	const wrong = [];
	for (const { id, targets = [] } of designs) for (const { document, path: at, min = -Infinity, max = Infinity, why } of targets) {
		const value = at.split('.').reduce((node, key) => node?.[key], query.show(document).payload);
		if (typeof value !== 'number') wrong.push(`${id}: ${document} ${at} is not a number`);
		else if (value < min || value > max || min > max) wrong.push(`${id}: ${document} ${at} is ${value}, not ${min} to ${max}. ${why}`);
	}
	assert.deepEqual(wrong, []);
});

test('designs are in neither the index nor the bundle', () => {
	const index = new ContentIndex(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data'));
	index.scan();
	assert.ok(!index.indexText().includes('"design_') && !index.bundleText().includes('"design_'));
});
