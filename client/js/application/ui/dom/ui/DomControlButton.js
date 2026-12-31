import {
    addElementClass, removeElementClass
} from "../DomUtils.js";
import {InputDragPointer} from "../pointer/InputDragPointer.js";
import {widgetShell} from "./WidgetShell.js";

class DomControlButton {
    constructor() {
        let inputDragPointer = new InputDragPointer()
        let htmlElement;
        let _this = this;
        let statusMap;
        let inputElement;
        let stickElement;

        let pressActive = false;
        let enabled = true;
        let toggleOn = false;

        function update() {

            inputDragPointer.call.updateKeyState();

            // A button with enabled_status (UiElement) is dimmed while that status is 0.
            const isEnabled = statusMap['enabled'] !== 0;
            if (enabled !== isEnabled) {
                enabled = isEnabled;
                const page = htmlElement.call.getChildElement('container');
                if (enabled) removeElementClass(page, 'button_disabled');
                else addElementClass(page, 'button_disabled');
            }

            // A toggle (input target "toggle") stays lit while it is on.
            const isOn = statusMap['toggle_on'] === true;
            if (toggleOn !== isOn) {
                toggleOn = isOn;
                if (isOn) addElementClass(inputElement, 'button_input_active');
                else removeElementClass(inputElement, 'button_input_active');
            }

            let press = statusMap['PRESS'];

            if (pressActive !== press) {
                console.log("DomControlButton", statusMap);

                if (press) {
                    addElementClass(inputElement, 'button_input_pressed');
                } else {
                    removeElementClass(inputElement, 'button_input_pressed');
                }

                pressActive = press;
            }

        }

        function setupListeners() {
            let surface = htmlElement.call.getChildElement('sampler_surface')
            inputElement = htmlElement.call.getChildElement('input')
            enabled = true;
            toggleOn = false;
            let opts = [
                {axis:"PRESS", min:0, max:1, origin: 0, margin:0.5},
            ]

            inputDragPointer.call.activatePressSurface(surface, inputElement, statusMap, opts)
        }

        const {initElement, closeElement} = widgetShell(this, {
            bind: function(sMap, htmlEl) { statusMap = sMap; htmlElement = htmlEl; },
            setup: setupListeners,
            update: update
        });

        this.call = {
            update:update,
            initElement:initElement,
            closeElement:closeElement
        }

    }
}

export { DomControlButton }