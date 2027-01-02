// Keeps an open tool up to date with the files under data/: saved in another tool, edited in code, or from a git pull.
//
// The server says which files changed (Server/editor/FileProcessor.js). Once it has been quiet for a moment, the tool's
// update(change) gets everything at once. Changes this page wrote itself are left out. After a lost connection (the
// server was restarted) the index tells what changed meanwhile.
//
//   followContent({ update, isBusy })   update(change) may return a promise; the next change waits for it, and for
//                                       isBusy() to be false and the mouse button to be up
//   change                              { ids: Set of new or changed files, removed: Set, own: Set, has(id), any(test) }, see contentChange.js
//   askConflict({ ids, take, keep })    a document changed that has unsaved edits here: the user chooses
//   restartPage({ why, unsaved, view }) starts the page again, for what cannot be taken over while it runs: at once, or
//                                       when the user says so if unsaved edits would be lost; view() is kept for
//   keptView()                          what view() returned before the restart, once; null after a normal start
//   keepPlace(root, render)             render() with the scrolling and the opened sections of root as they were
//
// Tools that draw with the game's code use liveEngine.js, which has the running game follow too.

import { pageId, refreshIndex, loadIndex } from './contentClient.js';
import { changeFor, indexIdOf } from './contentChange.js';

const SETTLE_MS = 150;
const RETRY_MS = 2000;
const WAIT_MS = 200;
const TOLD_MS = 6000;
const VIEW_KEY = `skrot.live.view:${location.pathname}`;
const NAMES_SHOWN = 3;

// ---------------------------------------------------------------------------------------------- messages

let panel = null;
const notices = new Map(); // key -> element

function messagePanel() {
	if (panel) return panel;
	const style = document.createElement('style');
	style.textContent = `
		#live-messages { position: fixed; right: 12px; bottom: 12px; width: 320px; max-width: calc(100vw - 24px); z-index: 1000;
			display: flex; flex-direction: column; gap: 8px; font: 13px/1.35 -apple-system, "Segoe UI", Roboto, sans-serif; color: #e5e7eb; }
		#live-messages > div { background: rgba(17, 24, 39, 0.97); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 6px; padding: 8px 10px; overflow-wrap: anywhere; }
		#live-messages .live-ask { border-color: #d97706; }
		#live-messages .live-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
		#live-messages button { font: inherit; color: inherit; background: #1f2937; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 4px; padding: 4px 8px; cursor: pointer; width: auto; }
		#live-messages button:hover { background: #0b7082; }`;
	document.head.append(style);
	panel = document.createElement('div');
	panel.id = 'live-messages';
	panel.setAttribute('role', 'status');
	document.body.append(panel);
	return panel;
}

/** A message in the corner; with actions ([label, run]) it stays until one is chosen. The same key replaces it. */
function notice(key, text, actions = null) {
	closeNotice(key);
	const box = document.createElement('div');
	box.textContent = text;
	notices.set(key, box);
	if (actions) {
		box.className = 'live-ask';
		const row = document.createElement('div');
		row.className = 'live-actions';
		for (const [label, run] of actions) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = label;
			button.addEventListener('click', () => { closeNotice(key); run(); });
			row.append(button);
		}
		box.append(row);
	} else {
		setTimeout(() => { if (notices.get(key) === box) closeNotice(key); }, TOLD_MS);
	}
	messagePanel().append(box);
}

function closeNotice(key) {
	notices.get(key)?.remove();
	notices.delete(key);
}

/** "a, b and 5 more"; of a document and its entries only the document is named. */
function namesOf(ids) {
	const names = [...new Set([...ids].map((id) => id.split('__')[0]))];
	const more = names.length - NAMES_SHOWN;
	return more > 0 ? `${names.slice(0, NAMES_SHOWN).join(', ')} and ${more} more` : names.join(', ');
}

/** ids: documents with unsaved edits here that changed on disk. take(): show the new version; keep(): go on with these. */
function askConflict({ ids, take, keep = () => {} }) {
	const names = [...ids].join(', ');
	notice(`conflict ${names}`, `${names} changed outside this tool, and you have unsaved changes to it here.`, [['Use the new version', take], ['Keep mine', keep]]);
}

// ---------------------------------------------------------------------------------------------- following

let pointerDown = false;
window.addEventListener('pointerdown', () => { pointerDown = true; }, true);
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => { pointerDown = false; }, true);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function usesCode(rel) {
	if (!rel.startsWith('tools/')) return true;
	return performance.getEntriesByType('resource').some(({ name }) => name.endsWith('/' + rel));
}

function followContent({ update, isBusy = () => false }) {
	let writers = new Map();
	let timer = null, running = false, again = false;

	function schedule() {
		clearTimeout(timer);
		timer = setTimeout(run, SETTLE_MS);
	}

	async function run() {
		if (running) {
			again = true;
			return;
		}
		running = true;
		try {
			while (pointerDown || isBusy()) await pause(WAIT_MS);
			const wrote = writers;
			writers = new Map();
			const change = changeFor(await refreshIndex(), wrote, pageId);
			if (change.ids.size || change.removed.size || change.own.size) await update(change);
		} catch (error) {
			console.error('Live update:', error);
			notice('failed', `Could not take over a change: ${error.message}`, [['Reload', () => location.reload()], ['Close', () => {}]]);
		}
		running = false;
		if (again) {
			again = false;
			schedule();
		}
	}

	function onMessage({ url, removed, by, code }) {
		if (code) {
			if (code.some(usesCode)) notice('code', 'The code of this tool changed.', [['Reload', () => restartPage({ why: [], ...restartOptions })], ['Later', () => {}]]);
			return;
		}
		const rel = url || removed;
		if (!rel) return;
		const id = indexIdOf(rel);
		if (!writers.has(id)) writers.set(id, new Set());
		writers.get(id).add(by);
		schedule();
	}

	function connect() {
		const socket = new WebSocket(location.origin.replace(/^http/, 'ws'));
		socket.onopen = schedule; // what changed before, or while it was away
		socket.onmessage = (message) => onMessage(JSON.parse(message.data));
		socket.onclose = () => setTimeout(connect, RETRY_MS);
	}

	loadIndex().then(connect, connect);
}

/** Says what the tool now shows differently. */
function tellUpdated(ids) {
	if (ids.size) notice('updated', `Updated: ${namesOf(ids)}`);
}

// ---------------------------------------------------------------------------------------------- starting again

let restarting = false;
let restartOptions = {};

/** How a page restarts when its code changed: {unsaved, view} as for restartPage. */
function setRestart(options) {
	restartOptions = options;
}

// The tools ask before a page with unsaved edits is left: here the user has already chosen.
window.addEventListener('beforeunload', (e) => { if (restarting) e.stopImmediatePropagation(); }, true);

function restart(view) {
	restarting = true;
	try { sessionStorage.setItem(VIEW_KEY, JSON.stringify(view ? view() : {})); } catch (e) { /* it starts as usual */ }
	location.reload();
}

function restartPage({ why, unsaved = () => false, view }) {
	if (restarting) return;
	if (unsaved()) {
		const what = why.length ? `${namesOf(why)} changed` : 'The code of this tool changed';
		notice('restart', `${what}. Showing it needs a reload, and you have unsaved changes here.`, [['Reload, drop my changes', () => restart(view)], ['Not now', () => {}]]);
		return;
	}
	// A page in the background waits until it is looked at: many tools may be open.
	if (!document.hidden) return restart(view);
	document.addEventListener('visibilitychange', () => restartPage({ why, unsaved, view }), { once: true });
}

const kept = (() => {
	try {
		const text = sessionStorage.getItem(VIEW_KEY);
		sessionStorage.removeItem(VIEW_KEY);
		return text && JSON.parse(text);
	} catch (e) {
		return null;
	}
})();

const keptView = () => kept;

// ---------------------------------------------------------------------------------------------- helpers

const detailsOf = (root) => [...root.querySelectorAll('details')];
const placeOf = (root) => ({ top: root.scrollTop, open: detailsOf(root).map((d) => d.open) });

function setPlace(root, { top, open }) {
	const details = detailsOf(root);
	if (details.length === open.length) details.forEach((d, i) => { d.open = open[i]; });
	root.scrollTop = top;
}

async function keepPlace(root, render) {
	const place = placeOf(root);
	await render();
	setPlace(root, place);
}

export { followContent, askConflict, tellUpdated, setRestart, restartPage, keptView, placeOf, setPlace, keepPlace };
