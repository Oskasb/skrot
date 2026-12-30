import {getConfigs, onDataIndexReady} from "../utils/DataUtils.js";
import {jsonAsset} from "../utils/AssetUtils.js";
import {mergeInto} from "../utils/ObjectUtils.js";

// Config docs (data/json/**, looked up by id in data/json/index.json) applied over code defaults. One path for every
// subsystem: requests made before the index has loaded wait for it; a doc missing from the index is skipped with a
// warning (the code defaults stay); apply runs on load and again on every hot reload, and an apply that throws is
// reported without breaking the caller.

/** True when the data index has an entry for the doc (jsonAsset of an unindexed doc would throw). */
function isDocIndexed(id) {
    const configs = getConfigs();
    return !!(configs && configs.files && configs.files['json'] && configs.files['json'][id]);
}

/** apply(data) for the doc now and on every reload; onMissing() if the doc is not in the index. */
function loadDoc(id, apply, onMissing) {
    onDataIndexReady(function() {
        if (!isDocIndexed(id)) {
            console.warn(`Config doc ${id} is not in the data index: using the code defaults`);
            if (onMissing) onMissing();
            return;
        }
        jsonAsset(id, function(data) {
            try {
                apply(data);
            } catch (e) {
                console.warn(`Config doc ${id} could not be applied: using the code defaults`, e);
            }
        });
    });
}

/**
 * Merge a doc into target (in place) on load and on every reload: onReady(target) the first time, onChange(target)
 * after. Modules keep a reference to target and read the current values. A doc missing from the index is ready at
 * once with the code defaults in target.
 */
function followDoc(id, target, onReady, onChange) {
    let first = true;
    loadDoc(id, function(data) {
        mergeInto(target, data);
        if (first) {
            first = false;
            if (onReady) onReady(target);
        } else if (onChange) {
            onChange(target);
        }
    }, function() {
        first = false;
        if (onReady) onReady(target);
    });
}

/**
 * A getter for target that follows the doc from the first call on (so modules can make getters at load time,
 * before the data index exists). onApply(target) after each merge.
 */
function lazyDoc(id, target, onApply) {
    let requested = false;
    return function() {
        if (!requested) {
            requested = true;
            followDoc(id, target, onApply, onApply);
        }
        return target;
    };
}

export { isDocIndexed, loadDoc, mergeInto, followDoc, lazyDoc };
