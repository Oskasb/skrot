import {DomMarkers, add, addStylesheet, setText} from "./DomMarkers.js";

// What a story shows the player (client/js/game/story/StoryRunner.js): the quest panel, the objective with the strength
// of an enemy and the time left, messages of its characters, markers on what they should go to, and the ending.

const LAST = {capture: true};       // Escape is also a key of others: the open panel takes it first

function addButton(parent, {label, onClick}, main) {
    const button = add(parent, 'button', 'story_button' + (main ? ' story_button_main' : ''), label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
}

function timeText(seconds) {
    const whole = Math.ceil(seconds);
    return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

class DomStory {
    constructor() {
        addStylesheet();
        this.root = add(document.body, 'div', 'story');
        this.markers = new DomMarkers(this.root);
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

    setMarkers(markers) {
        this.markers.setMarkers(markers);
    }

    close() {
        this.clearMessage();
        this.closeQuest();
        this.markers.close();
        this.root.remove();
    }
}

export {DomStory};
