import {getFrame} from "../../../utils/DataUtils.js";
import {inputTiming} from "../../config/UiConfig.js";
import {widgetShell} from "./WidgetShell.js";

// Trim control (pitch trim: vertical track, yaw trim: horizontal track; the track's data-axis says which). Writes
// statusMap['TRIM'] (-1..1), which PieceInput sends to the trim input. Directions follow the stick: dragging down trims
// pitch up, dragging right trims yaw right.
//
// Auto (UiElement "auto_trim"): on by default. The trim then changes by "gain" * statusMap[status] per second, slowly: the
// status is smoothed over "smoothing" seconds and the trim never moves faster than "max_rate" per second, so it settles
// instead of chasing every swing of the nose (the gain has to be low enough for that at high speed too). It pauses
// while the stick axis ("pause_input") is deflected, so it does not trim out what the pilot holds. Two uses:
//   axis torque (STATUS_TORQUE_PITCH / _YAW, nose up / right positive), gain > 0: trims until the torque is zero
//   pitch rate (STATUS_PITCH_RATE, nose up positive), gain < 0: trims against the nose moving, so it stays where the
//   stick left it. For engines below the centre of mass, whose nose up torque the airflow has to balance: seeking
//   zero airflow torque would trim such an aircraft into a dive.
//   tap with auto on          auto off, the trim stays where it is
//   tap with auto off         back to neutral; at neutral already: auto on
//   drag                      auto off; the trim moves from where it is and stays there on release
// What counts as a tap (time, movement) is in the InputTiming doc (ui_input_timing, trim).

const NEUTRAL = 0.02;
const PAUSE_INPUT = 0.05;
const SMOOTHING = 0.5;  // s, auto_trim.smoothing
const MAX_RATE = 0.05;  // trim per second, auto_trim.max_rate: neutral to full in 20 s

class DomTrim {
    constructor() {
        let htmlElement;
        let _this = this;
        let statusMap;
        let track = null;
        let marker = null;
        let label = null;
        let axis = 'Y';
        let value = 0;
        let auto = false;
        let press = null;
        let smoothed = 0;

        function show() {
            const pct = 50 + value * 50;
            if (axis === 'Y') marker.style.top = pct + '%';
            else marker.style.left = pct + '%';
            const shown = Math.round(value * 100);
            label.textContent = (auto ? 'AUTO ' : 'TRIM ') + (shown > 0 ? '+' : '') + shown;
            track.classList.toggle('trim_auto', auto);
        }

        function set(v) {
            value = Math.max(-1, Math.min(1, v));
            statusMap['TRIM'] = value;
            show();
        }

        function onDown(e) {
            track.setPointerCapture(e.pointerId);
            press = { id: e.pointerId, x: e.clientX, y: e.clientY, start: value, time: performance.now(), moved: 0 };
        }

        function onMove(e) {
            if (!press || e.pointerId !== press.id) return;
            const dx = e.clientX - press.x, dy = e.clientY - press.y;
            press.moved = Math.max(press.moved, Math.hypot(dx, dy));
            if (press.moved < inputTiming().trim.tapPixels) return;
            auto = false;
            const size = axis === 'Y' ? track.clientHeight : track.clientWidth;
            // The full track is the full range (-1..1).
            set(press.start + (axis === 'Y' ? dy : dx) / (size * 0.5));
        }

        function onUp(e) {
            if (!press || e.pointerId !== press.id) return;
            const tapCfg = inputTiming().trim;
            const tap = press.moved < tapCfg.tapPixels && (performance.now() - press.time) / 1000 < tapCfg.tapSeconds;
            press = null;
            if (!tap) return;
            if (auto) {
                auto = false;
                show();
            } else if (Math.abs(value) <= NEUTRAL && statusMap['auto_trim']) {
                auto = true;
                set(0);
            } else {
                set(0);
            }
        }

        function update() {
            const cfg = statusMap['auto_trim'];
            const paused = cfg && cfg.pause_input && Math.abs(statusMap['auto_trim_pause'] || 0) > PAUSE_INPUT;
            if (!auto || !cfg || press || paused) {
                smoothed = 0; // what the pilot flew does not carry over
                return;
            }
            const state = statusMap[cfg.status] || 0;
            const dt = Math.min(getFrame().tpf || 0, 0.1);
            if (dt <= 0) return;
            smoothed += (state - smoothed) * (1 - Math.exp(-dt / (cfg.smoothing ?? SMOOTHING)));
            const maxRate = cfg.max_rate ?? MAX_RATE;
            const rate = Math.max(-maxRate, Math.min(maxRate, cfg.gain * smoothed));
            if (rate !== 0) set(value + rate * dt);
        }

        function setupListeners() {
            track = htmlElement.call.getChildElement('track');
            marker = htmlElement.call.getChildElement('marker');
            label = htmlElement.call.getChildElement('trim_label');
            axis = track.dataset.axis === 'X' ? 'X' : 'Y';
            track.style.pointerEvents = 'auto';
            track.style.touchAction = 'none';
            track.addEventListener('pointerdown', onDown);
            track.addEventListener('pointermove', onMove);
            track.addEventListener('pointerup', onUp);
            track.addEventListener('pointercancel', onUp);
            auto = !!statusMap['auto_trim'];
            set(statusMap['TRIM'] || 0);
        }

        const {initElement, closeElement} = widgetShell(this, {
            bind: function(sMap, htmlEl) { statusMap = sMap; htmlElement = htmlEl; },
            setup: setupListeners
        });

        this.call = {
            update: update,
            initElement: initElement,
            closeElement: closeElement
        };
    }
}

export { DomTrim };
