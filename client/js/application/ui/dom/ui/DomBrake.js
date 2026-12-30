import {poolFetch} from "../../../utils/PoolUtils.js";
import {translateElement3DPercent} from "../DomUtils.js";
import {InputDragPointer} from "../pointer/InputDragPointer.js";

// Airbrake lever (INPUT_BRAKE, 0 = in at the top, 1 = out at the bottom). The control writes STATUS_BRAKE, which the
// airbrake surfaces and the wheel brakes follow; the orange line shows that commanded brake.
class DomBrake {
    constructor() {
        let inputDragPointer = new InputDragPointer()
        let htmlElement;
        let _this = this;
        let statusMap;

        let inputElement;
        let stickElement;
        let controlLine;
        let statusLine;
        let label;

        function update() {
            inputDragPointer.call.updateKeyState();
            const input = statusMap['INPUT_BRAKE'] || 0;
            translateElement3DPercent(inputElement, 0, statusMap['AXIS_Y'] * 100, 0);
            translateElement3DPercent(stickElement, 0, input * 100, 0);
            translateElement3DPercent(controlLine, 0, (statusMap['output_INPUT_BRAKE'] || 0) * 100, 0);
            const brake = statusMap['STATUS_BRAKE'] || 0;
            translateElement3DPercent(statusLine, 0, brake * 100, 0);
            label.textContent = brake > 0.02 ? `OUT ${Math.round(brake * 100)}%` : 'IN';
        }

        function setupListeners() {
            let surface = htmlElement.call.getChildElement('sampler_surface')
            controlLine = htmlElement.call.getChildElement('actuator')
            statusLine = htmlElement.call.getChildElement('dynamic_mid')
            inputElement = htmlElement.call.getChildElement('input')
            stickElement = htmlElement.call.getChildElement('input_state')
            label = htmlElement.call.getChildElement('brake_label')
            const track = htmlElement.call.getChildElement('track')
            let opts = [
                {axis:"Y", min:0, max:1, origin: 0, track:track, keys:{add:'b', sub:'v'}},
            ]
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

export { DomBrake }
