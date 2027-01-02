// Browser-side access to content documents for the local tools (windtunnel surface editor, effects editor).
//
//   loadIndex()          the editor server's data/json/index.json (cached)
//   docPath(id)          repository-relative path of a document, e.g. data/json/assets/.../surface_f14_wing.json
//   filePath(id)         repository-relative path of any indexed file, e.g. data/assets/images/effects/data_texture.png
//   fetchDoc(id)         {id, path, doc}: the raw envelope as stored on disk (not the client's assembled data)
//   listDocIds(test)     ids in the index (entry documents excluded) for which test(id) is true
//   refreshIndex()       reads the index again: the ids that are new or have other content, and those that are gone
//   postContent(url, b)  POST to the content API as this page
//   writeContent(batch)  POST /api/content/write {writes: [{path, doc}], deletes: [path]}; the server validates
//                        every document against its schema first (tools/content/contentWrite.js)

import { indexDiff } from './contentChange.js';

let index = null;
let loading = null;

// Names this page in what it writes, so that it can tell its own changes from others'. A frame writes for its page.
const pageId = (window.parent !== window && window.parent.skrotPageId) || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
window.skrotPageId = pageId;

const readIndex = async () => (await fetch('/data/json/index.json', { cache: 'no-store' })).json();

async function loadIndex() {
	loading ||= readIndex().then((read) => { index = read; }, (error) => { loading = null; throw error; });
	await loading;
	return index;
}

async function refreshIndex() {
	await loadIndex();
	const fresh = await readIndex();
	const { changed, removed } = indexDiff(index, fresh);
	for (const id of changed) index[id] = fresh[id]; // the same object: others hold it
	for (const id of removed) delete index[id];
	return { changed, removed };
}

function docPath(id) {
	const e = index && index[id];
	if (!e || e.format !== 'json' || e.deleted) return null;
	return filePath(id);
}

/** Repository-relative path of any indexed file (documents, images: data/assets/images/.../<id>.png). */
function filePath(id) {
	const e = index && index[id];
	if (!e || e.deleted) return null;
	return ['data', e.path.replace(/\/$/, ''), e.root, e.folder, `${id}.${e.format}`].filter(Boolean).join('/').replace(/\/+/g, '/');
}

async function fetchDoc(id) {
	await loadIndex();
	const p = docPath(id);
	if (!p) throw new Error(`no document "${id}" in the content index`);
	const res = await fetch('/' + p, { cache: 'no-store' });
	if (!res.ok) throw new Error(`${p}: ${res.status}`);
	return { id, path: p, doc: await res.json() };
}

async function listDocIds(test) {
	await loadIndex();
	return Object.keys(index).filter((id) => !id.includes('__') && index[id].format === 'json' && !index[id].deleted && test(id)).sort();
}

async function postContent(url, content) {
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Skrot-Page': pageId },
		body: JSON.stringify(content),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(body.problems ? body.problems.join('\n') : body.error || res.statusText);
	return body;
}

const writeContent = (batch) => postContent('/api/content/write', batch);

export { pageId, refreshIndex, postContent, loadIndex, docPath, filePath, fetchDoc, listDocIds, writeContent };
