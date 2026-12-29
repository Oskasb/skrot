// Content documents in data/json (see tools/content/README.md):
//
//   { "_meta": { "$schema": "urn:skrot:...", ... }, "data": { "id": "<file name>", ...fields } }
//   { "_meta": { ... },                             "data": { "id": "<file name>", "items": [ ... ] } }
//
// List entries are atomic documents of their own. A list holds their ids, and an entry's data.id is its
// parent's data.id + "__" + a name for the entry; the entry's own id is kept in data.entry_id, at the place
// where the entry had its "id". An entry file lives in a folder named after its parent:
//
//   .../points/points_b52_engines.json                                   { "items": ["points_b52_engines__engine_a", ...] }
//   .../points/points_b52_engines/points_b52_engines__engine_a.json      { "id": "points_b52_engines__engine_a", "entry_id": "ENGINE_A", ... }
//
// Game code predates both: it expects a file's payload as it was, with lists inline. assemblePayload()
// puts every entry back in place and unwraps the envelope (the object without "id", or the "items" array).
// It is pure and shared by the client (JsonPipe) and the Node tools (audit, migration, tests).

const ENTRY_SEPARATOR = '__';

function isContentEnvelope(json) {
    return !!json && typeof json === 'object' && !Array.isArray(json)
        && !!json._meta && typeof json._meta === 'object'
        && !!json.data && typeof json.data === 'object' && !Array.isArray(json.data)
        && typeof json.data.id === 'string';
}

/** True when value names an entry document of the document docId. */
function isEntryRef(value, docId) {
    return typeof value === 'string' && value.length > docId.length + ENTRY_SEPARATOR.length
        && value.startsWith(docId + ENTRY_SEPARATOR);
}

/** The data.id of the document an entry belongs to, or null for a top-level document. */
function parentIdOf(entryId) {
    const i = entryId.lastIndexOf(ENTRY_SEPARATOR);
    return i > 0 ? entryId.slice(0, i) : null;
}

/** The URL of an entry document, derived from its parent's URL. */
function entryUrl(parentUrl, entryId) {
    return parentUrl.replace(/\.json$/i, '') + '/' + entryId + '.json';
}

/** The entry ids a document references directly (list elements that are its own entry refs). */
function directEntryRefs(envelope) {
    const docId = envelope.data.id;
    const out = [];
    const walk = function(node) {
        if (Array.isArray(node)) {
            for (let i = 0; i < node.length; i++) {
                if (isEntryRef(node[i], docId)) out.push(node[i]);
                else walk(node[i]);
            }
        } else if (node && typeof node === 'object') {
            for (const key in node) walk(node[key]);
        }
    };
    walk(envelope.data);
    return out;
}

function inlineEntries(node, docId, getEnvelope) {
    if (Array.isArray(node)) {
        return node.map(function(element) {
            return isEntryRef(element, docId) ? entryObject(element, getEnvelope) : inlineEntries(element, docId, getEnvelope);
        });
    }
    if (node && typeof node === 'object') {
        const out = {};
        for (const key in node) out[key] = inlineEntries(node[key], docId, getEnvelope);
        return out;
    }
    return node;
}

function entryObject(entryId, getEnvelope) {
    const envelope = getEnvelope(entryId);
    if (!isContentEnvelope(envelope)) {
        throw new Error('Missing entry document ' + entryId);
    }
    const data = inlineEntries(envelope.data, entryId, getEnvelope);
    const out = {};
    for (const key in data) {
        if (key === 'id') continue;
        if (key === 'entry_id') out.id = data.entry_id;
        else out[key] = data[key];
    }
    return out;
}

function unwrapData(data) {
    const keys = Object.keys(data);
    if (keys.length === 2 && Array.isArray(data.items)) {
        return data.items;
    }
    const payload = {};
    for (let i = 0; i < keys.length; i++) {
        if (keys[i] !== 'id') payload[keys[i]] = data[keys[i]];
    }
    return payload;
}

/**
 * The payload game code expects for a loaded file: entries inlined, envelope removed.
 * getEnvelope(entryId) returns the entry document (synchronously; load them first with directEntryRefs).
 * Anything that is not an envelope (index.json, legacy files) is returned unchanged.
 */
function assemblePayload(json, getEnvelope) {
    if (!isContentEnvelope(json)) return json;
    return unwrapData(inlineEntries(json.data, json.data.id, getEnvelope || function(id) {
        throw new Error('No loader for entry document ' + id);
    }));
}

/** Unwrap a document that has no entries (kept for callers that never load entries). */
function unwrapContentEnvelope(json) {
    return assemblePayload(json);
}

export {
    ENTRY_SEPARATOR,
    isContentEnvelope,
    isEntryRef,
    parentIdOf,
    entryUrl,
    directEntryRefs,
    assemblePayload,
    unwrapContentEnvelope
}
