import {poolFetch} from "../../../utils/PoolUtils.js";
import {
    placeLeverMark,
    translateElement3DPercent
} from "../DomUtils.js";
import {dragConfig, InputDragPointer} from "../pointer/InputDragPointer.js";

// Drag options: the UiElement "drag" block, else this code default (the same values). Keys: the input target's
// keyAdd/keySub in the UiElement doc win over the keys here.
const DRAG_DEFAULT = {axes:[
    {axis:"Y", min:0, max:1, origin: 0, tapToggle:true, keys:{add:'g', sub:'h'}}
]};

// Landing gear lever (INPUT_GEAR, 0 = up, 1 = down): a tap moves it to its other end. The orange marks show the legs.
class DomGear {
    constructor() {
        let inputDragPointer = new InputDragPointer()
        let htmlElement;
        let _this = this;
        let statusMap;

        let inputElement;
        let stickElement;

        let controlLineX;

        let dynamicL;
        let dynamicR;
        let dynamicMid;
        let label;


        function update() {
            inputDragPointer.call.updateKeyState();
            translateElement3DPercent(inputElement, 0, statusMap['AXIS_Y']*100, 0);
            translateElement3DPercent(stickElement, 0,statusMap['INPUT_GEAR']*100,  0);

            let outRoll = statusMap['output_INPUT_GEAR']*100

            translateElement3DPercent(controlLineX, 0, outRoll,   0);

            placeLeverMark(dynamicL, 0, statusMap['DYNAMIC_GEAR_L']);
            placeLeverMark(dynamicR, 0, statusMap['DYNAMIC_GEAR_R']);
            placeLeverMark(dynamicMid, 0, statusMap['DYNAMIC_GEAR_NOSE']);
            label.textContent = statusMap['INPUT_GEAR'] > 0.5 ? 'DOWN' : 'UP';
        }


        function setupListeners() {
            let surface = htmlElement.call.getChildElement('sampler_surface')
            controlLineX = htmlElement.call.getChildElement('actuator')
            inputElement = htmlElement.call.getChildElement('input')
            stickElement = htmlElement.call.getChildElement('input_state')
            dynamicL = htmlElement.call.getChildElement('dynamic_l')
            dynamicR = htmlElement.call.getChildElement('dynamic_r')
            dynamicMid = htmlElement.call.getChildElement('dynamic_mid')
            label = htmlElement.call.getChildElement('gear_label')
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

export { DomGear }