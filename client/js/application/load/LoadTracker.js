// What the application is loading, for whom, and how far it has come. Pure (no DOM, no three): DomLoadProgress draws
// it, the tests run it in node.
//
// Scopes: everything loaded belongs to a LoadScope with a name: a scenario, and in it the terrain and each vehicle.
// A scope is open until its owner calls seal() ("nothing more will be asked for") and all it waits for has arrived.
//
// A file belongs to the scope that was current when it was requested. The current scope follows the callbacks: what a
// loaded document asks for in turn is requested in the scope of the document. So only the code that starts something
// opens a scope (scope.run(fn)); the code in between needs no knowledge of it. After a timer or a promise the current
// scope is gone: keep it (currentScope()) and go back with runInScope().
//
//   file  a request, counted in the progress: beginLoad(kind, name) -> {progress, complete, fail}
//   wait  a subscriber of something that may already be loading for another scope (a material two vehicles share):
//         waitInScope(name, callback). Not counted, but the scope is not done before the callback has run.
//   hold  a step that is not a file (a timer, a physics engine): scope.hold(name) -> release()
//
// Streams are scopes that never end: loading that follows the camera and never blocks anything (terrain pages). Their
// counts start over each time they have caught up. Files requested outside every scope go to the stream "background".
//
// The number of files is only known once the documents naming them have loaded. The total of the last time (setStorage)
// is used until then, and the shown progress never goes back.

const WEIGHT = {json: 1, hchunk: 2, gchunk: 2, png: 12, glb: 12, r32: 40, index: 10};
const STALL_MS = 10000;     // nothing arrived for this long: the scope is shown as waiting
const LONG_FRAME_MS = 100;  // a frame this long while loading counts as a hitch
const UNKNOWN_SCOPE_UNITS = 200; // an announced scope never loaded before
const MAX_RECORDS = 6000;

const now = () => performance.now();
const weightOf = (kind) => WEIGHT[kind] || 1;

const tracker = {
    states: [],         // the application states entered: {name, at}
    roots: [],          // open scopes without a parent
    streams: new Map(),
    ended: [],          // records of the scopes that ended, for report()
    files: [],          // records of the files that ended
    listeners: []
};

let current = null;
let storage = null;
let expectedUnits = {};
const seen = new Set();   // scopes opened before in this session: their files are in memory, no total to expect

function notify() {
    for (const listener of tracker.listeners) listener();
}

/** Called when something starts loading, a scope ends or the state changes. */
function onLoadActivity(listener) {
    tracker.listeners.push(listener);
}

/** Where the totals are kept between sessions: {load() -> object or null, save(object)}. */
function setLoadStorage(store) {
    storage = store;
    expectedUnits = store.load() || {};
}

class LoadScope {
    constructor(kind, id, label, parent, stream) {
        this.kind = kind;
        this.id = id;
        this.label = label;
        this.parent = parent;
        this.stream = !!stream;
        this.state = 'loading'; // done, failed
        this.sealed = false;
        this.children = [];
        this.pending = new Set();
        this.failed = [];
        this.startedAt = now();
        this.endedAt = null;
        this.lastActivity = this.startedAt;
        this.hitches = 0;
        this.longestFrame = 0;
        this.shown = 0;
        this.resetCounts();
        const key = kind + ':' + id;
        this.expected = stream || seen.has(key) ? 0 : expectedUnits[key] || 0;
        this.remember = !stream && !seen.has(key);
        seen.add(key);
    }

    resetCounts() {
        this.units = 0;
        this.unitsDone = 0;
        this.fileCount = 0;
        this.filesDone = 0;
        this.bytes = 0;
        this.queued = 0;
        this.announced = 0;
        this.shown = 0;
    }

    /** Runs fn with this as the current scope. */
    run(fn) {
        return runInScope(this, fn);
    }

    /** Files that are known to follow (chunks of a grid): begin them with fromQueue. */
    queue(count) {
        this.queued = count;
        if (count) notify();
    }

    /**
     * Scopes [{kind, id}] that will be opened in this one later: the progress leaves room for them, as large as they
     * were last time. Call again as they are opened.
     */
    announce(list) {
        this.announced = list.reduce((sum, {kind, id}) => sum + (expectedUnits[kind + ':' + id] || UNKNOWN_SCOPE_UNITS), 0);
    }

    /** Keeps the scope open until the returned function is called. */
    hold(name) {
        const item = {wait: true, name};
        this.pending.add(item);
        return () => this.settle(item);
    }

    /** The owner asks for nothing more: the scope ends when everything has arrived. */
    seal() {
        this.sealed = true;
        this.check();
    }

    settle(item) {
        if (!this.pending.delete(item)) return;
        this.touch();
        this.check();
    }

    touch() {
        for (let scope = this; scope; scope = scope.parent) scope.lastActivity = now();
    }

    check() {
        if (this.state !== 'loading') return;
        const filesPending = [...this.pending].some((item) => !item.wait);
        if (this.stream) {
            if (!filesPending && !this.queued && this.units) {
                record(this, 'streamed');
                this.resetCounts();
                this.failed = [];
                this.hitches = this.longestFrame = 0;
            }
            return;
        }
        if (!this.sealed || filesPending || this.queued || this.children.some((child) => child.state === 'loading')) return;
        // What waits for a file that failed never arrives.
        if (this.pending.size && !this.failed.length) return;
        this.end(this.failed.length ? 'failed' : 'done');
    }

    end(state) {
        this.state = state;
        this.endedAt = now();
        const total = this.count();
        if (this.remember && state === 'done' && total.units && !this.children.some((child) => child.state === 'failed')) {
            expectedUnits[this.kind + ':' + this.id] = total.units;
            if (storage) storage.save(expectedUnits);
        }
        record(this, state);
        const at = tracker.roots.indexOf(this);
        if (at !== -1) tracker.roots.splice(at, 1);
        if (this.onEnd) this.onEnd(this);
        if (this.parent) this.parent.check();
        notify();
    }

    /** Units, files and bytes of the scope and the scopes in it. */
    count() {
        const own = {units: this.units + this.announced + this.queued * weightOf('hchunk'), unitsDone: this.unitsDone, files: this.fileCount + this.queued, filesDone: this.filesDone, bytes: this.bytes};
        for (const item of this.pending) {
            if (!item.wait && item.total) own.unitsDone += item.weight * Math.min(1, item.loaded / item.total);
        }
        for (const child of this.children) {
            const c = child.count();
            own.units += child.state === 'loading' ? Math.max(c.units, child.expected) : c.units;
            for (const key of ['unitsDone', 'files', 'filesDone', 'bytes']) own[key] += c[key];
        }
        return own;
    }

    /** 0..1, never going back; 1 only when the scope is done. */
    progress() {
        if (this.state === 'done') return 1;
        const c = this.count();
        const total = Math.max(c.units, this.expected);
        if (total) this.shown = Math.max(this.shown, Math.min(0.99, c.unitsDone / total));
        return this.shown;
    }

    isBusy() {
        return this.state === 'loading' && (!this.stream || this.queued > 0 || this.pending.size > 0);
    }

    isStalled() {
        return this.isBusy() && now() - this.lastActivity > STALL_MS;
    }

    /** Names of what the scope and the scopes in it wait for. */
    waitingFor(list = []) {
        for (const item of this.pending) list.push(item.wait ? item.name : `${item.name}.${item.kind}`);
        for (const child of this.children) if (child.state === 'loading') child.waitingFor(list);
        return list;
    }
}

function record(scope, state) {
    const c = scope.count();
    tracker.ended.push({
        kind: scope.kind, name: scope.label, in: scope.parent ? scope.parent.label : '', state,
        start: Math.round(scope.startedAt), ms: Math.round((scope.endedAt || now()) - scope.startedAt),
        files: c.files, KB: Math.round(c.bytes / 1024), failed: scope.failed.length,
        hitches: scope.hitches, longestFrameMs: Math.round(scope.longestFrame)
    });
    if (tracker.ended.length > MAX_RECORDS) tracker.ended.shift();
}

function currentScope() {
    return current;
}

function runInScope(scope, fn) {
    const before = current;
    current = scope && scope.state === 'loading' ? scope : null;
    try {
        return fn();
    } finally {
        current = before;
    }
}

/** Opens a scope, by default in the current one; parent null: on its own. */
function openScope(kind, id, label, parent = current) {
    const scope = new LoadScope(kind, id, label || id, parent && parent.state === 'loading' && !parent.stream ? parent : null, false);
    if (scope.parent) scope.parent.children.push(scope);
    else tracker.roots.push(scope);
    notify();
    return scope;
}

function streamScope(id, label) {
    if (!tracker.streams.has(id)) tracker.streams.set(id, new LoadScope('stream', id, label, null, true));
    return tracker.streams.get(id);
}

/**
 * A file is requested for a scope (default the current one). Returns {progress(loaded, total), complete(fn, bytes),
 * fail(error)}: complete runs fn, which hands the file on, in the scope.
 */
function beginLoad(kind, name, scope = current, fromQueue = false) {
    if (!scope || scope.state !== 'loading') scope = streamScope('background', 'Background');
    if (scope.stream && !scope.units) scope.startedAt = now();
    const item = {kind, name, weight: weightOf(kind), loaded: 0, total: 0, start: now()};
    if (fromQueue && scope.queued) scope.queued--;
    scope.pending.add(item);
    scope.units += item.weight;
    scope.fileCount++;
    scope.touch();
    notify();

    let open = true;
    function close(ok, bytes) {
        open = false;
        scope.unitsDone += item.weight;
        scope.filesDone++;
        scope.bytes += bytes || item.loaded || 0;
        tracker.files.push({kind, name, scope: scope.label, ok, start: Math.round(item.start), ms: Math.round(now() - item.start), KB: Math.round((bytes || item.loaded || 0) / 1024)});
        if (tracker.files.length > MAX_RECORDS) tracker.files.shift();
    }
    return {
        progress(loaded, total) {
            item.loaded = loaded;
            item.total = total || 0;
            scope.touch();
        },
        complete(fn, bytes) {
            if (!open) return fn ? runInScope(scope, fn) : undefined;
            close(true, bytes);
            try {
                return fn ? runInScope(scope, fn) : undefined;
            } finally {
                scope.settle(item);
            }
        },
        fail(error) {
            if (!open) return;
            close(false, 0);
            scope.failed.push(`${name}.${kind}`);
            console.error(`Load failed: ${name}.${kind} (${scope.label})`, error);
            scope.settle(item);
        }
    };
}

/** callback for a subscription: the current scope waits for its first call, and every call runs in that scope. */
function waitInScope(name, callback) {
    const scope = current;
    if (!scope) return callback;
    const release = scope.hold(name);
    return function(...args) {
        try {
            return runInScope(scope, () => callback(...args));
        } finally {
            release();
        }
    };
}

/** The application reaches a state ("Ready", "Playing Pilot"). */
function enterState(name) {
    tracker.states.push({name, at: Math.round(now())});
    notify();
}

function currentState() {
    return tracker.states.length ? tracker.states[tracker.states.length - 1].name : '';
}

/** Open root scopes and the streams at work. */
function activeScopes() {
    return [...tracker.roots, ...[...tracker.streams.values()].filter((stream) => stream.isBusy())];
}

/** A frame took ms: long ones count as hitches of everything that is loading. */
function noteFrame(ms) {
    const mark = (scope) => {
        scope.longestFrame = Math.max(scope.longestFrame, ms);
        if (ms >= LONG_FRAME_MS) scope.hitches++;
        scope.children.forEach((child) => { if (child.state === 'loading') mark(child); });
    };
    activeScopes().forEach(mark);
}

/** The states, scopes and slowest files so far, as tables in the console. */
function loadReport() {
    console.table(tracker.states);
    console.table(tracker.ended);
    console.table([...tracker.files].sort((a, b) => b.ms - a.ms).slice(0, 25));
    return {states: tracker.states, scopes: tracker.ended, files: tracker.files, active: activeScopes().map((s) => ({name: s.label, progress: s.progress(), waitingFor: s.waitingFor()}))};
}

export {
    onLoadActivity, setLoadStorage, currentScope, runInScope, openScope, streamScope, beginLoad, waitInScope,
    enterState, currentState, activeScopes, noteFrame, loadReport
};
