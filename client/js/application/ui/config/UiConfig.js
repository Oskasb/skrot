import {lazyUiConfig} from "./UiConfigDocs.js";

// Code copies of the UI config docs in data/json/ui/config (schemas in data/schemas/config/ui). Each getter returns
// the copy, into which its doc is merged when it loads (and again on hot reload). Keep the values equal to the docs.

// ui_input_timing (urn:skrot:config:ui:InputTiming): tap and long-press timing of pointer input.
const INPUT_TIMING = {
    drag:{
        tapSeconds:0.25         // InputDragPointer: a release this soon is a tap (back to origin), a press this soon after the last one a double tap
    },
    longPress:{
        seconds:0.35,           // InputState / ElementListeners: press time for a long press
        cancelPixels:50         // ElementListeners: a drag this far (|dx| + |dy|, px) cancels the long press
    },
    trim:{
        tapSeconds:0.35,        // DomTrim: a press shorter than this ...
        tapPixels:6             // ... that moved less than this is a tap
    }
};

// ui_timing (urn:skrot:config:ui:UiTiming): show and hide durations of the HTML panels.
const UI_TIMING = {
    showSeconds:0.2,            // HtmlElement.showHtmlElement default transition
    hideSeconds:1.0,            // HtmlElement.hideHtmlElement default transition
    closeAfterHideSeconds:1.5,  // wait after hideHtmlElement before the panel is removed (hide + margin)
    reopenSeconds:1.5,          // wait between closing and reopening a character / inventory / vendor panel
    stashReopenSeconds:2.0      // the same for the stash
};

const inputTiming = lazyUiConfig('ui_input_timing', INPUT_TIMING);
const uiTiming = lazyUiConfig('ui_timing', UI_TIMING);

export {inputTiming, uiTiming}
