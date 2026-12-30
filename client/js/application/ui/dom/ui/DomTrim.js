import {poolFetch} from "../../../utils/PoolUtils.js";
import {getFrame} from "../../../utils/DataUtils.js";
import {inputTiming} from "../../config/UiConfig.js";

// Trim control (pitch trim: vertical track, yaw trim: horizontal track; the track's data-axis says which). Writes
// statusMap['TRIM'] (-1..1), which PieceInput sends to the trim input. Directions follow the stick: dragging down trims
// pitch up, dragging right trims yaw right.
//
// Auto (UiElement "auto_trim"): on by default. The trim then follows its axis torque (statusMap[status]: nose up / nose
// right positive) at "gain" per N·m per second until the torque is zero; it pauses while the stick axis
// ("pause_input") is deflected, so it does not trim out what the pilot holds.
//   tap with auto on          auto off, the trim stays where it is
//   tap with auto off         back to neutral; at neutral already: auto on
//   drag                      auto off; the trim moves from where it is and stays there on release
// What counts as a tap (time, movement) is in the InputTiming doc (ui_input_timing, trim).

const NEUTRAL = 0.02;
const PAUSE_INPUT = 0.05;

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
            if (!auto || !cfg || press) return;
            if (cfg.pause_input && Math.abs(statusMap['auto_trim_pause'] || 0) > PAUSE_INPUT) return;
            const torque = statusMap[cfg.status] || 0;
            const dt = Math.min(getFrame().tpf || 0, 0.1);
            if (torque !== 0 && dt > 0) set(value + cfg.gain * torque * dt);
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

        function initElement(sMap, url, styleClass, onReady) {
            statusMap = sMap;
            function elemReady(htmlEl) {
                htmlElement = htmlEl;
                onReady(_this);
                setupListeners();
            }
            let element = poolFetch('HtmlElement');
            element.initHtmlElement(url, null, statusMap, styleClass, elemReady);
        }

        function closeElement() {
            htmlElement.closeHtmlElement();
        }

        this.call = {
            update: update,
            initElement: initElement,
            closeElement: closeElement
        };
    }
}

export { DomTrim };
