import {add} from "./DomMarkers.js";
import {addSetupForm} from "./DomSetupForm.js";
import {landingForm} from "./LandingSetup.js";
import {attackForm} from "./AttackSetup.js";
import {savedSelections, selectCalls} from "./Selections.js";
import {getGameWorld} from "../../utils/GameUtils.js";
import {loadDoc} from "../../load/ConfigDocs.js";

// The main menu (game:MainMenu): a sidebar with the kinds of missions, and the page of the chosen one beside it. It is
// there while the player is on the carrier with no scenario. A page lists entries; an entry, or a whole page, can be a
// setup the player fills in first (DomSetupForm).

const MENU = 'main_menu';
const SECTION_KEY = 'skrot_menu_section';
const TIME_CALL = 'APPLY_ENV_SELECTION';
const FORMS = {LANDING: landingForm, ATTACK: attackForm};

let wanted = false;
let root = null;

function savedSection() {
    try {
        return localStorage.getItem(SECTION_KEY);
    } catch (e) {
        return null; // storage blocked: the first one
    }
}

function saveSection(id) {
    try {
        localStorage.setItem(SECTION_KEY, id);
    } catch (e) {
        // storage blocked: see savedSection
    }
}

function addButton(parent, className, text, onClick, onUiSound) {
    const button = add(parent, 'button', className, text);
    button.type = 'button';
    button.addEventListener('click', (event) => {
        onUiSound?.();
        onClick(event);
    });
    return button;
}

function buildMenu(menu, onUiSound) {
    root = add(document.body, 'div', 'main_menu');
    const side = add(root, 'nav', 'menu_side');
    side.setAttribute('aria-label', 'Main menu');
    add(side, 'div', 'menu_title', menu.title);
    const list = add(side, 'div', 'menu_sections');
    const foot = add(side, 'div', 'menu_foot');
    const page = add(root, 'section', 'menu_page');
    const tabs = new Map(); // section -> its button
    let shown = 0;          // counts pages: a document that arrives for an old one is dropped

    function head(title, text, onBack) {
        shown++;
        page.textContent = '';
        page.scrollTop = 0;
        page.setAttribute('aria-label', title);
        const row = add(page, 'div', 'menu_head');
        if (onBack) addButton(row, 'menu_back', '‹', onBack, onUiSound).setAttribute('aria-label', 'Back');
        add(row, 'h2', 'menu_page_title', title);
        if (text) add(page, 'p', 'menu_page_text', text);
    }

    function showForm({kind, id}) {
        const asked = shown;
        loadDoc(id, (setup) => {
            if (asked !== shown || !root || page.querySelector('.menu_form')) return; // called again on every reload
            addSetupForm(page, FORMS[kind], setup, (scenario, chosen) => getGameWorld().call.loadScenario(scenario, chosen));
        });
    }

    function showSection(section) {
        for (const [entry, tab] of tabs) tab.setAttribute('aria-current', entry === section ? 'page' : 'false');
        saveSection(section.id);
        head(section.label, section.text, null);
        if (section.setup) return showForm(section.setup);
        const entries = add(page, 'div', 'menu_entries');
        for (const entry of section.entries) {
            const button = addButton(entries, 'menu_entry', '', () => {
                if (!entry.setup) return selectCalls[entry.call](entry.select);
                head(entry.label, entry.text, () => showSection(section));
                showForm(entry.setup);
            }, onUiSound);
            add(button, 'span', 'menu_entry_label', entry.label);
            add(button, 'span', 'menu_entry_tag', entry.tag);
            add(button, 'span', 'menu_entry_text', entry.text);
        }
    }

    for (const section of menu.sections) tabs.set(section, addButton(list, 'menu_section', section.label, () => showSection(section), onUiSound));

    // Time of day: one step back or on, and round.
    const time = add(foot, 'div', 'menu_time');
    time.setAttribute('role', 'group');
    time.setAttribute('aria-label', 'Time of day');
    let at = menu.times.findIndex(({select}) => select === String(savedSelections[TIME_CALL]() ?? menu.time));
    const step = (by) => () => {
        at = (at + by + menu.times.length) % menu.times.length;
        selectCalls[TIME_CALL](menu.times[at].select);
        timeLabel.textContent = menu.times[at].label;
    };
    addButton(time, 'menu_step', '‹', step(-1), onUiSound).setAttribute('aria-label', 'Earlier');
    const timeLabel = add(time, 'span', 'menu_time_label', at === -1 ? 'Own time' : menu.times[at].label);
    timeLabel.setAttribute('aria-live', 'polite');
    addButton(time, 'menu_step', '›', step(1), onUiSound).setAttribute('aria-label', 'Later');
    if (savedSelections[TIME_CALL]() === null) selectCalls[TIME_CALL](menu.time);

    for (const {label, call, select} of menu.tools) addButton(foot, 'menu_tool', label, () => selectCalls[call](select), onUiSound);

    showSection(menu.sections.find(({id}) => id === savedSection()) || menu.sections[0]);
}

function openMainMenu({onUiSound = null} = {}) {
    wanted = true;
    loadDoc(MENU, (menu) => {
        if (wanted && root === null) buildMenu(menu, onUiSound);
    });
}

function closeMainMenu() {
    wanted = false;
    if (root !== null) root.remove();
    root = null;
}

export {openMainMenu, closeMainMenu}
