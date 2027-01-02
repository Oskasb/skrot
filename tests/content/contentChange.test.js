// What changed under data/, as the tools get it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { changeFor, indexDiff, indexIdOf } from '../../tools/shared/contentChange.js';

test('an index diff has new, changed and removed files, streamed folders too', () => {
	const old = { a: { hash: '1' }, b: { hash: '1' }, c: { hash: '1' }, map: { files: { x: '1', y: '1' } } };
	const newer = { a: { hash: '1' }, b: { hash: '2' }, d: { hash: '1' }, map: { files: { x: '1', y: '2' } } };
	assert.deepEqual(indexDiff(old, newer), { changed: ['b', 'd', 'map'], removed: ['c'] });
});

test('a path names its file, and a streamed file its folder', () => {
	assert.equal(indexIdOf('json/assets/world/sites/site_a.json'), 'site_a');
	assert.equal(indexIdOf('json/assets/world/sites/site_a/site_a__buildings_b.json'), 'site_a__buildings_b');
	assert.equal(indexIdOf('terrain/heights_w01.chunks/0_1.hchunk'), 'heights_w01.chunks');
});

test('a page does not hear of what only it wrote itself', () => {
	const writers = new Map([['mine', new Set(['p1'])], ['theirs', new Set(['p2'])], ['both', new Set(['p1', null])], ['gone', new Set(['p1'])]]);
	const change = changeFor({ changed: ['mine', 'theirs', 'both', 'pulled'], removed: ['gone', 'dropped'] }, writers, 'p1');
	assert.deepEqual([...change.ids], ['theirs', 'both', 'pulled']);
	assert.deepEqual([...change.removed], ['dropped']);
	assert.deepEqual([...change.own], ['mine', 'gone']);
	assert.ok(change.has('dropped') && !change.has('mine'));
	assert.ok(change.any((id) => id.startsWith('pull')));
});
