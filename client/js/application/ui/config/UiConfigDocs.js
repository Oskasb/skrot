import {jsonAsset} from "../../utils/AssetUtils.js";
import {getConfigs} from "../../utils/DataUtils.js";

// Loads the UI config docs (data/json/ui/config/*.json) through jsonAsset, so they hot-reload.
// Callers keep a code copy of every value and pass an apply(data) that overwrites it; apply runs again on each
// reload. A doc that is missing from data/json/index.json is skipped with a warning (the code copy stays), and a
// request made before the index has loaded waits for it.

const RETRY_MS = 250;
let pending = [];
let retryTimeout = null;

function indexLoaded() {
    let configs = getConfigs();
    return !!(configs && configs.files && configs.files['json']);
}

function requestDoc(id, apply) {
    if (!getConfigs().files['json'][id]) {
        console.warn("UI config doc missing from the index, using code defaults:", id);
        return;
    }
    try {
        jsonAsset(id, function(data) {
            try {
                apply(data);
            } catch (e) {
                console.warn("UI config doc could not be applied, using code defaults:", id, e);
            }
        });
    } catch (e) {
        console.warn("UI config doc failed to load, using code defaults:", id, e);
    }
}

function flushPending() {
    retryTimeout = null;
    if (!indexLoaded()) {
        retryTimeout = setTimeout(flushPending, RETRY_MS);
        return;
    }
    let list = pending;
    pending = [];
    for (let i = 0; i < list.length; i++) {
        requestDoc(list[i][0], list[i][1]);
    }
}

function loadUiConfig(id, apply) {
    if (indexLoaded()) {
        requestDoc(id, apply);
        return;
    }
    pending.push([id, apply]);
    if (retryTimeout === null) {
        retryTimeout = setTimeout(flushPending, RETRY_MS);
    }
}

function isPlainObject(value) {
    return value !== null && typeof (value) === 'object' && !Array.isArray(value);
}

// Copies the doc's values into the code copy in place, so modules holding a reference to it see them. Nested objects
// merge key by key; arrays and plain values replace.
function mergeInto(target, data) {
    for (let key in data) {
        if (key === 'id') {
            continue;
        }
        if (isPlainObject(data[key]) && isPlainObject(target[key])) {
            mergeInto(target[key], data[key]);
        } else {
            target[key] = data[key];
        }
    }
}

// Returns a getter for a config object: the code copy, into which the doc is merged once it loads. The doc is
// requested on the first call, so modules can create getters at load time without touching the asset system.
function lazyUiConfig(id, codeCopy, onApply) {
    let requested = false;
    return function() {
        if (!requested) {
            requested = true;
            loadUiConfig(id, function(data) {
                mergeInto(codeCopy, data);
                if (typeof (onApply) === 'function') {
                    onApply(codeCopy);
                }
            });
        }
        return codeCopy;
    }
}

export {loadUiConfig, lazyUiConfig}
