import {getFrame} from "../../utils/DataUtils.js";
import {onAreaChange} from "../../utils/CurrentArea.js";
import {areaType} from "../../utils/AreaTypes.js";

// Announces the area the player comes into: its name large over the view, for a few seconds.

const SHOW_MS = 4500;
const AGAIN_SECONDS = 60; // the same area is not announced twice within this time

let banner = null;
let hideTimer = null;
const announced = new Map(); // area id -> game time

function createBanner() {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../../../../../html/css/area_banner.css', import.meta.url).href;
    document.head.appendChild(link);
    banner = document.createElement('div');
    banner.className = 'area_banner';
    banner.setAttribute('role', 'status');
    banner.appendChild(document.createElement('div')).className = 'area_banner_name';
    banner.appendChild(document.createElement('div')).className = 'area_banner_type';
    document.body.appendChild(banner);
}

function hide() {
    banner.classList.remove('shown');
}

function announce(area) {
    clearTimeout(hideTimer);
    hide();
    if (!area) return;
    const now = getFrame().elapsedTime;
    if (now - (announced.get(area.id) ?? -Infinity) < AGAIN_SECONDS) return;
    announced.set(area.id, now);
    banner.children[0].textContent = area.label;
    banner.children[1].textContent = area.type === 'other' ? '' : areaType(area.kind, area.type).label;
    banner.classList.add('shown');
    hideTimer = setTimeout(hide, SHOW_MS);
}

/** Once per page. */
function showAreaNames() {
    if (banner) return;
    createBanner();
    onAreaChange(announce);
}

export { showAreaNames };
