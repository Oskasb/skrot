import {poolFetch} from "../../../utils/PoolUtils.js";
import {
    addMouseMoveFunction,
    addPressEndFunction,
    addPressStartFunction,
    pointerEventToPercentX,
    pointerEventToPercentY,
    translateElement3DPercent
} from "../DomUtils.js";
import {MATH} from "../../../MATH.js";
import {getFrame} from "../../../utils/DataUtils.js";
import {dragConfig, InputDragPointer} from "../pointer/InputDragPointer.js";


// Drag options: the UiElement "drag" block, else this code default (the same values). Keys: the input target's
// keyAdd/keySub in the UiElement doc.
// travel: pedal travel shown, in % of the half track per unit of input.
const DRAG_DEFAULT = {axes:[
    {axis:"X", min:-1, max:1, origin: 0, margin:0.25, autoZero:true, additive:true}
], travel:50};

class DomYawPedals {
    constructor() {
        let inputDragPointer = new InputDragPointer()
        let htmlElement;
        let _this = this;
        let statusMap;

        let inputElement;
        let stickElement;

        let controlLineX;
        let controlLineY;

        let dynamicRollL;
        let dynamicRollR;
        let dynamicPitchL;
        let dynamicPitchR;
        let travel = DRAG_DEFAULT.travel;

        function update() {
            inputDragPointer.call.updateKeyState();
            translateElement3DPercent(stickElement, statusMap['INPUT_YAW']*travel, 0, 0);

            let outRoll = statusMap['output_INPUT_YAW']*50+50
            let outPitch = statusMap['INPUT_YAW']*50+50

            translateElement3DPercent(controlLineX, outRoll, 0,  0);
        //    translateElement3DPercent(controlLineY, 0,outPitch,  0);

            let dynRollR = statusMap['DYNAMIC_RUDDER_R']*50+50
            let dynRollL = statusMap['DYNAMIC_RUDDER_L']*50+50

            translateElement3DPercent(dynamicRollL, dynRollL,0,  0);
            translateElement3DPercent(dynamicRollR, dynRollR,50,  0);
        }


        function setupListeners() {
            let surface = htmlElement.call.getChildElement('sampler_surface')
            controlLineX = htmlElement.call.getChildElement('actuator_x')
            inputElement = htmlElement.call.getChildElement('yaw_input')
            stickElement = htmlElement.call.getChildElement('yaw_state')

            dynamicRollL = htmlElement.call.getChildElement('dynamic_yaw_l');
            dynamicRollR = htmlElement.call.getChildElement('dynamic_yaw_r');

            let drag = dragConfig(statusMap, DRAG_DEFAULT);
            travel = drag.travel;
            inputDragPointer.call.activateDragSurface(surface, inputElement, statusMap, drag.axes)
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

export { DomYawPedals }