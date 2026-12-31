import {activeScopes, currentState, noteFrame, onLoadActivity} from "../../load/LoadTracker.js";

// Shows what loads (LoadTracker): the application state and a bar per scope at the top of the page, only while
// something is loading. The scopes in a scope are listed under it, the background streams as thin bars. The arrow
// opens the list of files being waited for. The start screen's own bar (#load_splash) follows the first scope.

const UPDATE_MS = 100;
const SHOW_AFTER_MS = 300;   // shorter loads show nothing
const LINGER_MS = 1200;      // an ended row stays this long, a failed one longer
const LINGER_FAILED_MS = 10000;
const MAX_WAITING = 14;

let panel = null;
let list = null;
let stateText = null;
let waitingText = null;
let open = false;
let running = false;
let lastFrame = 0;
let lastUpdate = 0;
const rows = new Map(); // scope -> {row, label, fill, info}

function element(tag, className, parent) {
    const el = document.createElement(tag);
    el.className = className;
    if (parent) parent.appendChild(el);
    return el;
}

function createPanel() {
    const link = element('link', '', document.head);
    link.rel = 'stylesheet';
    link.href = new URL('../../../../../html/css/load_progress.css', import.meta.url).href;
    panel = element('div', 'load_progress');
    panel.hidden = true;
    const head = element('div', 'load_progress_head', panel);
    stateText = element('span', 'load_progress_state', head);
    const toggle = element('button', 'load_progress_toggle', head);
    toggle.type = 'button';
    toggle.textContent = '▾';
    toggle.setAttribute('aria-label', 'Show the files being loaded');
    toggle.addEventListener('click', () => {
        open = !open;
        panel.classList.toggle('open', open);
        lastUpdate = 0;
    });
    list = element('div', 'load_progress_list', panel);
    waitingText = element('div', 'load_progress_waiting', panel);
    document.body.appendChild(panel);
}

function rowOf(scope, depth) {
    let entry = rows.get(scope);
    if (!entry) {
        const row = element('div', 'load_row' + (scope.stream ? ' stream' : '') + (depth ? ' inner' : ''));
        const text = element('div', 'load_row_text', row);
        entry = {row, label: element('span', 'load_row_label', text), info: element('span', 'load_row_info', text)};
        entry.fill = element('div', 'load_row_fill', element('div', 'load_row_bar', row));
        rows.set(scope, entry);
    }
    return entry;
}

function infoOf(scope) {
    const count = scope.count();
    if (scope.state === 'failed') return `failed: ${scope.failed.join(', ') || 'see below'}`;
    if (scope.state === 'done') return `${((scope.endedAt - scope.startedAt) / 1000).toFixed(1)} s`;
    if (scope.isStalled()) return `waiting for ${scope.waitingFor()[0] || '…'}`;
    const files = `${count.filesDone}/${count.files}`;
    return scope.stream ? files : `${files} · ${Math.floor(scope.progress() * 100)}%`;
}

// The rows to show, in order: scopes at work or just ended, each followed by the scopes in it.
function listScopes(time) {
    const shown = [];
    const add = (scope, depth) => {
        const linger = scope.state === 'failed' ? LINGER_FAILED_MS : LINGER_MS;
        const visible = scope.endedAt === null
            ? time - scope.startedAt > SHOW_AFTER_MS && (!scope.stream || scope.isBusy())
            : scope.endedAt - scope.startedAt > SHOW_AFTER_MS && time - scope.endedAt < linger;
        if (visible) shown.push([scope, depth]);
        for (const child of scope.children) add(child, depth + 1);
    };
    const roots = new Set(activeScopes());
    for (const scope of rows.keys()) if (!scope.parent) roots.add(scope); // ended ones linger
    roots.forEach((scope) => add(scope, 0));
    return shown;
}

function update(time) {
    const shown = listScopes(time);
    const keep = new Set(shown.map(([scope]) => scope));
    for (const [scope, entry] of rows) {
        if (keep.has(scope)) continue;
        entry.row.remove();
        rows.delete(scope);
    }
    shown.forEach(([scope, depth], i) => {
        const entry = rowOf(scope, depth);
        entry.label.textContent = scope.label;
        entry.info.textContent = infoOf(scope);
        entry.fill.style.width = (scope.progress() * 100).toFixed(1) + '%';
        entry.row.classList.toggle('done', scope.state === 'done');
        entry.row.classList.toggle('failed', scope.state === 'failed');
        entry.row.classList.toggle('stalled', scope.isStalled());
        if (list.children[i] !== entry.row) list.insertBefore(entry.row, list.children[i] || null);
    });
    stateText.textContent = currentState();

    const splash = document.getElementById('load_splash');
    panel.hidden = !shown.length || !!splash;
    if (splash) updateSplash();
    if (open) {
        const names = activeScopes().flatMap((scope) => scope.waitingFor());
        waitingText.textContent = names.slice(0, MAX_WAITING).join('\n') + (names.length > MAX_WAITING ? `\n… ${names.length - MAX_WAITING} more` : '');
    }
    return shown.length > 0;
}

function updateSplash() {
    const scope = activeScopes().find((s) => !s.stream);
    const fill = document.getElementById('load_splash_fill');
    const text = document.getElementById('load_splash_text');
    if (!scope || !fill || !text) return;
    fill.style.width = (scope.progress() * 100).toFixed(1) + '%';
    text.textContent = scope.isStalled() ? infoOf(scope) : `${scope.label} · ${infoOf(scope)}`;
}

function frame(time) {
    if (lastFrame) noteFrame(time - lastFrame);
    lastFrame = time;
    let busy = true;
    if (time - lastUpdate >= UPDATE_MS) {
        lastUpdate = time;
        busy = update(performance.now()) || activeScopes().length > 0;
    }
    if (busy) {
        requestAnimationFrame(frame);
    } else {
        running = false;
    }
}

/** Starts showing the load progress on this page (once). */
function showLoadProgress() {
    if (panel) return;
    createPanel();
    const start = () => {
        if (running) return;
        running = true;
        lastFrame = 0;
        requestAnimationFrame(frame);
    };
    onLoadActivity(start);
    start();
}

export { showLoadProgress };
