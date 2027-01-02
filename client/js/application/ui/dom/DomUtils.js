import {attachKiosk} from "../MobileKiosk.js";
import {MATH} from "../../MATH.js";
import {getFrame} from "../../utils/DataUtils.js";
import {Vector2} from "three";

let rect = {
    centerX:0,
    centerY:0,
    width:0,
    height:0,
    x:0,
    y:0
};

let refDiv;

    function setRefDiv(div) {
        refDiv = div;
    }

    function getRefDiv() {
        return refDiv;
    }

    function getWindowBoundingRect() {
        return document.body.getBoundingClientRect();
    }

    function getElementById(id) {
        return document.getElementById(id);
    }

    function rootFontSize() {
        return refDiv.style.fontSize;
    }

    function removeDivElement(div) {
        if (div.parentNode) div.parentNode.removeChild(div);
    }

    function clearDivArray(array) {
            while(array.length) {
                removeDivElement(array.pop());
            }
    }

    function  addElementClass(element, styleClass) {
        element.classList.add(styleClass);
    }

    function removeElementClass(element, styleClass) {
        element.classList.remove(styleClass);
    }

    function setElementClass(element, styleClass) {
    //    setTimeout(function() {
            element.className = styleClass; //  "game_base "+styleClass;
    //    }, 0);
    }

    function createDivElement(parent, id, html, styleClass) {
        if (typeof(parent) === "string") parent = document.getElementById(parent);
        let newdiv = createElement(parent, id, 'div', html, styleClass);
        return newdiv;
    }

    function trackTouches(iframe) {
        function onTouch(e) {
            iframe.touched = e.touches.length > 0;
            if (!iframe.touched && iframe.closing) {
                setTimeout(function() {removeElement(iframe)}, 0);
            }
        }
        const doc = iframe.contentDocument;
        const passive = {capture:true, passive:true};
        doc.addEventListener('touchstart', onTouch, passive);
        doc.addEventListener('touchend', onTouch, passive);
        doc.addEventListener('touchcancel', onTouch, passive);
    }

    /** Hides the iframe at once, and removes it when no finger is on it: a browser whose touched iframe is removed (the
     * button that starts a flight closes its own row) sends no more touches to the other iframes. */
    function removeIframeElement(iframe) {
        if (!iframe.touched) {
            removeElement(iframe);
            return;
        }
        iframe.closing = true;
        iframe.style.transition = 'none';
        iframe.style.opacity = 0;
        iframe.style.pointerEvents = 'none';
    }

    function createIframeElement(parent, id, source, styleClass, loadedCallback) {
        if (typeof (parent) === 'string') {
             parent = document.getElementById(parent);
        }

        let  iframe = createElement(parent, id, 'iframe', "", styleClass)
        iframe.setAttribute('src', source);
        iframe.setAttribute('name', id);
        iframe.onload = function(){
            attachKiosk(iframe.contentDocument);
            trackTouches(iframe);
            loadedCallback(iframe);
        };

        return iframe;
    }

    function createElement(parent, id, type, html, styleClass) {
        let index = parent.getElementsByTagName("*");
        let elem = document.createElement(type, [index]);
        elem.setAttribute('id', id);
        elem.className = styleClass; // "game_base "+styleClass;

        if (html) {
            setElementHtml(elem, html)
        }

        parent.appendChild(elem);
        return elem;
    }


    function setElementHtml(element, text) {
        if (typeof(element) == "string") element = getElementById(element);

        setTimeout(function() {
            element.innerHTML = text;
        },1)
    }

    function applyElementTransform(element, transform, time) {
        if (!time) time = 0;
        let transformPrefix = getTransformPrefix();
 //       setTimeout(function() {
            element.style[transformPrefix] = transform;
 //       },time)
    }

    function removeElement(element) {
        removeElementChildren(element);
        removeDivElement(element);
    }

    function removeElementChildren(element) {
        if (element.childNodes )
        {
            while ( element.childNodes.length >= 1 )
            {
                element.removeChild(element.firstChild);
            }
        }
    }


    function disableElementInteraction(element) {

        element.style.pointerEvents = "none";
        element.style.cursor = "";

        for (let index in element.soundInteractionListeners) {
            element.removeEventListener(index, element.soundInteractionListeners[index], null);
        }


        for (let index in element.interactionListeners) {

            if (element.interactionListeners[index].isEnabled == true) {
                element.removeEventListener(index, element.interactionListeners[index].clickFunc, false);
                element.interactionListeners[index].isEnabled = false;
            }
        }
    }

    function enableElementInteraction(element) {
        element.style.pointerEvents = "auto";
        element.style.cursor = "pointer";

        for (let index in element.soundInteractionListeners) {
            element.addEventListener(index, element.soundInteractionListeners[index], null);
        }


        for (let index in element.interactionListeners) {
            if (element.interactionListeners[index].isEnabled == false) {
                element.addEventListener(index, element.interactionListeners[index].clickFunc, false);
                element.interactionListeners[index].isEnabled = true;
            }
        }
    }

    function addClickFunction(element, clickFunc) {
        element.style.pointerEvents = "auto";
        element.style.cursor = "pointer";
        element.addEventListener('click', clickFunc);
    }

    function addMouseMoveFunction(element, cb) {
        element.style.pointerEvents = "auto";
        element.style.cursor = "pointer";
        element.addEventListener('pointermove', cb, { passive: true});
    //    element.addEventListener('touchmove', cb, { passive: true});
    }

    function addPressStartFunction(element, cb) {
        element.style.pointerEvents = "auto";
        element.style.cursor = "pointer";
        element.addEventListener('pointerdown', cb);
    //    element.addEventListener('touchstart', cb);
    }

    function addPressEndFunction(element, cb) {
        element.style.pointerEvents = "auto";
        element.style.cursor = "pointer";
        element.addEventListener('pointercancel', cb);
    //    element.addEventListener('touchend', cb);
        element.addEventListener('pointerout', cb);
        element.offsetParent.addEventListener('pointerup', cb);
        element.offsetParent.addEventListener('pointercancel', cb);
     //   element.offsetParent.addEventListener('touchcancel', cb);
    }

    let recalculate = true;

    let recalcFrame = 0;

    function notifyDomResize() {
        recalculate = true;
        recalcFrame = getFrame().frame;
    }


    function translateElement3DPercent(element, x, y, z) {

        if (!element.parent) {
            element.style.transformStyle = 'preserve-3d'
            element.parent = element.offsetParent
            element.parent.style.transformStyle = 'preserve-3d';
            element.parentHeight = element.parent.offsetHeight;
            element.parentWidth = element.parent.offsetWidth;
            recalculate = true;
            recalcFrame = getFrame().frame;
        }

        if (recalculate === true) {

            element.parentHeight = element.parent.offsetHeight;
            element.parentWidth = element.parent.offsetWidth;
            let frame = getFrame().frame;
            if (recalcFrame < frame -2 ) {
                recalculate = false;
            }
        }

        let parentHeight = element.parentHeight;
        let parentWidth = element.parentWidth;
        let pxX = parentWidth * x / 100;
        let pxY = parentHeight * y / 100;
        let trf = "translate3d("+pxX+"px, "+pxY+"px, "+z+"px)";
        if (element.style.transform !== trf) {
            element.style.transform = trf;
        }
    }


    /** Moves the mark of an actual state along its lever track (fractions). Hidden for a piece without that part. */
    function placeLeverMark(element, x, y) {
        const known = Number.isFinite(x) && Number.isFinite(y);
        element.style.visibility = known ? '' : 'hidden';
        if (known) translateElement3DPercent(element, x*100, y*100, 0);
    }

    function buildCssTransform(x, y, z, rotY, scale, unit) {
        let trf = "translate3d("+MATH.decimalify(x, 10)+unit+", "+MATH.decimalify(y, 10)+unit+", "+z+")";

        if (typeof(rotY) === 'number') {
            trf += " rotate3d( 0, 0, 1,"+MATH.decimalify(rotY, 100)+"rad)"
        }

        if (typeof (scale) === 'number') {
            trf += " scale3d( "+scale+", "+scale+", 1)";
        }
        return trf;
    }

    function transformElement3DPercent(element, x, y, z, rotY, scale) { // div, left, top, depth, eulerY

        let trf = buildCssTransform(x, y, z, rotY, scale, '%')

        if (element.style.transform !== trf) {
            element.style.transform = trf;
        }
    }

    function pointerEventToPercentX(e) {
        let x = e.pageX;
        if (e.touches) {
          x = e.touches[0].pageX;
        }

        let width = e.target.offsetWidth;
        return MATH.percentify(x, width)

    }

function pointerEventToPercentY(e) {
    let y = e.pageY;
    if (e.touches) {
        y = e.touches[0].pageY;
    }
    let height = e.target.offsetHeight;
    return MATH.percentify(y, height)
}

const pointerPositions = {};


    function pointerMove(e) {
        let id = e.pointerId;
        let position = pointerPositions[id];
        if ( position === undefined ) {
            position = new Vector2();
            pointerPositions[id] = {
                pressStart:new Vector2(),
                position:position
            }
        }
        pointerPositions[id].position.set(e.pageX, e.pageY)
    }


function pointerEventToMoveX(e) {
    pointerMove(e)
    let id = e.pointerId;
    let x = pointerPositions[id].position.x - pointerPositions[id].pressStart.x
    let width = e.target.offsetWidth;
    return MATH.percentify(x, width, true)
}

function pointerEventToMoveY(e) {
    pointerMove(e)
    let id = e.pointerId;
    let y = pointerPositions[id].position.y - pointerPositions[id].pressStart.y
    let height = e.target.offsetHeight;
    return MATH.percentify(y, height, true)
}

function registerPressStart(e) {
    let id = e.pointerId;
    let position = pointerPositions[id];
    if ( position === undefined ) {
        position = new Vector2();
        pointerPositions[id] = {
            pressStart:new Vector2(),
            position:position
        }
    }
    pointerPositions[id].pressStart.set(e.pageX, e.pageY)
    pointerPositions[id].position.set(e.pageX, e.pageY)
}

// A widget's placement from data (game:PieceUi "layout", made in the UI design tool), set inline on its iframe so it
// wins over the iframe's class rule (html/css/base.css). Units are the widget's em (1/900 of the short screen side,
// GameScreen): x / y move the widget in from the anchored edges, or off the centre for a centre anchor (positive right
// / down); w / h size it. transform is left alone: showing and hiding the element animate it.
const WIDGET_ANCHORS = ['top_left', 'top_center', 'top_right', 'mid_left', 'center', 'mid_right', 'bottom_left', 'bottom_center', 'bottom_right'];

function widgetAnchorSides(anchor) {
    const [v, h] = (WIDGET_ANCHORS.includes(anchor) ? anchor : 'top_left').split('_');
    const vertical = v === 'top' ? 'top' : v === 'bottom' ? 'bottom' : 'mid';
    const horizontal = anchor === 'center' ? 'center' : h === 'left' ? 'left' : h === 'right' ? 'right' : 'center';
    return {vertical: anchor === 'center' ? 'mid' : vertical, horizontal};
}

function applyWidgetLayout(elem, layout) {
    if (!elem || !layout) return;
    const {vertical, horizontal} = widgetAnchorSides(layout.anchor);
    const em = (n) => (n || 0) + 'em';
    const s = elem.style;
    s.position = 'absolute';
    s.border = 'none';
    if (!s.zIndex) s.zIndex = '100000';
    s.width = em(layout.w);
    s.height = em(layout.h);
    s.left = s.right = s.top = s.bottom = 'auto';
    if (horizontal === 'left') s.left = em(layout.x);
    else if (horizontal === 'right') s.right = em(layout.x);
    else s.left = `calc(50% - ${(layout.w || 0) / 2}em + ${em(layout.x)})`;
    if (vertical === 'top') s.top = em(layout.y);
    else if (vertical === 'bottom') s.bottom = em(layout.y);
    else s.top = `calc(50% - ${(layout.h || 0) / 2}em + ${em(layout.y)})`;
}

/** Drops a data layout: the iframe's class rule places it again. */
function clearWidgetLayout(elem) {
    if (!elem) return;
    for (const key of ['position', 'border', 'zIndex', 'width', 'height', 'left', 'right', 'top', 'bottom']) elem.style[key] = '';
}

// A widget's texts from data (game:PieceUi "labels"): slot -> text, into its template's [data-label="<slot>"] elements.
function applyWidgetLabels(doc, labels) {
    if (!doc || !labels) return;
    for (const slot in labels) {
        const elems = doc.querySelectorAll(`[data-label="${slot}"]`);
        for (let i = 0; i < elems.length; i++) elems[i].textContent = labels[slot];
    }
}

// A widget's inner styling from data (game:PieceUi "styles"): selector -> {css-property: value}, as one stylesheet of
// !important rules at the end of the widget page's head, so it wins over the template's stylesheets and also reaches
// elements the widget makes later. Calling it again replaces the rules (the UI design tool edits them live). A selector
// the page cannot parse is skipped; values lose any rule breakers ({ } ; < >), which the schema already forbids.
function applyWidgetStyles(doc, styles) {
    if (!doc || !doc.head) return;
    let sheet = doc.getElementById('piece-styles');
    if (!styles || !Object.keys(styles).length) {
        if (sheet) sheet.textContent = '';
        return;
    }
    const rules = [];
    for (const selector in styles) {
        try { doc.querySelector(selector); } catch (e) { continue; }
        const decls = [];
        for (const prop in styles[selector]) {
            const value = String(styles[selector][prop]).replace(/[{};<>]/g, '').trim();
            if (value) decls.push(`${prop}: ${value} !important;`);
        }
        if (decls.length) rules.push(`${selector} { ${decls.join(' ')} }`);
    }
    if (!sheet) {
        sheet = doc.createElement('style');
        sheet.id = 'piece-styles';
        doc.head.appendChild(sheet);
    }
    sheet.textContent = rules.join('\n');
}

export {
    WIDGET_ANCHORS,
    applyWidgetLayout,
    widgetAnchorSides,
    clearWidgetLayout,
    applyWidgetLabels,
    applyWidgetStyles,
    setRefDiv,
    getRefDiv,
    getWindowBoundingRect,
    getElementById,
    rootFontSize,
    removeDivElement,
    clearDivArray,
    addElementClass,
    removeElementClass,
    setElementClass,
    createDivElement,
    createIframeElement,
    removeIframeElement,
    createElement,
    setElementHtml,
    applyElementTransform,
    removeElement,
    removeElementChildren,
    disableElementInteraction,
    enableElementInteraction,
    addClickFunction,
    addMouseMoveFunction,
    addPressStartFunction,
    addPressEndFunction,
    translateElement3DPercent,
    placeLeverMark,
    transformElement3DPercent,
    buildCssTransform,
    pointerEventToPercentX,
    pointerEventToPercentY,
    pointerEventToMoveX,
    pointerEventToMoveY,
    registerPressStart,
    notifyDomResize
};