import {createDivElement, removeElement} from "./DomUtils.js";
import {loadDoc} from "../../load/ConfigDocs.js";
import {approachGround, glideHeight, runwayApproach} from "../../../game/world/scenarios/LandingRunway.js";

// The panel for a landing on a runway (game:LandingSetup): runway, direction, aircraft, distance, glideslope and speed.
// Start hands over the scenario and the controllable (game:ScenarioControllable) that flies the chosen approach. The
// choices are kept in the browser for the next time.

const STORAGE_KEY = 'skrot_landing_setup';
const LAST = {capture: true}; // Escape is also a key of others: the open panel takes it first

let panel = null;

function loadChoice() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch (e) {
        return {}; // storage blocked or unreadable: the first of everything
    }
}

function saveChoice(choice) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
    } catch (e) {
        // storage blocked: see loadChoice
    }
}

const byLabel = (list, label) => list.find((entry) => entry.label === label) || list[0];
const runwayOf = (setup, choice) => byLabel(setup.runways, choice.runway);
const planeOf = (setup, choice) => byLabel(setup.planes, choice.plane);
const speedOf = (setup, choice) => setup.speeds.find((entry) => entry.label === choice.speed) || setup.speeds.find((entry) => entry.factor === 1) || setup.speeds[0];
const numberOf = (list, value) => list.includes(value) ? value : list[0];

/** The choice with everything set to something the setup offers. */
function validChoice(setup, choice) {
    const runway = runwayOf(setup, choice);
    return {
        runway: runway.label,
        over: numberOf(runway.over, choice.over),
        plane: planeOf(setup, choice).label,
        distance: numberOf(setup.distances, choice.distance),
        glideslope: numberOf(setup.glideslopes, choice.glideslope),
        speed: speedOf(setup, choice).label
    };
}

/** The controllable of a valid choice. */
function landingControllable(setup, choice) {
    const plane = planeOf(setup, choice);
    return {
        id: plane.piece,
        auto_launch: true,
        approach: {
            runway: {ends: runwayOf(setup, choice).ends, over: choice.over, touchdown: setup.touchdown, glideslope: choice.glideslope},
            distance: choice.distance,
            speedKnots: Math.round(plane.speedKnots * speedOf(setup, choice).factor),
            holdSpeed: true,
            inputs: plane.inputs,
            camera: plane.camera
        }
    };
}

function closeLandingSetup() {
    if (panel === null) return;
    document.removeEventListener('keydown', panel.onKey, LAST);
    removeElement(panel.element);
    panel = null;
}

function showPanel(setup, onStart) {
    closeLandingSetup();
    let choice = validChoice(setup, loadChoice());

    const element = createDivElement(document.body, 'landing_setup', '', 'landing_setup');
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-label', setup.label);

    function add(parent, type, className, text) {
        const el = document.createElement(type);
        el.className = className;
        if (text) el.textContent = text;
        parent.appendChild(el);
        return el;
    }

    add(element, 'div', 'landing_setup_title', setup.label);
    const rows = add(element, 'div', 'landing_setup_rows');
    const summary = add(element, 'div', 'landing_setup_summary');
    summary.setAttribute('aria-live', 'polite');
    const buttons = add(element, 'div', 'landing_setup_buttons');

    /** A row of options, one of them chosen: options [{value, label}]. */
    function addRow(key, title, options) {
        const row = add(rows, 'fieldset', 'landing_setup_row');
        add(row, 'legend', '', title);
        const list = add(row, 'div', 'landing_setup_options');
        for (const {value, label} of options) {
            const option = add(list, 'label', 'landing_setup_option');
            const input = add(option, 'input', '');
            input.type = 'radio';
            input.name = 'landing_' + key;
            input.checked = choice[key] === value;
            input.addEventListener('change', () => choose(key, value));
            add(option, 'span', '', label);
        }
        return row;
    }

    const named = (list) => list.map(({label}) => ({value: label, label}));

    function directions() {
        const runway = runwayOf(setup, choice);
        return runway.over.map((over) => {
            const {bearing, compass} = runwayApproach(runway, over, setup.touchdown);
            return {value: over, label: String(bearing).padStart(3, '0') + '° ' + compass};
        });
    }

    let directionRow = null;

    function updateSummary() {
        const {approach} = landingControllable(setup, choice);
        const {length} = runwayApproach(runwayOf(setup, choice), choice.over, setup.touchdown);
        summary.textContent = `Starts ${Math.round(glideHeight(choice.distance, choice.glideslope))} m above the runway at ${approach.speedKnots} kt, gear down. The runway is ${(length / 1000).toFixed(1)} km long.`;
    }

    function choose(key, value) {
        choice = validChoice(setup, Object.assign({}, choice, {[key]: value}));
        if (key === 'runway') {
            const old = directionRow;
            directionRow = addRow('over', 'Landing towards', directions());
            old.replaceWith(directionRow);
        }
        updateSummary();
    }

    addRow('runway', 'Runway', named(setup.runways));
    directionRow = addRow('over', 'Landing towards', directions());
    addRow('plane', 'Aircraft', named(setup.planes));
    addRow('distance', 'Distance', setup.distances.map((m) => ({value: m, label: m / 1000 + ' km'})));
    addRow('glideslope', 'Glide slope', setup.glideslopes.map((degrees) => ({value: degrees, label: degrees + '°'})));
    addRow('speed', 'Speed', named(setup.speeds));
    updateSummary();

    function start() {
        saveChoice(choice);
        closeLandingSetup();
        onStart(setup.scenario, landingControllable(setup, choice));
    }

    function addButton(text, className, onClick) {
        const button = add(buttons, 'button', className, text);
        button.type = 'button';
        button.addEventListener('click', onClick);
        return button;
    }

    addButton('Cancel', 'landing_setup_button', closeLandingSetup);
    const startButton = addButton('Start landing', 'landing_setup_button landing_setup_start', start);

    function onKey(e) {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        closeLandingSetup();
    }
    document.addEventListener('keydown', onKey, LAST);
    panel = {element, onKey};
    startButton.focus({preventScroll: true});
}

/**
 * Opens the panel of a game:LandingSetup.
 * @param {string} id
 * @param {function(string, object)} onStart  (scenario id, controllable), when the player starts
 */
function openLandingSetup(id, onStart) {
    let shown = false; // the doc callback runs again on every reload
    loadDoc(id, function(setup) {
        if (shown) return;
        shown = true;
        showPanel(setup, onStart);
    });
}

export {openLandingSetup, closeLandingSetup, validChoice, landingControllable}
