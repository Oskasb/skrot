// The load tracker: which scope a file belongs to, when a scope is done, failures, streams and the remembered totals.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	activeScopes, beginLoad, currentScope, openScope, runInScope, setLoadStorage, streamScope, waitInScope
} from '../../client/js/application/load/LoadTracker.js';

console.error = () => {}; // failures are reported there

test('what a loaded file asks for belongs to the scope of the file', () => {
	const scope = openScope('piece', 'a', 'A', null);
	const file = scope.run(() => beginLoad('json', 'a'));
	scope.seal();
	assert.equal(currentScope(), null);
	let inner;
	file.complete(() => { inner = beginLoad('glb', 'a_model'); });
	assert.equal(scope.state, 'loading', 'the model is still to come');
	assert.equal(scope.count().files, 2);
	inner.complete();
	assert.equal(scope.state, 'done');
	assert.equal(scope.progress(), 1);
	assert.ok(!activeScopes().includes(scope));
});

test('a scope waits for its owner, its holds and the scopes in it', () => {
	const scope = openScope('scenario', 's', 'S', null);
	const child = scope.run(() => openScope('piece', 'p', 'P'));
	const release = child.hold('timer');
	child.seal();
	scope.seal();
	assert.equal(scope.state, 'loading');
	release();
	assert.equal(child.state, 'done');
	assert.equal(scope.state, 'done');
	const open = openScope('scenario', 's2', 'S2', null);
	open.run(() => beginLoad('json', 'x')).complete();
	assert.equal(open.state, 'loading', 'not sealed');
	open.seal();
	assert.equal(open.state, 'done');
});

test('two scopes that share a file both wait for it, and each gets its own callback scope', () => {
	const a = openScope('piece', 'sa', 'A', null), b = openScope('piece', 'sb', 'B', null);
	const got = [];
	const file = a.run(() => beginLoad('json', 'shared'));
	const callbacks = [a, b].map((s) => s.run(() => waitInScope('shared', () => got.push(currentScope()))));
	a.seal();
	b.seal();
	assert.equal(b.state, 'loading');
	file.complete(() => callbacks.forEach((cb) => cb()));
	assert.deepEqual(got, [a, b]);
	assert.equal(a.state, 'done');
	assert.equal(b.state, 'done');
	callbacks[0](); // an update of the document later on: outside the ended scope
	assert.equal(got[2], null);
});

test('a failed file ends the scope as failed, also when something waits for it', () => {
	const parent = openScope('scenario', 'f', 'F', null);
	const scope = openScope('piece', 'fp', 'FP', parent);
	const file = scope.run(() => { waitInScope('model', () => {}); return beginLoad('glb', 'gone'); });
	scope.seal();
	parent.seal();
	file.fail(new Error('404'));
	assert.equal(scope.state, 'failed');
	assert.deepEqual(scope.failed, ['gone.glb']);
	assert.equal(parent.state, 'done');
});

test('the shown progress never goes back, and the callback throwing does not leave the file open', () => {
	const scope = openScope('piece', 'm', 'M', null);
	const first = scope.run(() => beginLoad('json', '1'));
	const second = scope.run(() => beginLoad('json', '2'));
	first.complete();
	const before = scope.progress();
	assert.ok(before >= 0.5 && before < 1);
	const more = scope.run(() => [3, 4, 5, 6].map((n) => beginLoad('json', String(n))));
	assert.equal(scope.progress(), before);
	assert.throws(() => second.complete(() => { throw new Error('callback'); }));
	more.forEach((f) => f.complete());
	scope.seal();
	assert.equal(scope.state, 'done');
});

test('totals are remembered, and expected the next session only', () => {
	let saved = { 'piece:known': 10 };
	setLoadStorage({ load: () => saved, save: (totals) => { saved = { ...totals }; } });
	const scope = openScope('piece', 'known', 'K', null);
	scope.run(() => beginLoad('json', 'k')).complete();
	assert.equal(scope.progress(), 0.1);
	scope.seal();
	assert.equal(saved['piece:known'], 1);
	assert.equal(openScope('piece', 'known', 'K', null).expected, 0, 'its files are in memory now');
});

test('announced scopes take their place in the progress until they are opened', () => {
	setLoadStorage({ load: () => ({ 'piece:later': 9 }), save() {} });
	const scope = openScope('scenario', 'ann', 'Ann', null);
	scope.announce([{ kind: 'piece', id: 'later' }]);
	scope.run(() => beginLoad('json', 'first')).complete();
	assert.equal(scope.progress(), 0.1);
	scope.announce([]);
	const piece = openScope('piece', 'later', 'Later', scope);
	assert.equal(scope.progress(), 0.1);
	piece.seal();
	scope.seal();
	assert.equal(scope.state, 'done');
});

test('a stream counts one round at a time and never ends', () => {
	const stream = streamScope('t', 'T');
	stream.queue(3);
	assert.ok(stream.isBusy());
	const a = beginLoad('gchunk', '1', stream, true);
	assert.equal(stream.count().files, 3);
	a.complete(null, 100);
	assert.ok(stream.isBusy());
	stream.queue(0);
	stream.check();
	assert.ok(!stream.isBusy());
	assert.equal(stream.count().files, 0);
	const outside = runInScope(null, () => beginLoad('png', 'loose'));
	assert.ok(activeScopes().includes(streamScope('background')));
	outside.complete();
	assert.ok(!streamScope('background').isBusy());
});
