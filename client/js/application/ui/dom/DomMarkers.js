import {Vector3} from "../../../../../libs/three/Three.Core.js";
import {getCamera} from "../../../3d/three/ThreeContext.js";
import {addCameraCallback, removeCameraCallback} from "../../utils/FrameCallbacks.js";

// Markers over the view on places in the world: those of a story (DomStory) and the target the player has selected
// (client/js/game/player/TargetSelection.js).

const EDGE = {x: 0.6, y: 0.5};      // of half the screen: how far out markers go, between the controls at the sides
const SYMBOLS = {QUEST: '!', VEHICLE: '▼', PLACE: '▼', TARGET: ''}; // a target has a crosshair around it (story.css)
const CROSSHAIR = {min: 44, max: 0.8, margin: 1.25}; // px across; of the screen's height; of the target's size

const view = new Vector3();

function addStylesheet() {
    if (document.getElementById('story_css')) return;
    const link = document.createElement('link');
    link.id = 'story_css';
    link.rel = 'stylesheet';
    link.href = new URL('../../../../../html/css/story.css', import.meta.url).href;
    document.head.appendChild(link);
}

function add(parent, type, className, text) {
    const el = document.createElement(type);
    el.className = className;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
}

function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
}

function distanceText(metres) {
    return metres < 1000 ? Math.round(metres) + ' m' : (metres / 1000).toFixed(1) + ' km';
}

class DomMarkers {
    /** @param {HTMLElement} root  an element of class "story" over the whole view */
    constructor(root) {
        this.layer = add(root, 'div', 'story_markers');
        this.markers = new Map();   // key -> {el, symbol, label, distance, arrow, marker}
        this.placeMarkers = this.placeMarkers.bind(this);
        addCameraCallback(this.placeMarkers);
    }

    createMarker(marker) {
        const el = add(this.layer, 'button', 'story_marker story_marker_' + marker.symbol.toLowerCase());
        el.type = 'button';
        const entry = {el, marker};
        entry.arrow = add(el, 'span', 'story_arrow', '➤');
        add(el, 'span', 'story_symbol', SYMBOLS[marker.symbol]);
        entry.label = add(el, 'span', 'story_label');
        entry.distance = add(el, 'span', 'story_distance');
        el.addEventListener('click', () => entry.marker.onClick && entry.marker.onClick());
        return entry;
    }

    /** [{key, symbol, label, position, rise (m over it), size (m across, of a TARGET), distance, onClick or null, selected: by the player}]: all there are now. */
    setMarkers(markers) {
        const keys = new Set(markers.map(({key}) => key));
        for (const [key, entry] of this.markers) {
            if (keys.has(key)) continue;
            entry.el.remove();
            this.markers.delete(key);
        }
        for (const marker of markers) {
            if (!this.markers.has(marker.key)) this.markers.set(marker.key, this.createMarker(marker));
            const entry = this.markers.get(marker.key);
            entry.marker = marker;
            setText(entry.label, marker.label);
            setText(entry.distance, marker.distance === null ? '' : distanceText(marker.distance));
            entry.el.classList.toggle('story_marker_ready', !!marker.onClick);
            entry.el.classList.toggle('story_marker_selected', marker.selected === true);
            entry.el.disabled = !marker.onClick;
        }
    }

    /** With the final camera of the frame; what is out of view goes to the edge, with an arrow that way. */
    placeMarkers() {
        const camera = getCamera();
        for (const {el, arrow, marker} of this.markers.values()) {
            view.copy(marker.position);
            view.y += marker.rise;
            view.applyMatrix4(camera.matrixWorldInverse);
            const behind = view.z > 0;
            if (marker.size && !behind) {
                const across = marker.size / Math.max(1, -view.z) * camera.projectionMatrix.elements[5] * window.innerHeight / 2;
                const px = Math.min(CROSSHAIR.max * window.innerHeight, Math.max(CROSSHAIR.min, across * CROSSHAIR.margin));
                el.style.setProperty('--crosshair', px.toFixed(1) + 'px');
            }
            // Behind the camera the projection would turn it round.
            let x = view.x, y = view.y;
            if (!behind) {
                view.applyMatrix4(camera.projectionMatrix);
                x = view.x;
                y = view.y;
            }
            const out = Math.max(Math.abs(x) / EDGE.x, Math.abs(y) / EDGE.y);
            // A crosshair stays on its target as long as that is on the screen.
            const outside = behind || (marker.symbol === 'TARGET' ? Math.max(Math.abs(x), Math.abs(y)) > 1 : out > 1);
            if (outside) {
                x /= out || 1;
                y /= out || 1;
            }
            el.style.left = 50 + x * 50 + '%';
            el.style.top = 50 - y * 50 + '%';
            el.classList.toggle('story_marker_outside', outside);
            if (outside) arrow.style.transform = `rotate(${Math.atan2(-y * window.innerHeight, x * window.innerWidth)}rad)`;
        }
    }

    close() {
        removeCameraCallback(this.placeMarkers);
        this.layer.remove();
    }
}

export {DomMarkers, add, addStylesheet, setText};
