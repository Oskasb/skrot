// Keeps the content index (data/json/index.json) up to date with the files under data/ while the server runs, and
// tells the open pages which files changed. See tools/content/contentIndex.js.
//
// Messages, one per file (the game and, through tools/shared/liveContent.js, the tools):
//   {url, entry: [name, format, path, root, folder], hash, by}   new or changed; url: its path under data/
//   {removed: path under data/, by}
//   {code: [path, ...]}                                           code of the pages changed (client/, tools/, html/)
// by: the page that wrote it through the tool API (its X-Skrot-Page header), null for everyone else: an editor, git.

import fs from 'node:fs';
import path from 'node:path';
import {BUNDLE_FILE, ContentIndex, GENERATED, INDEX_FILE, entryOf} from "../../tools/content/contentIndex.js";
import {sendToClients} from "./EditorFunctions.js";

const SETTLE_MS = 200; // a file is often written in several steps
const JUST_WRITTEN_MS = 10000;
const CODE_FOLDERS = ['client', 'tools', 'html', 'skrot/html'];
const PAGE_CODE = /\.(js|css|html)$/;
const SERVER_CODE = /^tools\/(content|launcher\/routes)/;

let contentIndex = null;
let scanTimeout = null;
const changeListeners = [];

/** listener() after files under data/ changed. */
function onContentChanged(listener) {
    changeListeners.push(listener);
}

/** Index what changed on disk and tell the pages. Only files with another date or size are read. */
function refreshIndex(announce, by = null) {
    clearTimeout(scanTimeout);
    scanTimeout = null;
    const {changed, removed} = contentIndex.scan();
    if (changed.length === 0 && removed.length === 0) return;
    contentIndex.writeIndex();
    console.log("Content index:", contentIndex.files.size, "files,", changed.length, "new or changed,", removed.length, "removed");
    for (const listener of changeListeners) listener();
    if (announce === false) return;
    for (const rel of changed) {
        const {name, entry} = entryOf(rel);
        sendToClients(JSON.stringify({url: rel, entry: [name, entry.format, entry.path, entry.root, entry.folder], hash: contentIndex.hashOf(rel), by}));
    }
    for (const rel of removed) sendToClients(JSON.stringify({removed: rel, by}));
}

/** Runs write(), which changes files under data/ for a page, and tells everyone that it was this page (by). */
function writeAs(by, write) {
    if (contentIndex === null) return write();
    if (scanTimeout !== null) refreshIndex(); // someone else's change, just before
    try {
        return write();
    } finally {
        refreshIndex(true, by);
    }
}

/** Windows reports files that were only read, too. */
function isJustWritten(file) {
    try {
        return Date.now() - fs.statSync(file).mtimeMs < JUST_WRITTEN_MS;
    } catch {
        return false; // gone
    }
}

/** Tells the pages when code they may have loaded changed: they cannot take it over, only start again. */
function watchCode(server) {
    const changed = new Set();
    let timeout = null;
    const send = () => {
        sendToClients(JSON.stringify({code: [...changed]}));
        changed.clear();
    };
    for (const folder of CODE_FOLDERS) {
        const dir = server.resolvePath(folder);
        if (!server.existsSync(dir)) continue;
        server.watch(dir, {recursive: true}, (event, filename) => {
            const rel = folder + '/' + String(filename).split(path.sep).join('/');
            if (!filename || !PAGE_CODE.test(rel) || SERVER_CODE.test(rel) || !isJustWritten(server.resolvePath(rel))) return;
            changed.add(rel);
            clearTimeout(timeout);
            timeout = setTimeout(send, SETTLE_MS);
        });
    }
}

/**
 * The index or the bundle when a request is for one, else null. A change still waiting to settle is indexed first, so a
 * page that loads right after a save gets the saved content.
 */
function generatedContent(pathname) {
    if (contentIndex === null) return null;
    const isIndex = pathname === '/data/' + INDEX_FILE;
    if (!isIndex && pathname !== '/data/' + BUNDLE_FILE) return null;
    if (scanTimeout !== null) refreshIndex();
    return isIndex ? contentIndex.indexText() : contentIndex.bundleText();
}

class FileProcessor {
    initContentData(server, onIndexCB) {
        const dataDir = server.resolvePath('./data');
        contentIndex = new ContentIndex(dataDir);
        refreshIndex(false);
        server.watch(dataDir, {recursive: true}, function(event, filename) {
            if (filename && GENERATED.has(String(filename).split(path.sep).join('/'))) return;
            clearTimeout(scanTimeout);
            scanTimeout = setTimeout(refreshIndex, SETTLE_MS);
        });
        watchCode(server);
        onIndexCB(contentIndex);
    }
}

export {FileProcessor, generatedContent, writeAs, onContentChanged}
