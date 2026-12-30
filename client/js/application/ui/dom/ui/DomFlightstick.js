import {poolFetch} from "../../../utils/PoolUtils.js";
import {
    translateElement3DPercent
} from "../DomUtils.js";
import {dragConfig, InputDragPointer} from "../pointer/InputDragPointer.js";

// Drag options: the UiElement "drag" block, else this code default (the same values). Keys: the input target's
// keyAdd/keySub in the UiElement doc win over the keys here.
// travel: stick travel shown, in % of div.stick_travel per unit of input (its edges are full deflection).
const DRAG_DEFAULT = {axes:[
    {axis:"X", min:-1, max:1, origin: 0, margin:1.5, autoZero:true, additive:true, keys:{add:'d', sub:'a'}},
    {axis:"Y", min:-1, max:1, origin: 0, margin:1.5, autoZero:true, additive:true, keys:{add:'s', sub:'w'}}
], travel:50};

class DomFlightstick {
    constructor() {

        let inputDragPointer = new InputDragPointer()
        let htmlElement;
        let _this = this;
        let statusMap;
        let surface;
        let inputElement;
        let stickElement;

        let moveRange = DRAG_DEFAULT.travel;

        function update() {
            inputDragPointer.call.updateKeyState();
            translateElement3DPercent(stickElement, statusMap['INPUT_ROLL']*moveRange, statusMap['INPUT_PITCH']*moveRange, 0);
        }


        function setupListeners() {
            surface = htmlElement.call.getChildElement('stick_sampler')
            inputElement = htmlElement.call.getChildElement('stick_input')
            stickElement = htmlElement.call.getChildElement('stick_state')

            const drag = dragConfig(statusMap, DRAG_DEFAULT);
            moveRange = drag.travel;
            let opts = drag.axes;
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

export { DomFlightstick }