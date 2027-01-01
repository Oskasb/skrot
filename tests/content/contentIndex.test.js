// The content index and bundle (tools/content/contentIndex.js) and how the client reads them (ContentStore.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ContentIndex } from '../../tools/content/contentIndex.js';
import { contentHash } from '../../tools/content/contentHash.js';
import { ContentStore, dataPath, indexedFiles } from '../../client/js/data_pipeline/ContentStore.js';

function dataFolder(t, files) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skrot-index-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const write = (rel, content) => {
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), content);
	};
	for (const rel in files) write(rel, files[rel]);
	return { dir, write };
}

const FILES = {
	'json/assets/models/model_a.json': '{"data": 1}\r\n',
	'json/assets/models/deep/model_b.json': '{"data": 2}\n',
	'json/index.json': '{}',
	'assets/models/planes/plane.glb': 'glb',
	'assets/models/planes/plane.FBX': 'fbx',
	'assets/terrain/heights.r32': 'r32',
	'assets/terrain/heights.chunks/0_0_0.hchunk': 'chunk',
};

function server(dir, log) {
	return async (url) => {
		const rel = dataPath(url);
		log.push(rel);
		if (!fs.existsSync(path.join(dir, rel))) return new Response('', { status: 404 });
		return new Response(fs.readFileSync(path.join(dir, rel)));
	};
}

test('hashes do not depend on line ends of documents', () => {
	assert.equal(contentHash(Buffer.from('a\r\nb'), true), contentHash(Buffer.from('a\nb'), true));
	assert.notEqual(contentHash(Buffer.from('a\r\nb'), false), contentHash(Buffer.from('a\nb'), false));
});

test('the index names every file once, with the url the client puts together', (t) => {
	const { dir } = dataFolder(t, FILES);
	const index = new ContentIndex(dir);
	index.scan();
	const files = new Map(indexedFiles(JSON.parse(index.indexText())));
	assert.deepEqual([...files.keys()].sort(), [
		'assets/models/planes/plane.glb', // not the source file of the same name
		'assets/terrain/heights.chunks/0_0_0.hchunk',
		'assets/terrain/heights.r32',
		'json/assets/models/deep/model_b.json',
		'json/assets/models/model_a.json',
	]);
	for (const [rel, hash] of files) assert.equal(hash, index.hashOf(rel));
});

test('a scan reports what changed, not what was only touched', (t) => {
	const { dir, write } = dataFolder(t, FILES);
	const index = new ContentIndex(dir);
	index.scan();
	assert.deepEqual(index.scan(), { changed: [], removed: [] });
	const text = index.indexText();
	fs.utimesSync(path.join(dir, 'assets/terrain/heights.r32'), new Date(), new Date(Date.now() + 5000));
	assert.deepEqual(index.scan().changed, []);
	assert.equal(index.indexText(), text);
	write('json/assets/models/model_a.json', '{"data": 10}');
	fs.rmSync(path.join(dir, 'json/assets/models/deep/model_b.json'));
	assert.deepEqual(index.scan(), { changed: ['json/assets/models/model_a.json'], removed: ['json/assets/models/deep/model_b.json'] });
});

test('urls of a file, as the client writes them, are one path', () => {
	for (const url of ['./data/json/assets//models/a.json', 'data/json/assets/models/a.json', 'json/assets/models/a.json',
		'http://localhost:5006/data/json/assets/models/a.json?x=1', 'https://x.github.io/skrot/data/json/assets/models/a.json']) {
		assert.equal(dataPath(url), 'json/assets/models/a.json');
	}
});

test('a few documents are fetched one by one, each once; a stale one is used but not kept', async (t) => {
	const { dir, write } = dataFolder(t, FILES);
	const index = new ContentIndex(dir);
	index.scan();
	index.writeIndex();
	const log = [];
	t.mock.method(globalThis, 'fetch', server(dir, log));
	t.mock.method(console, 'warn', () => {});
	const store = new ContentStore();
	store.open = async () => {};
	await store.loadIndex('http://localhost/data/json/index.json');

	const url = './data/json/assets/models/model_a.json';
	assert.deepEqual(await Promise.all([store.text(url), store.text(url)]), ['{"data": 1}\r\n', '{"data": 1}\r\n']);
	await store.text(url);
	assert.deepEqual(log, ['json/index.json', 'json/assets/models/model_a.json']);

	write('json/assets/models/model_a.json', '{"data": 5}'); // the page has not been told yet
	store.setHash(url, 'some-other-hash');
	assert.equal(await store.text(url), '{"data": 5}');
	await store.text(url);
	assert.equal(log.length, 4); // asked for again: it was not what the index said
	store.setHash(url, contentHash(Buffer.from('{"data": 5}'), true));
	await store.text(url);
	await store.text(url);
	assert.equal(log.length, 5);
});

test('many documents come from the bundle; one of another moment is fetched alone', async (t) => {
	const files = {};
	for (let i = 0; i < 60; i++) files[`json/assets/models/m_${i}.json`] = `{"data": ${i}}`;
	const { dir, write } = dataFolder(t, files);
	const index = new ContentIndex(dir);
	index.scan();
	index.writeBundle();
	write('json/assets/models/m_7.json', '{"data": 777}');
	index.scan();
	index.writeIndex();
	const log = [];
	t.mock.method(globalThis, 'fetch', server(dir, log));
	const store = new ContentStore();
	store.open = async () => {};
	await store.loadIndex('http://localhost/data/json/index.json');
	for (let i = 0; i < 60; i++) assert.equal(JSON.parse(await store.text(`json/assets/models/m_${i}.json`)).data, i === 7 ? 777 : i);
	assert.deepEqual(log, ['json/index.json', 'content_bundle.json', 'json/assets/models/m_7.json']);
});
