// Browser-side access to content documents for the local tools (windtunnel surface editor, effects editor).
//
//   loadIndex()          the editor server's data/json/index.json (cached)
//   docPath(id)          repository-relative path of a document, e.g. data/json/assets/.../surface_f14_wing.json
//   fetchDoc(id)         {id, path, doc}: the raw envelope as stored on disk (not the client's assembled data)
//   listDocIds(test)     ids in the index (entry documents excluded) for which test(id) is true
//   writeContent(batch)  POST /api/content/write {writes: [{path, doc}], deletes: [path]}; the server validates
//                        every document against its schema first (tools/content/contentWrite.js)

let index = null;

async function loadIndex() {
	if (!index) index = await (await fetch('/data/json/index.json', { cache: 'no-store' })).json();
	return index;
}

function docPath(id) {
	const e = index && index[id];
	if (!e || e.format !== 'json' || e.deleted) return null;
	return ['data', e.path.replace(/\/$/, ''), e.root, e.folder, `${id}.json`].filter(Boolean).join('/').replace(/\/+/g, '/');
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

async function writeContent(batch) {
	const res = await fetch('/api/content/write', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(batch),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(body.problems ? body.problems.join('\n') : body.error || res.statusText);
	return body;
}

export { loadIndex, docPath, fetchDoc, listDocIds, writeContent };
