import { ExpandingPool } from "./ExpandingPool.js";

let pools = {}
const poolOfClass = new Map();
let stats = {};

/** classes: { name: class }, the name being what poolFetch is asked for. (A class's own name is shortened in the published code.) */
function registerPools(classes) {
    for (const dataKey in classes) {
        const DataObj = classes[dataKey];
        if (pools[dataKey]) continue;
        pools[dataKey] = new ExpandingPool(dataKey, (key, cb) => cb(new DataObj()));
        poolOfClass.set(DataObj, pools[dataKey]);
    }
}

let fetched = null;
let fetcher = function(entry) {
    fetched = entry;
}

function poolFetch(dataKey) {
   // if (!pools[dataKey])

    pools[dataKey].getFromExpandingPool(fetcher)
    let entry = fetched;
    fetched = null;
    if (!entry) {
        console.log("fetcher() is giving nothing... fix!")
    }
    entry.poolFetched = true;
    return entry;
}

function poolReturn(entry) {
    if (entry === null) {
        console.log("null entry returned to pool, assume double tap")
        return;
    }
    poolOfClass.get(entry.constructor).returnToExpandingPool(entry)
}

export {
    registerPools,
    poolFetch,
    poolReturn
}