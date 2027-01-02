import {add} from "./DomMarkers.js";

// A form of the main menu for a scenario the player puts together: rows of options, one of each chosen, what they come
// to in words, and a button that starts it. What there is to choose comes from the kind of setup (LandingSetup,
// AttackSetup):
//
//   storageKey, startLabel
//   validChoice(setup, choice)   the choice with everything set to something the setup offers
//   rows(setup, choice)          [{key, title, wide, options: [{value, label, text}]}]
//   summary(setup, choice)
//   chosen(setup, choice)        the parts of the scenario it makes (GameScenario)
//
// The choices are kept in the browser for the next time.

function loadChoice(key) {
    try {
        return JSON.parse(localStorage.getItem(key)) || {};
    } catch (e) {
        return {}; // storage blocked or unreadable: the first of everything
    }
}

function saveChoice(key, choice) {
    try {
        localStorage.setItem(key, JSON.stringify(choice));
    } catch (e) {
        // storage blocked: see loadChoice
    }
}

/**
 * @param {HTMLElement} parent
 * @param {object} kind  landingForm or attackForm
 * @param {object} setup  its document
 * @param {function(string, object)} onStart  (scenario id, its chosen parts)
 */
function addSetupForm(parent, kind, setup, onStart) {
    let choice = kind.validChoice(setup, loadChoice(kind.storageKey));
    const element = add(parent, 'form', 'menu_form');
    const rows = add(element, 'div', 'menu_form_rows');
    const foot = add(element, 'div', 'menu_form_foot');
    const summary = add(foot, 'p', 'menu_form_summary');
    summary.setAttribute('aria-live', 'polite');
    add(foot, 'button', 'menu_start', kind.startLabel).type = 'submit';

    function addRow({key, title, options, wide}) {
        const row = add(rows, 'fieldset', 'menu_form_row' + (wide ? ' menu_form_row_wide' : ''));
        add(row, 'legend', '', title);
        const list = add(row, 'div', 'menu_options');
        for (const {value, label, text} of options) {
            const option = add(list, 'label', 'menu_option');
            const input = add(option, 'input', '');
            input.type = 'radio';
            input.name = 'setup_' + key;
            input.checked = choice[key] === value;
            input.addEventListener('change', () => choose(key, value));
            const face = add(option, 'span', 'menu_option_face');
            add(face, 'span', 'menu_option_label', label);
            if (text) add(face, 'span', 'menu_option_text', text);
        }
    }

    // All rows again: what one offers can depend on another.
    function show(focusKey) {
        rows.textContent = '';
        kind.rows(setup, choice).forEach(addRow);
        summary.textContent = kind.summary(setup, choice);
        const focused = focusKey && rows.querySelector(`input[name="setup_${focusKey}"]:checked`);
        if (focused) focused.focus({preventScroll: true});
    }

    function choose(key, value) {
        choice = kind.validChoice(setup, {...choice, [key]: value});
        show(key);
    }

    element.addEventListener('submit', (e) => {
        e.preventDefault();
        saveChoice(kind.storageKey, choice);
        onStart(setup.scenario, kind.chosen(setup, choice));
    });
    show(null);
}

export {addSetupForm}
