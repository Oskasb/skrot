// Plain object helpers with no imports (safe for modules that must not pull in the asset system).

function isPlainObject(value) {
    return value !== null && typeof (value) === 'object' && !Array.isArray(value);
}

/** Copy data into target in place: nested objects key by key, arrays and values replace, `id` skipped. */
function mergeInto(target, data) {
    for (const key in data) {
        if (key === 'id') continue;
        if (isPlainObject(data[key]) && isPlainObject(target[key])) {
            mergeInto(target[key], data[key]);
        } else {
            target[key] = data[key];
        }
    }
    return target;
}

/** fn wrapped so that only its first call runs (jsonAsset callbacks fire again on every hot reload). */
function once(fn) {
    let done = false;
    return function(...args) {
        if (done) return;
        done = true;
        fn(...args);
    };
}

export { isPlainObject, mergeInto, once };
