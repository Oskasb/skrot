// Content files in data/json use the Mimir-style envelope (see tools/content/README.md):
//
//   { "_meta": { "$schema": "urn:skrot:...", ... }, "data": { "id": "<file name>", ...fields } }
//   { "_meta": { ... },                             "data": { "id": "<file name>", "items": [ ... ] } }
//
// Game code predates the envelope and expects a file's payload as it was before: the object without
// `id`, or the array. The JSON pipe unwraps every loaded file here, so all loaders keep working.
// Anything that is not an envelope (index.json, legacy files) passes through unchanged.

function isContentEnvelope(json) {
    return !!json && typeof json === 'object' && !Array.isArray(json)
        && !!json._meta && typeof json._meta === 'object'
        && !!json.data && typeof json.data === 'object' && !Array.isArray(json.data)
        && typeof json.data.id === 'string';
}

function unwrapContentEnvelope(json) {
    if (!isContentEnvelope(json)) return json;
    const data = json.data;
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

export { isContentEnvelope, unwrapContentEnvelope }
