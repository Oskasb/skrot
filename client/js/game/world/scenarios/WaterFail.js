import {ENUMS} from "../../../application/ENUMS.js";
import {createDivElement, removeElement} from "../../../application/ui/dom/DomUtils.js";

// The "water_fail" of a game:Scenario: when its piece touches the sea the scenario has failed. A message counts the
// seconds down, then the scenario starts over.

const TICK = 100; // ms

/**
 * @param {ControllablePiece} piece  watched from now on
 * @param {object} config  {title, countdown}
 * @param {function} restart  called once, when the countdown is over
 * @return {function} stops watching and counting, and takes the message away
 */
function failOnWater(piece, config, restart) {
    let hit = false;
    let restartAt = null;
    let panel = null;
    let count = null;

    // Every step: it could skip off the water between two ticks.
    function watch() {
        if (piece.closed) return;
        if (piece.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WATER) > 0) hit = true;
    }

    function show() {
        panel = createDivElement(document.body, 'scenario_fail', '', 'scenario_fail');
        panel.setAttribute('role', 'alert');
        const line = (type, text) => {
            const el = document.createElement('div');
            el.className = type;
            el.textContent = text;
            panel.appendChild(el);
            return el;
        };
        line('scenario_fail_title', config.title);
        line('scenario_fail_text', piece.getLabel() + ' hit the sea. Restarting in');
        count = line('scenario_fail_count', '');
    }

    function tick() {
        if (restartAt === null) {
            if (!hit) return;
            restartAt = performance.now() + config.countdown * 1000;
            show();
        }
        const left = restartAt - performance.now();
        if (left <= 0) {
            stop();
            restart();
            return;
        }
        count.textContent = Math.ceil(left / 1000);
    }

    function stop() {
        clearInterval(timer);
        AmmoAPI.unregisterPhysicsStepCallback(watch);
        if (panel !== null) removeElement(panel);
        panel = null;
    }

    AmmoAPI.registerPhysicsStepCallback(watch);
    const timer = setInterval(tick, TICK);
    return stop;
}

export {failOnWater}
