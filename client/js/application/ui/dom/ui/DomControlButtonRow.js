import {poolFetch} from "../../../utils/PoolUtils.js";
import {
    addElementClass, createDivElement, removeElementClass
} from "../DomUtils.js";
import {InputDragPointer} from "../pointer/InputDragPointer.js";
import {isPressed} from "../../input/KeyboardState.js";
import {savedSelections, selectCalls} from "../Selections.js";
import {unregisterPrerenderCallback} from "../../../utils/FrameCallbacks.js";

class DomControlButtonRow {
    constructor() {

        let htmlElement;
        let _this = this;
        let statusMap;

        let currentSelection = null;

        // The button's own key (selection keyAdd) acts as a press of the button, once however long it is held.
        function updateKey(selection, button) {
            if (!selection['keyAdd']) return;
            const down = isPressed(selection['keyAdd']);
            if (down !== button.keyDown && (down || selection['momentary'])) button.pointer.call.setActive(down);
            button.keyDown = down;
        }

        function update() {


            for (let i =0; i < statusMap['selections'].length; i++) {
                let selection = statusMap['selections'][i];
                let select = selection['select'];
                if (typeof (selection['select']) !== 'string') {
                    select = select['point'];
                }


                let inputDragPointer =  statusMap[select].pointer
                inputDragPointer.call.updateKeyState();
                updateKey(selection, statusMap[select]);
                let surface = statusMap[select].surface
                let inputElement = statusMap[select].inputElement

                let isActive = statusMap[select].active;
                let pressActive = inputDragPointer.call.getActive();

                // Opens something instead of being chosen: the selection stays as it is.
                if (selection['momentary']) {
                    if (pressActive !== isActive) {
                        statusMap[select].active = pressActive;
                        inputElement.classList.toggle('button_input_pressed', pressActive);
                        if (pressActive) selectCalls[selection.call](selection['select']);
                    }
                    continue;
                }

                if (pressActive !== isActive) {
                    if (pressActive) {
                        console.log("DomControlButtonRow", statusMap);
                        addElementClass(inputElement, 'button_input_pressed');
                        currentSelection = select;
                        statusMap[select].active = pressActive;
                        selectCalls[selection.call](selection['select']);
                    }
                }

                if (isActive && currentSelection !== select) {
                    statusMap[select].active = false;
                    inputDragPointer.call.setActive(false);
                    removeElementClass(inputElement, 'button_input_pressed');
                }

            }

        }

        function setupListeners() {
            const container = htmlElement.call.getChildElement('row_container')
            // Several rows (vehicles:UiElement rows): filled from the left, the top row first.
            if (statusMap['rows'] > 1) {
                addElementClass(container, 'button_rows');
                container.style.gridTemplateColumns = 'repeat(' + Math.ceil(statusMap['selections'].length / statusMap['rows']) + ', auto)';
            }

            console.log("statusMap", statusMap);

            for (let i =0; i < statusMap['selections'].length; i++) {
                let selection = statusMap['selections'][i];
                // The piece's own text for the button (game:PieceUi labels "button_<i>") wins over the selection's.
                const labels = statusMap['labels'] || {};
                let label = labels['button_' + i] || selection['label'] || "Label";
                let select = selection['select'];
                if (typeof (selection['select']) !== 'string') {
                    select = select['point'];
                }
                let surface = createDivElement(container, "surface_"+i, null, 'row_button_surface')
                let inputElement =createDivElement(surface, "btn_"+i, label, 'button_input_feedback')
                let opts = [
                    {axis:"PRESS", min:0, max:1, origin: 0, margin:0.5},
                ]
                let inputDragPointer = new InputDragPointer()
                inputDragPointer.call.activatePressSurface(surface, inputElement, statusMap, opts)
                statusMap[select] = {
                    active:false,
                    keyDown:!!selection['keyAdd'] && isPressed(selection['keyAdd']), // held since before the row was there
                    pointer:inputDragPointer,
                    surface:surface,
                    inputElement:inputElement
                }
                // A saved choice wins over the button the row starts with.
                const saved = savedSelections[selection.call]?.() ?? null;
                if (saved === null ? selection.init : String(saved) === select) {
                    inputDragPointer.call.setActive(true)
                }
            }


        }

        function initElement(sMap, url, styleClass, onReady) {
            statusMap = sMap;
            function elemReady(htmlEl) {
                htmlElement = htmlEl;
                _this.htmlElement = htmlEl; // its iframe (container), for tools that place widgets (PieceInput getFrame)
                setupListeners()
                onReady(_this)
            }

            let element = poolFetch('HtmlElement');
            element.initHtmlElement(url, null, statusMap, styleClass, elemReady);
        }

        function closeElement() {
            htmlElement.closeHtmlElement()
            unregisterPrerenderCallback(update);
        }

        this.call = {
            update:update,
            initElement:initElement,
            closeElement:closeElement
        }
    }
}

export { DomControlButtonRow }