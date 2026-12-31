import {createDivElement} from "../DomUtils.js";
import {MATH} from "../../../MATH.js";
import {widgetShell} from "./WidgetShell.js";

// The carrier's optical landing aid ("meatball") as the pilot sees it: a ball of light in a column of cells, level
// with the green datums on the glideslope. statusMap.landing: LandingView.landingView, null without a carrier.

const RED_CELLS = 2;        // the lowest cells, as on the ship
const ON_SLOPE = 0.5;       // cells to each side of the datums

class DomLandingAid {
    constructor() {
        let htmlElement, statusMap;
        let column, ball, datums, waveOff, label;
        let cells = 0, shown = '';

        function buildCells(view) {
            cells = view.cells;
            column.querySelectorAll('.landing_cell').forEach((cell) => cell.remove());
            for (let i = 0; i < cells; i++) {
                const cell = createDivElement(column, 'cell_' + i, '', 'landing_cell' + (i >= cells - RED_CELLS ? ' landing_cell_red' : ''));
                cell.style.top = i / cells * 100 + '%';
                cell.style.height = 100 / cells + '%';
            }
            datums.style.top = (view.centre + 0.5) / cells * 100 + '%';
        }

        /** What the ball says, in a word. */
        function reading(state) {
            if (state.waveOff) return 'WAVE OFF';
            if (state.distance <= 0 || state.beam <= 0) return 'NO BALL';
            if (state.ball > ON_SLOPE) return 'HIGH';
            return state.ball < -ON_SLOPE ? 'LOW' : 'ON SLOPE';
        }

        function show(text, state) {
            if (text === shown) return;
            shown = text;
            label.textContent = text;
            waveOff.style.display = state && state.waveOff ? '' : 'none';
        }

        function update() {
            const view = statusMap['landing'];
            if (!view) {
                ball.style.opacity = 0;
                show('NO BALL', null);
                return;
            }
            if (view.cells !== cells) buildCells(view);
            const {state, centre} = view;
            const text = reading(state);
            show(text, state);
            // Beyond the last cell the pilot sees none: here it waits at that end, faint, to tell which way it left.
            const cell = MATH.clamp(centre - state.ball, 0, cells - 1);
            ball.style.top = (cell + 0.5) / cells * 100 + '%';
            ball.classList.toggle('landing_ball_red', cell > cells - RED_CELLS - 0.5);
            ball.style.opacity = text === 'NO BALL' || state.waveOff ? 0 : state.visible ? Math.max(0.3, state.brightness) : 0.3;
        }

        function setupElements() {
            const child = htmlElement.call.getChildElement;
            column = child('column');
            ball = child('ball');
            datums = child('datums');
            waveOff = child('wave_off');
            label = child('landing_label');
            cells = 0;
            shown = '';
        }

        const {initElement, closeElement} = widgetShell(this, {
            bind: function(sMap, htmlEl) { statusMap = sMap; htmlElement = htmlEl; },
            setup: setupElements
        });

        this.call = {
            update:update,
            initElement:initElement,
            closeElement:closeElement
        }
    }
}

export { DomLandingAid }
