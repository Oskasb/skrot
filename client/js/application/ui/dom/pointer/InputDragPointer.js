import {addMouseMoveFunction, addPressEndFunction, addPressStartFunction, pointerEventToMoveX, pointerEventToMoveY, registerPressStart, translateElement3DPercent} from "../DomUtils.js";
import {getFrame} from "../../../utils/DataUtils.js";
import {MATH} from "../../../MATH.js";
import {keyToValue} from "../../input/KeyboardState.js";
import {inputTiming} from "../../config/UiConfig.js";


let axisPosFunctions = {}
axisPosFunctions['X'] = pointerEventToMoveX;
axisPosFunctions['Y'] = pointerEventToMoveY;

class InputDragPointer {
    constructor() {

        let surfaceElement = null;
        let inputElement = null;
        let statusMap = null;
        let options = null;
        let pressActive = false;
        let pressStartTime = 0;
        let isDoubbleTap = false;

        let pressOrigin = {};
        const pressMoveSum= {X:null, Y:null};
        const keyMove = {X:0, Y:0};
        const dragStart = {X:0, Y:0}; // input position the drag moves on from
        let dragged = false;

        // A lever (no autoZero) stays where it was left, so input moves on from there. A stick starts at its origin.
        function leverValue(option) {
            const value = statusMap['AXIS_'+option.axis];
            if (option.autoZero === true || typeof (value) !== 'number') {
                return null;
            }
            return MATH.clamp(value, option.min, option.max);
        }

        function setDragStart() {
            dragged = false;
            for (let i = 0; i < options.length; i++) {
                const value = leverValue(options[i]);
                dragStart[options[i].axis] = value === null ? 0 : options[i].invert === true ? invertValue(options[i], value) : value;
            }
        }

        function pressStart(e) {
            registerPressStart(e);
            pressActive = true;
            // Counted, so a press that is over before the next frame is still noticed (PieceInput).
            statusMap['PRESS_count'] = (statusMap['PRESS_count'] || 0) + 1;
            setDragStart();

            let now = getFrame().systemTime;

            if (now - pressStartTime < inputTiming().drag.tapSeconds) {
                isDoubbleTap = true;
            } else {
                isDoubbleTap = false;
                pointerMove(e, true)
            }

            pressStartTime = now;

        }

        function pressEnd() {
            let now = getFrame().systemTime;
            // The end of a press comes as several events (up, out): only the first one makes a tap.
            const tapped = pressActive && !dragged && now - pressStartTime < inputTiming().drag.tapSeconds;
            pressActive = false;

            let posX = 0;
            let posY = 0;

            for (let i = 0;i<options.length;i++) {

                let axis = options[i].axis;

                if (axis === 'PRESS') {
                    statusMap[axis] = 0;
                    continue;
                }

                // A tap puts a lever back to its origin, or to its other end (tapToggle). A quick drag is no tap.
                if (tapped || options[i].autoZero === true) {

                    /*
                    if (options[i].additive === true) {

                        if (isDoubbleTap === true) {
                            pressEndMove[axis] = options[i].origin;
                        } else {
                            pressEndMove[axis] = pressMoveSum[axis];
                            console.log("End Press store state", pressEndMove[axis])
                            continue;
                        }

                    } else {

                    }

                     */

                    let restValue = options[i].origin;
                    if (options[i].tapToggle === true) {
                        const middle = (options[i].min + options[i].max) / 2;
                        restValue = statusMap['AXIS_'+axis] > middle ? options[i].min : options[i].max;
                    }
                    statusMap['AXIS_'+axis] = restValue;
                    pressMoveSum[axis] = null;


                    let min =  options[i].min;
                    let max =  options[i].max;
                    let origin = options[i].origin;
                    let offsetFrac = MATH.calcFraction(min, max, origin);

                    let inputPos = statusMap['AXIS_'+axis];

                    let inputFrac = handlePercent(options[i], inputPos, options[i].invert === true);

                    if (axis === 'X') {
                        posX = inputFrac
                    }

                    if (axis === 'Y') {
                        posY = inputFrac
                    }

                    translateElement3DPercent(inputElement, posX, posY, 0);

                }

            }

        }

        function pointerMove(e, setOrigin) {
            if (pressActive) {

                let posX = 0;
                let posY = 0;

                for (let i = 0;i<options.length;i++) {
                    let axis = options[i].axis

                    let min =  options[i].min;
                    let max =  options[i].max;
                    let origin = options[i].origin;

                    if (axis === 'PRESS') {
                        statusMap[axis] = 1;
                    } else {

                        let axisLength = max - min;
                        let margin = (options[i].margin || 0) * axisLength;

                        let offsetFrac = MATH.calcFraction(min, max, origin);
                        let centerPcnt = offsetFrac*100;
                        if (setOrigin === true) {
                            //    pressOrigin[axis] = pointerPcnt
                            if (options[i].additive === true) {
                                //    pressMoveSum[axis] = pressEndMove[axis];
                                //    console.log("Start Press stored state", pressMoveSum[axis] || centerPcnt)

                                if (pressMoveSum[axis] === null) {
                                    pressMoveSum[axis] = centerPcnt
                                }


                            } else {
                                //        console.log("Start Press clear state", options)
                                pressMoveSum[axis] = centerPcnt;
                            }

                        }

                        pressMoveSum[axis] = centerPcnt + axisPosFunctions[axis](e);
                        let pointerPcnt = pressMoveSum[axis];
                        //    pointerPcnt = pressOrigin[axis]

                        // Percent of the surface for one unit of input. With a "track" element the whole range is a drag
                        // over the track, so the handle stays under the finger.
                        let upscale = 100/(axisLength+margin);
                        const track = options[i].track;
                        if (track) {
                            const size = axis === 'X' ? 'offsetWidth' : 'offsetHeight';
                            upscale = 100 * track[size] / (surfaceElement[size] * axisLength);
                        }
                        if (Math.abs(pointerPcnt - centerPcnt) > 2) {
                            dragged = true;
                        }
                        let inputPos = MATH.clamp(dragStart[axis] + (-centerPcnt + pointerPcnt)/upscale, min, max);

                        let inputFrac = handlePercent(options[i], inputPos, false);

                        let invert = options[i].invert;
                        if (invert === true) {
                            statusMap['AXIS_'+axis] = invertValue(options[i], inputPos);
                        } else {
                            statusMap['AXIS_'+axis] = inputPos;
                        }

                        if (axis === 'X') {
                            posX = inputFrac
                        }

                        if (axis === 'Y') {
                            posY = inputFrac
                        }
                        translateElement3DPercent(inputElement, posX, posY, 0);
                    }

                }


            }

        }

        let hasKeyState = false;
        let hadKeyState = false;

        function updateKeyState() {
            let posX = 0;
            let posY = 0;

            hadKeyState = hasKeyState;
            hasKeyState = false;

            for (let i = 0;i<options.length;i++) {
                let axis = options[i].axis
                //  axisPosFunctions[axis](e);

                let keyAdd = null;
                let keySub = null;

                if (options[i].keys) {
                    let keys = options[i].keys;
                    keyAdd = keys.add;
                    keySub = keys.sub;
                }






                // Keys from the UiElement input target (keyAdd/keySub), which PieceInput stores under the target's
                // sample: 'PRESS_add' for a press axis, 'AXIS_X_add' / 'AXIS_Y_add' for a drag axis.
                let sample = axis === 'PRESS' ? axis : 'AXIS_'+axis;

                if (typeof (statusMap[sample+'_add']) === 'string') {
                    keyAdd = statusMap[sample+'_add']
                }

                if (typeof (statusMap[sample+'_sub']) === 'string') {
                    keySub = statusMap[sample+'_sub']
                }

                let min =  options[i].min;
                let max =  options[i].max;
                let origin = options[i].origin;
                let autoZero = options[i].autoZero;

                let offsetFrac = MATH.calcFraction(min, max, origin);

                let keySum = keyToValue(keyAdd)

                    if (typeof (keySub) === 'string') {
                        keySum -=keyToValue(keySub)
                    }

                    if (keySum !== 0) {
                        hasKeyState = true;

                        if (axis === 'PRESS') {
                            statusMap[axis] = keySum;
                            continue;
                        }

                        if (hadKeyState === false) {
                            const value = leverValue(options[i]);
                            if (value !== null) keyMove[axis] = value;
                        }

                        keyMove[axis] += keySum*getFrame().tpf*(options[i].keySpeed || 1)

                        let inputPos = MATH.clamp(keyMove[axis], min, max);


                        let inputFrac = handlePercent(options[i], inputPos, options[i].invert === true);

                        statusMap['AXIS_'+axis] = inputPos;

                        if (axis === 'X') {
                            posX = inputFrac
                        }

                        if (axis === 'Y') {
                            posY = inputFrac
                        }

                    } else {
                        if (autoZero === true) {
                            // Let go while the other axis is still held: this one returns alone (else see pressEnd).
                            if (keyMove[axis] !== 0 && !pressActive) statusMap['AXIS_'+axis] = origin;
                            keyMove[axis] = 0;
                        }
                    }

                if (hasKeyState && axis !== 'PRESS') {
                    translateElement3DPercent(inputElement, posX, posY, 0);
                }

            }

            if (hasKeyState) {

            } else if (hadKeyState) {
                pressEnd();
            }

        }

        function activateDragSurface(surfaceElem, inputElem, sMap, opts) {
            surfaceElement = surfaceElem;
            inputElement = inputElem;
            statusMap = sMap;
            options = opts

            addPressStartFunction(surfaceElement, pressStart)
            addMouseMoveFunction(surfaceElement, pointerMove)
            addPressEndFunction(surfaceElement, pressEnd)
        }

        function activatePressSurface(surfaceElem, inputElem, sMap, opts) {
            surfaceElement = surfaceElem;
            inputElement = inputElem;
            statusMap = sMap;
            options = opts

            addPressStartFunction(surfaceElement, pressStart)
            addPressEndFunction(surfaceElement, pressEnd)
        }

        function getActive() {
            return pressActive;
        }

        function setActive(bool) {
            pressActive = bool;
        }

        this.call = {
            activateDragSurface:activateDragSurface,
            activatePressSurface:activatePressSurface,
            updateKeyState:updateKeyState,
            getActive:getActive,
            setActive:setActive
        }
    }
}

// The drag options of a widget: the UiElement "drag" block (statusMap['drag']: axes and travel) where the element has
// one, else the widget's code default (the same values).
/**
 * Where the drag handle sits for an axis value, in percent of its travel from the axis origin (inverted: from the
 * other end), as translateElement3DPercent takes it.
 */
/** An inverted axis mirrors the drag within its range (min..max): 0..1 gives 1 - value, -1..1 gives -value. */
function invertValue(opt, value) {
    return opt.min + opt.max - value;
}

function handlePercent(opt, value, inverted) {
    const pct = (MATH.calcFraction(opt.min, opt.max, value) - MATH.calcFraction(opt.min, opt.max, opt.origin)) * 100;
    return inverted ? 100 - pct : pct;
}

/** dragConfig axes with the lever's track element on each (lever widgets drag along their track). */
function trackedDragAxes(statusMap, fallback, track) {
    return dragConfig(statusMap, fallback).axes.map((axisOpts) => Object.assign({}, axisOpts, {track: track}));
}

function dragConfig(statusMap, fallback) {
    let drag = statusMap && statusMap['drag'];
    if (!drag || !drag.axes) {
        return fallback;
    }
    return {
        axes:drag.axes,
        travel:typeof (drag.travel) === 'number' ? drag.travel : fallback.travel
    };
}

export { InputDragPointer, dragConfig, trackedDragAxes }