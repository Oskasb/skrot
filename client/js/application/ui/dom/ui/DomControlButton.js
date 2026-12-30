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

        function update() {

            inputDragPointer.call.updateKeyState();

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