// Full screen "kiosk" for phones and tablets.
//   - a tap takes the page to full screen, in landscape where the browser can lock it, and again when the system has
//     dropped out of it (a swipe, another app); the full screen button of the right bar turns that off and on
//   - the UI lives in iframes, whose touches never reach the page: createIframeElement attaches each one here
//   - while full screen is wanted: no long press menu, no pinch zoom, and "back" stays in the game
//   - browsers without full screen for pages (iPhone): the game can be put on the home screen, where it starts without
//     browser bars (html/app.webmanifest)
// Desktop browsers are left alone.

const SETTLE_TIMES = [100, 400, 1000]; // ms: phones report their new size some time after a turn or a full screen change

let active = false;   // on a phone or tablet
let wanted = true;    // full screen is wanted: every tap asks for it until the button turns it off
let pending = false;
let backTrapped = false;
const changeCallbacks = [];

function isMobileDevice() {
    const data = navigator.userAgentData;
    if (data && data.mobile) return true;
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return true;
    return /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1; // iPads call themselves Macs
}

function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
}

/** Started from the home screen, without browser bars. */
function isInstalled() {
    return navigator.standalone === true
        || window.matchMedia('(display-mode: fullscreen)').matches && !fullscreenElement()
        || window.matchMedia('(display-mode: standalone)').matches;
}

function canFullscreen() {
    const root = document.documentElement;
    return !!(root.requestFullscreen || root.webkitRequestFullscreen);
}

function isFullscreen() {
    return !!fullscreenElement() || isInstalled();
}

async function enterFullscreen() {
    if (pending || isFullscreen() || !canFullscreen()) return;
    pending = true;
    const root = document.documentElement;
    try {
        if (root.requestFullscreen) await root.requestFullscreen({navigationUI: 'hide'});
        else await root.webkitRequestFullscreen();
        trapBack();
        if (screen.orientation && screen.orientation.lock) {
            await screen.orientation.lock('landscape').catch(() => {}); // not on every browser: the game still works
        }
    } catch (e) {
        console.warn('Full screen refused:', e && e.message);
    }
    pending = false;
}

function exitFullscreen() {
    if (!fullscreenElement()) return;
    const left = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
    if (left && left.catch) left.catch(() => {});
}

// A swipe from the edge is easily made with a thumb on the stick, and would leave the game.
function trapBack() {
    if (backTrapped) return;
    backTrapped = true;
    history.pushState(null, '', location.href);
}

function onBack() {
    backTrapped = false;
    if (wanted) trapBack();
}

/** The browser's end of a tap: the events that count as the user's permission for full screen. */
function onTap(event) {
    const target = event.target;
    if (target && target.closest && target.closest('#button_fullscreen')) return; // it decides for itself
    if (wanted) enterFullscreen();
}

function prevent(event) {
    event.preventDefault();
}

/** Listens to a document's touches: the page's own, and that of each UI iframe. */
function attachKiosk(doc) {
    if (!active || doc.kioskAttached) return;
    doc.kioskAttached = true;
    doc.addEventListener('touchend', onTap, {capture: true, passive: true});
    doc.addEventListener('click', onTap, true);
    doc.addEventListener('contextmenu', prevent);
    doc.addEventListener('gesturestart', prevent, {passive: false}); // pinch on iOS
    doc.documentElement.style.webkitTouchCallout = 'none';
}

function onScreenChange() {
    for (const time of SETTLE_TIMES) setTimeout(() => window.dispatchEvent(new Event('resize')), time);
    for (const callback of changeCallbacks) callback(isFullscreen());
}

/** The full screen button. Returns what the player has to do themselves, where the browser has no full screen. */
function toggleFullscreen() {
    if (!canFullscreen()) {
        return 'For full screen, use Share and then "Add to Home Screen", and start the game from there.';
    }
    wanted = !fullscreenElement();
    if (wanted) enterFullscreen();
    else exitFullscreen();
    return null;
}

/** Calls back with true or false when full screen starts or ends. */
function onFullscreenChange(callback) {
    changeCallbacks.push(callback);
}

/** The button has nothing to do on a desktop, or in a game started from the home screen. */
function needsFullscreenButton() {
    return active && !isInstalled();
}

function initMobileKiosk() {
    if (active || !isMobileDevice()) return;
    active = true;
    document.documentElement.classList.add('kiosk');
    attachKiosk(document);
    window.addEventListener('popstate', onBack);
    document.addEventListener('fullscreenchange', onScreenChange);
    document.addEventListener('webkitfullscreenchange', onScreenChange);
    window.addEventListener('orientationchange', onScreenChange);
}

export {
    isMobileDevice,
    initMobileKiosk,
    attachKiosk,
    toggleFullscreen,
    onFullscreenChange,
    needsFullscreenButton,
    isFullscreen
}
