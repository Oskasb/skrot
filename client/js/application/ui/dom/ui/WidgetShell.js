import {poolFetch} from "../../../utils/PoolUtils.js";
import {unregisterPrerenderCallback} from "../../../utils/FrameCallbacks.js";

/**
 * The shell every vehicle UI widget repeated: initElement(statusMap, url, styleClass, onReady) opens its pooled
 * HtmlElement, closeElement() closes it (and drops the widget's prerender update, for widgets that register one).
 *   bind(statusMap, htmlElement): store them in the widget (htmlElement is null until the element is ready)
 *   setup(): wire the element once it is ready (drag surfaces, child elements)
 *   update: the widget's per-frame function, if it registers one as a prerender callback
 */
function widgetShell(owner, {bind, setup, update}) {
    let htmlElement = null;

    function initElement(statusMap, url, styleClass, onReady) {
        bind(statusMap, null);
        poolFetch('HtmlElement').initHtmlElement(url, null, statusMap, styleClass, function(htmlEl) {
            htmlElement = htmlEl;
            owner.htmlElement = htmlEl; // its iframe (container), for tools that place widgets (PieceInput getFrame)
            bind(statusMap, htmlEl);
            onReady(owner);
            if (setup) setup();
        });
    }

    function closeElement() {
        if (htmlElement) htmlElement.closeHtmlElement();
        if (update) unregisterPrerenderCallback(update);
    }

    return {initElement, closeElement};
}

export {widgetShell};
