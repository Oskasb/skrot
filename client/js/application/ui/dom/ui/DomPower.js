import {poolFetch} from "../../../utils/PoolUtils.js";
import {
    addMouseMoveFunction,
    addPressEndFunction,
    addPressStartFunction,
    pointerEventToPercentX,
    pointerEventToPercentY,
    placeLeverMark,
    translateElement3DPercent
} from "../DomUtils.js";
import {MATH} from "../../../MATH.js";
import {getFrame} from "../../../utils/DataUtils.js";
import {dragConfig, InputDragPointer} from "../pointer/InputDragPointer.js";
import {engineState} from "../../../../game/controls/EngineEnvelope.js";

// Drag options: the UiElement "drag" block, else this code default (the same values). Keys: the input target's
// keyAdd/keySub in the UiElement doc win over the keys here.
const DRAG_DEFAULT = {axes:[
    {axis:"Y", min:0, max:1, origin: 0, invert:true, autoZero:false, additive:true, keys:{add:'r', sub:'f'}}
]};

// Throttle lever. With an engine envelope (Propulsion "envelope") the lever track shows the engine states: the dry
// band from idle to military (MIL), then one band per afterburner stage; the band of the commanded state lights up,
// and the labels show the commanded state and each engine's actual state (they lag while spooling).


class DomPower {
    constructor() {
        let inputDragPointer = new InputDragPointer()
        let htmlElement;
        let _this = this;
        let statusMap;

        let inputElement;
        let stickElement;

        let controlLineX;

        let dynamicRollL;
        let dynamicRollR;

        let segments = null;
        let bands = [];
        let targetLabel;
        let enginesLabel;
        const targetState = {};

        function firstEnvelope(engines) {
            for (const key in engines) if (engines[key].envelope) return engines[key].envelope;
            return null;
        }

        /** Bands for the envelope, once: top/height in % of the track (throttle 1 at the top). */
        function buildBands(envelope) {
            const doc = segments.ownerDocument;
            const add = (from, to, cls, text, tint) => {
                const el = doc.createElement('div');
                el.className = 'throttle_band ' + cls;
                el.style.top = ((1 - to) * 100) + '%';
                el.style.height = ((to - from) * 100) + '%';
                if (tint) el.style.backgroundColor = tint;
                el.textContent = text;
                segments.appendChild(el);
                bands.push(el);
            };
            add(0, envelope.military, 'throttle_dry', 'MIL');
            const n = envelope.afterburner.length;
            const span = 1 - envelope.military;
            envelope.afterburner.forEach((stage, i) => {
                const heat = (i + 1) / n;
                add(envelope.military + span * i / n, envelope.military + span * (i + 1) / n, 'throttle_ab',
                    stage.label || ('AB ' + (i + 1)), 'rgba(255, ' + Math.round(170 - 110 * heat) + ', 40, ' + (0.12 + 0.28 * heat) + ')');
            });
        }

        function updateEnvelope() {
            const engines = statusMap['engines'];
            if (!segments || !engines) return;
            const envelope = firstEnvelope(engines);
            if (!envelope) return;
            if (!bands.length) buildBands(envelope);
            engineState(envelope, statusMap['INPUT_POWER'], targetState);
            for (let i = 0; i < bands.length; i++) bands[i].classList.toggle('active', i === targetState.stage);
            targetLabel.textContent = targetState.label;
            let text = '';
            for (const key in engines) {
                const st = engines[key].state;
                if (st) text += (text ? ' ' : '') + key.replace('ENGINE_', '') + ' ' + st.label;
            }
            enginesLabel.textContent = text;
        }

        function update() {
            inputDragPointer.call.updateKeyState();

            translateElement3DPercent(inputElement, 0, 100 - statusMap['AXIS_Y']*100, 0);
            translateElement3DPercent(stickElement, 0,100 - statusMap['INPUT_POWER']*100,  0);

            let outRoll = 100 - statusMap['output_INPUT_POWER']*100

            translateElement3DPercent(controlLineX, 0, outRoll,   0);

            placeLeverMark(dynamicRollL, 0, 1 - statusMap['DYNAMIC_ENGINE_L']);
            placeLeverMark(dynamicRollR, 0, 1 - statusMap['DYNAMIC_ENGINE_R']);

            updateEnvelope();
        }


        function setupListeners() {
            let surface = htmlElement.call.getChildElement('sampler_surface')
            controlLineX = htmlElement.call.getChildElement('actuator')
            inputElement = htmlElement.call.getChildElement('input')
            stickElement = htmlElement.call.getChildElement('input_state')
            dynamicRollL = htmlElement.call.getChildElement('dynamic_l')
            dynamicRollR = htmlElement.call.getChildElement('dynamic_r')
            segments = htmlElement.call.getChildElement('segments')
            targetLabel = htmlElement.call.getChildElement('throttle_target')
            enginesLabel = htmlElement.call.getChildElement('throttle_engines')

            const track = htmlElement.call.getChildElement('track')
            let opts = dragConfig(statusMap, DRAG_DEFAULT).axes.map((axisOpts) => Object.assign({}, axisOpts, {track: track}));
            inputDragPointer.call.activateDragSurface(surface, inputElement, statusMap, opts)
        }

        function initElement(sMap, url, styleClass, onReady) {
            statusMap = sMap;
            function elemReady(htmlEl) {
                htmlElement = htmlEl;
                onReady(_this)
                setupListeners()
            }

            let element = poolFetch('HtmlElement');
            element.initHtmlElement(url, null, statusMap, styleClass, elemReady);
        }

        function closeElement() {
            htmlElement.closeHtmlElement()
            ThreeAPI.unregisterPrerenderCallback(update);
        }

        this.call = {
            update:update,
            initElement:initElement,
            closeElement:closeElement
        }

    }
}

export { DomPower }