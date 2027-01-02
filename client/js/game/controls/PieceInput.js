import {poolFetch} from "../../application/utils/PoolUtils.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {landingView} from "../pieces/LandingView.js";

// A press lasts at least this long, however short the tap: the input and its dynamic both ease towards it, and a press
// of a frame or two would never reach the weapon.
const TAP_SECONDS = 0.1;
const TAP_FRAMES = 4;

class PieceInput {
    constructor(controllablePiece, id, json) {

        let isActive = false;
        let detached = false;
        let statusMap = {};
        let domUiElement = null;

        let inputTargets = json['input_targets'];
        let feedback = json['feedback'] || [];

        let selections = json['selections'] || [];

        if (selections.length) {
            statusMap['selections'] = selections;
            statusMap['rows'] = json['rows'] || 1;
        }

        // Auto trim (DomTrim): settings, plus the status it follows and the pausing input read each frame in update().
        const autoTrim = json['auto_trim'] || null;
        if (autoTrim) {
            statusMap['auto_trim'] = autoTrim;
        }

        // Shown only while an input is on (vehicles:UiElement visible_input).
        function updateVisibility() {
            const frame = domUiElement.htmlElement && domUiElement.htmlElement.container;
            if (!frame) return;
            const visibility = controllablePiece.getInputState(json['visible_input']) > 0.5 ? '' : 'hidden';
            if (frame.style.visibility !== visibility) frame.style.visibility = visibility;
        }

        // Drag surface options (vehicles:UiElement drag); widgets fall back to their DRAG_DEFAULT.
        if (json['drag']) {
            statusMap['drag'] = json['drag'];
        }

        // The piece's own placement and texts (game:PieceUi layout / labels): HtmlElement applies them to the iframe.
        if (json['layout']) {
            statusMap['layout'] = json['layout'];
        }
        if (json['labels']) {
            statusMap['labels'] = json['labels'];
        }
        if (json['styles']) {
            statusMap['styles'] = json['styles'];
        }

        for (let i = 0; i < inputTargets.length; i++) {
            statusMap[inputTargets[i].sample] = inputTargets[i].init || 0;
            statusMap[inputTargets[i].target] = inputTargets[i].init || 0;
            if (inputTargets[i].keyAdd) {
                statusMap[inputTargets[i].sample+'_add'] = inputTargets[i].keyAdd;
            }
            if (inputTargets[i].keySub) {
                statusMap[inputTargets[i].sample+'_sub'] = inputTargets[i].keySub;
            }
        }

        // Toggle targets ("toggle": true) flip between 0 and 1 on each press of their sample instead of following it.
        // Rate targets ("rate": n) move the input by sample * n per second from where it is, and hold it when the
        // sample is back at 0: a centring stick that turns a turret while held. The input's own range clamps it.
        let pressed = 0; // of this frame
        let presses = 0;
        let pressing = false;
        let holdTime = 0;
        let holdFrames = 0;
        function pressValue() {
            const count = statusMap['PRESS_count'] || 0;
            const down = statusMap['PRESS'] > 0;
            if (count !== presses || (down && !pressing)) {
                holdTime = TAP_SECONDS;
                holdFrames = TAP_FRAMES;
            }
            presses = count;
            pressing = down;
            const held = holdTime > 0 || holdFrames > 0;
            holdTime -= getFrame().tpf;
            holdFrames--;
            return down ? statusMap['PRESS'] : held ? 1 : 0;
        }

        const toggled = {};
        const wasPressed = {};
        function sampleValue(inputToTarget) {
            let value = inputToTarget.sample === 'PRESS' ? pressed : statusMap[inputToTarget.sample];
            if (typeof (inputToTarget.rate) === 'number') {
                return controllablePiece.getInputState(inputToTarget.target) + (value || 0) * inputToTarget.rate * getFrame().tpf;
            }
            if (!inputToTarget.toggle) return value;
            const target = inputToTarget.target;
            const isOn = value > 0.5;
            if (isOn && !wasPressed[target]) toggled[target] = toggled[target] ? 0 : 1;
            wasPressed[target] = isOn;
            return toggled[target] || 0;
        }

        function updateInputStatus(inputToTarget, setValue) {
            let sample = inputToTarget.sample;
            let target = inputToTarget.target;
            statusMap[target] = controllablePiece.getInputState(target);
            if (typeof (setValue) === 'number') {
                controllablePiece.setInputTargetState(target, setValue);
            } else {
                // What helps the player fly (HuntPilot) changes what the piece gets, not where the control on the screen is.
                const value = sampleValue(inputToTarget);
                const assist = controllablePiece.assist;
                controllablePiece.setInputTargetState(target, assist && typeof (value) === 'number' ? assist.adjust(target, value) : value);
            }

            // A toggle's button shows whether it is on.
            if (inputToTarget.toggle) statusMap['toggle_on'] = controllablePiece.getInputState(target) > 0.5;

            statusMap['output_'+target] = controllablePiece.getControlStateValue(target);

            let dynamicTargets = controllablePiece.getControlStateTargets(target);

            for (let i = 0; i < dynamicTargets.length; i++) {
                let dynamicId = dynamicTargets[i].dynamic;
                if (!dynamicId) {
                    // A status target (e.g. STATUS_BRAKE): the widget shows the status.
                    let statusKey = dynamicTargets[i].status;
                    let instance = controllablePiece.assetInstance;
                    if (statusKey && instance) statusMap[statusKey] = instance.status.getStatus(statusKey) || 0;
                    continue;
                }
                let dynamic = controllablePiece.assetInstance.getControlDynamic(dynamicId)
                if (dynamic && typeof (setValue) === 'number') {
                    dynamic.setTargetState(setValue);
                    dynamic.state.value = setValue;
                }
                if (!dynamic) {
                    statusMap[dynamicId] = 0;
                } else {
                    statusMap[dynamicId] = dynamic.state.value;
                }
            }

        }

        function update() {
            if (isActive === false) {
                if (domUiElement === null && !detached) {
                    activate();
                }

                return;
            }

            pressed = pressValue();
            for (let i = 0; i < inputTargets.length; i++) {
                updateInputStatus(inputTargets[i]);
            }
            // The piece's engines (PiecePropulsion: envelope and live state), for throttle widgets.
            statusMap['engines'] = controllablePiece.propulsion;

            for (let i = 0; i < feedback.length; i++) {
                let statusKey = feedback[i].status;
                statusMap[statusKey] = controllablePiece.getStatus(statusKey);
            }
            if (json['enabled_status']) {
                statusMap['enabled'] = controllablePiece.getStatus(json['enabled_status']);
            }
            if (autoTrim) {
                statusMap[autoTrim.status] = controllablePiece.getStatus(autoTrim.status) || 0;
                if (autoTrim.pause_input) statusMap['auto_trim_pause'] = controllablePiece.getInputState(autoTrim.pause_input) || 0;
            }

            if (json['landing_aid']) statusMap['landing'] = landingView(controllablePiece, statusMap['landing']);
            if (json['visible_input'] && !controllablePiece.showsAllWidgets) updateVisibility();

            domUiElement.call.update();

        }

        function elemReady(widget) {
            if (widget !== domUiElement) {
                // Closed while it was loading. Its element is handed over just now: close it after that.
                setTimeout(widget.call.closeElement, 0);
                return;
            }
            isActive = true;
        }

        function activate() {
            domUiElement= poolFetch(json['ui']);
            domUiElement.call.initElement(statusMap, 'ui/'+json['html'], json['class'], elemReady)
        }

        // Stays closed, also when it is updated, until open(): a piece can still be the player's while the next one loads.
        function close() {
            detached = true;
            const widget = domUiElement;
            domUiElement = null;
            if (isActive) widget.call.closeElement();
            isActive = false;
        }

        // The next update() opens it.
        function open() {
            detached = false;
        }

        function restInput(target, value) {
            for (let i = 0; i < inputTargets.length; i++) {
                if (inputTargets[i].target !== target) continue;
                // A toggle's sample is the press itself: set, it would count as one and turn the input round again.
                statusMap[inputTargets[i].sample] = inputTargets[i].toggle ? 0 : value;
                statusMap[target] = value;
                toggled[target] = value;
                wasPressed[target] = false;
            }
        }

        /** The selection (its "select") a row of buttons opens with, instead of its "init" one. */
        function preselect(select) {
            if (!selections.some((entry) => entry.select === select)) return;
            statusMap['selections'] = selections.map((entry) => Object.assign({}, entry, {init: entry.select === select}));
        }

        function setInputValue(value) {
            for (let i = 0; i < inputTargets.length; i++) {
                updateInputStatus(inputTargets[i], value);
            }
        }

        this.config = json; // its vehicles:UiElement

        this.call = {
            isReady:() => isActive,
            // The widget's iframe once it is open (null before), for tools that place widgets.
            getFrame:() => (domUiElement && domUiElement.htmlElement && domUiElement.htmlElement.container) || null,
            setInputValue:setInputValue,
            restInput:restInput,
            preselect:preselect,
            update:update,
            open:open,
            close:close
        }

    }

}

export {PieceInput}