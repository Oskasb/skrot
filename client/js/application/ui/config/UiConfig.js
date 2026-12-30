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

// ui_log_channels (urn:skrot:config:ui:LogChannels): text colour per log channel on the load screen.
const LOG_CHANNELS = {
    channels:{
        client_state:"#fea",
        pipeline_message:"#cfc",
        connection_status:"#9fd",
        button_update:"#ff0",
        pipeline_error:"#f66",
        ping_tracker:"#af6",
        receive_error:"#f33",
        connection_error:"#fa2",
        undefined:"#aaf",           // messages without a channel
        system_status:"#f8F",
        own_player_name:"#fbf",
        server_message:"#4f9"
    },
    fallback:"#f04"                  // channels not listed
};

const inputTiming = lazyUiConfig('ui_input_timing', INPUT_TIMING);
const uiTiming = lazyUiConfig('ui_timing', UI_TIMING);
const logChannels = lazyUiConfig('ui_log_channels', LOG_CHANNELS);

export {inputTiming, uiTiming, logChannels}
