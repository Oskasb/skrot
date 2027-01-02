// Dev tool routes mounted on the main server (server.js). Local authoring tools, not part of the deployed site.
//
//   GET  /launcher                 -> redirect to the launcher (root index.html)
//   GET  /.well-known/appspecific/com.chrome.devtools.json -> 404 without a log line (Chrome DevTools probe)
//   GET  /auditor                  -> redirect to the content auditor page (tools/auditor/)
//   GET  /windtunnel               -> redirect to the windtunnel (tools/windtunnel/)
//   GET  /effects                  -> redirect to the effects editor (tools/effects/)
//   GET  /terrain                  -> redirect to the terrain tool (tools/terrain/)
//   GET  /environment              -> redirect to the environment editor: light, sky and clouds (tools/environment/)
//   GET  /props                    -> redirect to the prop editor (tools/props/)
//   GET  /vehicles                 -> redirect to the vehicle viewer and editor (tools/vehicles/)
//   GET  /uidesign                 -> redirect to the UI design tool: place and label a piece's controls (tools/uidesign/)
//   GET  /characters               -> redirect to the character viewer and animation editor (tools/characters/)
//   GET  /world                    -> redirect to the world editor (tools/world/)
//   GET  /story                    -> redirect to the story design tool (tools/story/)
//   GET  /tools/html/<name>.html   -> the client's UI template skrot/html/<name>.html, for client DOM elements on tool pages
//   GET  /tools/html/ui/<name>.html -> the same for the control widgets in skrot/html/ui/
//   GET  /api/audit                -> run the whole audit in one go, return the report
//
// Stepped audit session (the auditor page traces the run through these; one session per server):
//   GET  /api/audit/state          -> snapshot of the current session (starts one if none)
//   POST /api/audit/step?batch=1   -> process one item of the current stage (batch: the rest of the stage)
//   POST /api/audit/run?through=ID -> run until stage ID has completed (no ID: run to the end)
//   POST /api/audit/reset          -> discard the session and start a new one (re-reads schemas and content)
//
// Content writes (the windtunnel surface editor):
//   POST /api/content/write        -> body {writes: [{path, doc}], deletes: [path]}: validate every document
//                                     against its schema, then write / delete (tools/content/contentWrite.js)
//   POST /api/content/asset        -> body {path, base64}: write a binary asset under data/assets or
//                                     resources/assets (.r32 height grids, .png), for the terrain tool
//   The header X-Skrot-Page names the page that writes: the change it makes is announced with it, so the page knows its
//   own (Server/editor/FileProcessor.js, tools/shared/contentClient.js).
//
// The API only answers loopback requests.

import { runAudit, AuditRun } from '../content/audit.js';
import { writeContent, writeAsset } from '../content/contentWrite.js';
import { writeMapTiles } from '../content/terrainChunks.js';
import { onContentChanged, writeAs } from '../../Server/editor/FileProcessor.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT_HTML = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../skrot/html');

const MAX_BODY = 4 * 1024 * 1024;
const MAX_ASSET_BODY = 64 * 1024 * 1024; // a 2048 x 2048 Float32 height grid is 16 MB, ~22 MB as base64

let session = null;
const getSession = () => (session ||= new AuditRun());
onContentChanged(() => { session = null; }); // it describes the old content

function isLoopback(request) {
	const addr = request.socket.remoteAddress || '';
	return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function sendJson(response, status, body) {
	response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
	response.end(JSON.stringify(body));
}

function redirect(response, location) {
	response.writeHead(302, { Location: location });
	response.end();
}

const routes = {
	'GET /api/audit': () => ({ ranAt: new Date().toISOString(), ...runAudit() }),
	'GET /api/audit/state': () => getSession().snapshot(),
	'POST /api/audit/step': (url) => {
		const s = getSession();
		const events = s.step({ batch: url.searchParams.get('batch') === '1' });
		return { events, ...s.snapshot() };
	},
	'POST /api/audit/run': (url) => {
		const s = getSession();
		const through = url.searchParams.get('through');
		if (through) s.runThrough(through);
		else s.runToEnd();
		return s.snapshot();
	},
	'POST /api/audit/reset': () => {
		session = new AuditRun();
		return session.snapshot();
	},
	'POST /api/content/asset': (url, body) => writeAsset(body),
	'POST /api/content/map-tiles': (url, body) => writeMapTiles(body),
	'POST /api/content/write': (url, body) => writeContent(body),
};

function serveClientTemplate(name, response) {
	const file = path.join(CLIENT_HTML, name);
	if (!/^(ui\/)?[\w-]+\.html$/.test(name) || !fs.existsSync(file)) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, {
		'Content-Type': 'text/html',
		'Cross-Origin-Embedder-Policy': 'require-corp',
		'Cross-Origin-Opener-Policy': 'same-origin',
		'Cache-Control': 'no-cache',
	});
	fs.createReadStream(file).pipe(response);
}

function readJsonBody(request, limit = MAX_BODY) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		request.on('data', (chunk) => {
			size += chunk.length;
			if (size > limit) {
				reject(new Error('request body too large'));
				request.destroy();
			} else chunks.push(chunk);
		});
		request.on('end', () => {
			if (!chunks.length) return resolve(null);
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
			} catch (e) {
				reject(new Error(`invalid JSON body: ${e.message}`));
			}
		});
		request.on('error', reject);
	});
}

/** Returns true when the request was handled here. */
export function handleToolRequest(request, response) {
	// The static server also accepts //path; collapse leading slashes before parsing, or URL reads them as a host.
	const url = new URL(request.url.replace(/^\/+/, '/'), 'http://localhost');
	const { pathname } = url;

	// Chrome DevTools asks every local page for this (automatic workspace folders); answer quietly instead of
	// letting the static server log a missing-file error each time.
	if (pathname === '/.well-known/appspecific/com.chrome.devtools.json') {
		response.writeHead(404);
		response.end();
		return true;
	}
	if (pathname === '/launcher' || pathname === '/launcher/') return redirect(response, '/'), true;
	if (pathname === '/auditor' || pathname === '/auditor/') return redirect(response, '/tools/auditor/index.html'), true;
	if (pathname === '/windtunnel' || pathname === '/windtunnel/') return redirect(response, '/tools/windtunnel/index.html'), true;
	if (pathname === '/effects' || pathname === '/effects/') return redirect(response, '/tools/effects/index.html'), true;
	if (pathname === '/terrain' || pathname === '/terrain/') return redirect(response, '/tools/terrain/index.html'), true;
	if (pathname === '/environment' || pathname === '/environment/') return redirect(response, '/tools/environment/index.html'), true;
	if (pathname === '/props' || pathname === '/props/') return redirect(response, '/tools/props/index.html'), true;
	if (pathname === '/vehicles' || pathname === '/vehicles/') return redirect(response, '/tools/vehicles/index.html'), true;
	if (pathname === '/uidesign' || pathname === '/uidesign/') return redirect(response, '/tools/uidesign/index.html'), true;
	if (pathname === '/characters' || pathname === '/characters/') return redirect(response, '/tools/characters/index.html'), true;
	if (pathname === '/worldmap' || pathname === '/worldmap/') return redirect(response, '/tools/worldmap/index.html'), true;
	if (pathname === '/story' || pathname === '/story/') return redirect(response, '/tools/story/index.html'), true;
	if (pathname === '/world' || pathname === '/world/') return redirect(response, '/tools/world/index.html'), true;
	// Client UI templates: DOM elements load '../html/<name>.html', which from a tools page (tools/<tool>/) is
	// tools/html/. Served here with the static server's isolation headers: the pages run with
	// Cross-Origin-Embedder-Policy require-corp, so a redirect or a header-less response blocks the iframe.
	if (pathname.startsWith('/tools/html/')) return serveClientTemplate(pathname.slice('/tools/html/'.length), response), true;

	if (!pathname.startsWith('/api/')) return false;

	if (!isLoopback(request)) {
		sendJson(response, 403, { error: 'Tool API is only available from localhost' });
		return true;
	}
	const handler = routes[`${request.method} ${pathname}`];
	if (!handler) {
		sendJson(response, 404, { error: `Unknown endpoint ${request.method} ${pathname}` });
		return true;
	}
	const respond = (body) => {
		try {
			sendJson(response, 200, handler(url, body));
		} catch (e) {
			sendJson(response, e.problems ? 422 : 500, { error: e.message, problems: e.problems });
		}
	};
	if (request.method === 'POST' && pathname.startsWith('/api/content/')) {
		const limit = pathname === '/api/content/write' ? MAX_BODY : MAX_ASSET_BODY;
		const page = request.headers['x-skrot-page'] || null;
		readJsonBody(request, limit).then((body) => writeAs(page, () => respond(body)), (e) => sendJson(response, 400, { error: e.message }));
	} else {
		respond(null);
	}
	return true;
}
