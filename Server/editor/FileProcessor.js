// Keeps the content index (data/json/index.json) up to date with the files under data/ while the server runs, and
// tells the open pages which files changed. See tools/content/contentIndex.js.

import path from 'node:path';
import {BUNDLE_FILE, ContentIndex, GENERATED, INDEX_FILE, entryOf} from "../../tools/content/contentIndex.js";
import {sendToClients} from "./EditorFunctions.js";

const SETTLE_MS = 200; // a file is often written in several steps

let contentIndex = null;
let scanTimeout = null;

/** Index what changed on disk and tell the pages. Only files with another date or size are read. */
function refreshIndex(announce) {
    clearTimeout(scanTimeout);
    scanTimeout = null;
    const {changed, removed} = contentIndex.scan();
    if (changed.length === 0 && removed.length === 0) return;
    contentIndex.writeIndex();
    console.log("Content index:", contentIndex.files.size, "files,", changed.length, "new or changed,", removed.length, "removed");
    if (announce === false) return;
    for (const rel of changed) {
        const {name, entry} = entryOf(rel);
        sendToClients(JSON.stringify({url: rel, entry: [name, entry.format, entry.path, entry.root, entry.folder], hash: contentIndex.hashOf(rel)}));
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
        onIndexCB(contentIndex);
    }
}

export {FileProcessor, generatedContent}
