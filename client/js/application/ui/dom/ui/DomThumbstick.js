import {translateElement3DPercent} from "../DomUtils.js";
import {dragConfig, InputDragPointer} from "../pointer/InputDragPointer.js";
import {MATH} from "../../../MATH.js";
import {getFrame} from "../../../utils/DataUtils.js";
import {terrainAt} from "../../../../3d/three/terrain/TerrainData.js";
import {Vector3} from "../../../../../../libs/three/Three.Core.js";
import {widgetShell} from "./WidgetShell.js";
import "../../input/KeyboardState.js";
import {registerPrerenderCallback} from "../../../utils/FrameCallbacks.js";


// Drag options: the UiElement "drag" block of a piece's stick, else these. Keys: the UiElement input target's
// keyAdd/keySub win over the keys here.
const DRAG_DEFAULT = {axes:[
    {axis:"X", min:-1, max:1, origin: 0, margin:1.5, autoZero:true, additive:true,  keys:{add:'d', sub:'a'}},
    {axis:"Y", min:-1, max:1, origin: 0, margin:1.5, autoZero:true, additive:true,  keys:{add:'s', sub:'w'}}
], travel:40};

/**
 * A stick with its axes in statusMap AXIS_X / AXIS_Y. A piece's stick (UiElement "DomThumbstick") sends them to its
 * input targets. In edit mode GameScenario makes one with a camera, controls and player: that one moves the view.
 */
class DomThumbstick {
    constructor() {

        let inputDragPointer = new InputDragPointer()
        let htmlElement;
        let _this = this;
        let statusMap;
        let surface;
        let inputElement;
        let stickElement;
        let moveRange = DRAG_DEFAULT.travel;

        let stickMoveVec3 = new Vector3();




        function update() {
            inputDragPointer.call.updateKeyState();
            translateElement3DPercent(stickElement, (statusMap['AXIS_X'] || 0)*moveRange, (statusMap['AXIS_Y'] || 0)*moveRange, 0);
            if (statusMap.camera) moveView();
        }

        function moveView() {
            let forward = statusMap['AXIS_Y'] || 0;
            let left = statusMap['AXIS_X'] || 0;

            stickMoveVec3.set(left, 0, forward);

            stickMoveVec3.applyQuaternion(statusMap.camera.quaternion);
            stickMoveVec3.y = 0;
            stickMoveVec3.multiplyScalar(MATH.distanceBetween(statusMap.camera.position, statusMap.controls.target) * getFrame().tpf);

            statusMap.player.call.getObj3d().position.add(stickMoveVec3);

            let txt = 'FPS: '+MATH.numberToDigits(1 / getFrame().avgTpf, 0, 0);
            statusMap['fps_avg'] = txt;
            statusMap['elevation'] = 'ALT: '+MATH.numberToDigits(terrainAt(statusMap.controls.target), 2, 2);
            statusMap['pos_x'] = 'X: '+MATH.numberToDigits(statusMap.controls.target.x, 2, 2);
            statusMap['pos_z'] = 'Z: '+MATH.numberToDigits(statusMap.controls.target.z, 2, 2);
        }

        function setupListeners() {
            surface = htmlElement.call.getChildElement('stick_sampler')
            inputElement = htmlElement.call.getChildElement('stick_input')
            stickElement = htmlElement.call.getChildElement('stick_state')

            const drag = dragConfig(statusMap, DRAG_DEFAULT);
            moveRange = drag.travel;
            inputDragPointer.call.activateDragSurface(surface, inputElement, statusMap, drag.axes)
            // A piece's stick is updated by its PieceInput.
            if (statusMap.camera) registerPrerenderCallback(update);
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

export { DomThumbstick }