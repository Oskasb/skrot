import {placeLeverMark, translateElement3DPercent} from "../DomUtils.js";
import {InputDragPointer, trackedDragAxes} from "../pointer/InputDragPointer.js";
import {widgetShell} from "./WidgetShell.js";

// Drag options: the UiElement "drag" block, else this code default (the same values). Keys: the input target's
// keyAdd/keySub in the UiElement doc win over the keys here.
const DRAG_DEFAULT = {axes:[
    {axis:"Y", min:0, max:1, origin: 0, tapToggle:true, keys:{add:'j', sub:'k'}}
]};

// Arresting hook lever (INPUT_HOOK, 0 = up, 1 = down): a tap moves it to its other end. The orange mark shows the hook.
class DomHook {
    constructor() {
        const inputDragPointer = new InputDragPointer();
        let htmlElement, statusMap;
        let inputElement, stickElement, controlLine, mark, label;

        function update() {
            inputDragPointer.call.updateKeyState();
            translateElement3DPercent(inputElement, 0, statusMap['AXIS_Y'] * 100, 0);
            translateElement3DPercent(stickElement, 0, statusMap['INPUT_HOOK'] * 100, 0);
            translateElement3DPercent(controlLine, 0, statusMap['output_INPUT_HOOK'] * 100, 0);
            placeLeverMark(mark, 0, statusMap['DYNAMIC_HOOK']);
            label.textContent = statusMap['INPUT_HOOK'] > 0.5 ? 'DOWN' : 'UP';
        }

        function setupListeners() {
            const child = htmlElement.call.getChildElement;
            controlLine = child('actuator');
            inputElement = child('input');
            stickElement = child('input_state');
            mark = child('dynamic_mid');
            label = child('hook_label');
            const opts = trackedDragAxes(statusMap, DRAG_DEFAULT, child('track'));
            inputDragPointer.call.activateDragSurface(child('sampler_surface'), inputElement, statusMap, opts);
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

export { DomHook }
