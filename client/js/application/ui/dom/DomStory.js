import {Vector3} from "../../../../../libs/three/Three.Core.js";
import {getCamera} from "../../../3d/three/ThreeContext.js";
import {addCameraCallback, removeCameraCallback} from "../../utils/FrameCallbacks.js";

// What a story shows the player (client/js/game/story/StoryRunner.js): the quest panel, the objective with the strength
// of an enemy and the time left, messages of its characters, markers on what they should go to, and the ending.

const EDGE = {x: 0.6, y: 0.5};      // of half the screen: how far out markers go, between the controls at the sides
const SYMBOLS = {QUEST: '!', VEHICLE: '▼', TARGET: ''}; // a target has a crosshair around it (story.css)
const CROSSHAIR = {min: 44, max: 0.8, margin: 1.25}; // px across; of the screen's height; of the target's size
const LAST = {capture: true};       // Escape is also a key of others: the open panel takes it first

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

function addButton(parent, {label, onClick}, main) {
    const button = add(parent, 'button', 'story_button' + (main ? ' story_button_main' : ''), label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
}

function distanceText(metres) {
    return metres < 1000 ? Math.round(metres) + ' m' : (metres / 1000).toFixed(1) + ' km';
}

function timeText(seconds) {
    const whole = Math.ceil(seconds);
    return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

class DomStory {
    constructor() {
        addStylesheet();
        this.root = add(document.body, 'div', 'story');
        this.markerLayer = add(this.root, 'div', 'story_markers');
        this.tracker = add(this.root, 'div', 'story_tracker');
        this.tracker.hidden = true;
        const words = add(this.tracker, 'div', '');
        words.setAttribute('role', 'status');
        this.objective = add(words, 'div', 'story_objective');
        this.hint = add(words, 'div', 'story_hint');
        this.tracked = add(this.tracker, 'div', 'story_tracked');
        this.trackedName = add(this.tracked, 'span', 'story_tracked_name');
        const bar = add(this.tracked, 'span', 'story_strength');
        this.strength = add(bar, 'span', 'story_strength_left');
        this.trackedTime = add(this.tracked, 'span', 'story_time');
        this.message = null;
        this.messageTimer = null;
        this.quest = null;
        this.markers = new Map();   // key -> {el, symbol, label, distance, arrow, marker}
        this.placeMarkers = this.placeMarkers.bind(this);
        addCameraCallback(this.placeMarkers);
    }

    setObjective(text, hint) {
        this.tracker.hidden = !text;
        setText(this.objective, text || '');
        setText(this.hint, hint || '');
    }

    /** {label, strength: 0 to 1, seconds: until it is at its target, or null}; null: nothing. */
    setTracked(tracked) {
        this.tracked.hidden = !tracked;
        if (!tracked) return;
        setText(this.trackedName, tracked.label);
        this.strength.style.width = Math.round(tracked.strength * 100) + '%';
        setText(this.trackedTime, tracked.seconds === null ? '' : 'over the target in ' + timeText(tracked.seconds));
        this.trackedTime.classList.toggle('story_time_short', tracked.seconds !== null && tracked.seconds < 60);
    }

    clearMessage() {
        clearTimeout(this.messageTimer);
        if (this.message) this.message.remove();
        this.message = null;
    }

    showMessage(speaker, text, seconds = 5) {
        this.clearMessage();
        this.message = add(this.root, 'div', 'story_message');
        this.message.setAttribute('role', 'status');
        if (speaker) add(this.message, 'span', 'story_speaker', speaker);
        add(this.message, 'span', '', text);
        this.messageTimer = setTimeout(() => this.clearMessage(), seconds * 1000);
    }

    // ---------------------------------------------------------------------------------- panels

    openQuest(quest, giver, onAccept, onDecline) {
        this.closeQuest();
        const element = add(this.root, 'div', 'story_panel story_quest');
        element.setAttribute('role', 'dialog');
        element.setAttribute('aria-label', quest.title);
        add(element, 'div', 'story_quest_giver', giver);
        add(element, 'h2', 'story_title', quest.title);
        for (const text of quest.text) add(element, 'p', 'story_text', text);
        add(element, 'h3', 'story_subtitle', 'Objectives');
        const list = add(element, 'ul', 'story_list');
        for (const text of quest.objectives) add(list, 'li', '', text);
        const buttons = add(element, 'div', 'story_buttons');
        addButton(buttons, {label: quest.decline, onClick: onDecline}, false);
        addButton(buttons, {label: quest.accept, onClick: onAccept}, true).focus({preventScroll: true});
        const onKey = (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            onDecline();
        };
        document.addEventListener('keydown', onKey, LAST);
        this.quest = {element, onKey};
    }

    closeQuest() {
        if (!this.quest) return;
        document.removeEventListener('keydown', this.quest.onKey, LAST);
        this.quest.element.remove();
        this.quest = null;
    }

    /** buttons: [{label, onClick}], the first is the main one. */
    showEnding(ending, buttons) {
        this.setObjective(null);
        const element = add(this.root, 'div', 'story_panel story_ending story_' + ending.result.toLowerCase());
        element.setAttribute('role', 'alertdialog');
        element.setAttribute('aria-label', ending.title);
        add(element, 'h2', 'story_title', ending.title);
        add(element, 'p', 'story_text', ending.text);
        const row = add(element, 'div', 'story_buttons');
        buttons.forEach((button, i) => addButton(row, button, i === 0));
        row.firstChild.focus({preventScroll: true});
    }

    // ---------------------------------------------------------------------------------- markers

    createMarker(marker) {
        const el = add(this.markerLayer, 'button', 'story_marker story_marker_' + marker.symbol.toLowerCase());
        el.type = 'button';
        const entry = {el, marker};
        entry.arrow = add(el, 'span', 'story_arrow', '➤');
        add(el, 'span', 'story_symbol', SYMBOLS[marker.symbol]);
        entry.label = add(el, 'span', 'story_label');
        entry.distance = add(el, 'span', 'story_distance');
        el.addEventListener('click', () => entry.marker.onClick && entry.marker.onClick());
        return entry;
    }

    /** [{key, symbol, label, position, rise (m over it), size (m across, of a TARGET), distance, onClick or null}]: all there are now. */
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
            const outside = behind || out > 1;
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
        this.clearMessage();
        this.closeQuest();
        removeCameraCallback(this.placeMarkers);
        this.root.remove();
    }
}

export {DomStory};
