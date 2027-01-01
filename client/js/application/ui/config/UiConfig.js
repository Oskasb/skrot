import {lazyDoc} from "../../load/ConfigDocs.js";
import {MATH} from "../../MATH.js";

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
    stashReopenSeconds:2.0,     // the same for the stash
    lootNoticeSeconds:3.2,      // DomLootNotice: a loot notice hides after this
    lootNoticeStaggerSeconds:0.2, // ... and queued notices show this far apart
    loadStallSeconds:2.0        // DomLoadScreen: without progress for this long the load screen says loading is stuck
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

// ui_map (urn:skrot:config:ui:Map): minimap and world map zoom, indicators and colours (DomMinimap, DomWorldmap).
const MAP = {
    renderer:"css",                                 // how the maps are drawn until the player switches: css or webgpu
    gpu:{                                           // the WebGPU maps (GpuMaps)
        maxPixelRatio:2,
        minimapFps:30,                              // most redraws of the minimap per second (a zoom has them all)
        zoomSeconds:0.35,                           // a zoom step glides for about this long
        tileFadeSeconds:0.2,
        trail:{points:120, seconds:0.25, color:"rgba(90, 225, 255, 0.95)"},
        gridColor:"rgba(225, 255, 255, 0.25)",
        labelColor:"rgba(210, 255, 243, 0.9)"
    },
    minimap:{
        zoom:{init:4, min:4, max:200, inFactor:1.3, outFactor:0.7},
        scaleTicks:{count:4, distance:600},         // scale marks at +-distance (m) on both axes
        indicator:{scale:19, offsetTop:-25},        // player / adventure markers: % per map %, and top offset (%)
        adventureRange:150,                         // adventures further than this (m) from the map centre are hidden
        colors:{
            player:"rgba(255, 255, 255, 1)",
            adventureBorder:"rgba(255, 255, 0, 1)",
            adventureFill:"rgba(155, 155, 0, 0.3)"
        },
        camera:{                                    // camera view cone
            aspectFactor:0.4,                       // half angle = sqrt-curve(aspect * aspectFactor) * angleDegrees
            angleDegrees:45,
            scaleZoom:30,                           // cone scale = zoom / scaleZoom
            edgeColor:"rgba(127, 255, 255, 0.8)",
            centerColor:"rgba(127, 255, 255, 0.15)"
        },
        path:{markers:16, markSeconds:0.05}         // travel trail: marker count, seconds of travel between markers
    },
    worldmap:{
        zoom:{init:4, min:1, max:128, inFactor:2, outFactor:0.5},
        gridSpacing:1000,                           // grid line spacing (m) at zoom 1, /10 per decade of zoom above 10
        background:"rgb(66, 71, 98)"
    }
};

// ui_units (urn:skrot:config:ui:Units): display unit and decimals per quantity (see formatUnit).
const UNITS = {
    speed:{unit:"km/h", decimals:0},
    altitude:{unit:"m", decimals:0},
    climb:{unit:"m/s", decimals:1},
    distance:{unit:"m", decimals:1}
};

const inputTiming = lazyDoc('ui_input_timing', INPUT_TIMING);
const uiTiming = lazyDoc('ui_timing', UI_TIMING);
const logChannels = lazyDoc('ui_log_channels', LOG_CHANNELS);
const mapConfig = lazyDoc('ui_map', MAP);
const unitsConfig = lazyDoc('ui_units', UNITS);

// Display units: value in the unit per SI unit (m/s for speeds, m for lengths). The Units schema lists the same names.
const UNIT_FACTORS = {
    "m/s":1,
    "km/h":3.6,
    "knots":1 / 0.514444,
    "m":1,
    "km":0.001,
    "ft":1 / 0.3048,
    "ft/min":60 / 0.3048
};

// Formats an SI value (m/s or m) for display in its quantity's unit with its decimals (MATH.numberToDigits rounds
// at 0 decimals and truncates above). withUnit appends the unit name.
function formatUnit(quantity, siValue, withUnit) {
    let cfg = unitsConfig()[quantity];
    if (!cfg) {
        return MATH.numberToDigits(siValue);
    }
    let factor = UNIT_FACTORS[cfg.unit] || 1;
    let value = factor === 1 ? siValue : siValue * factor;
    let text = cfg.decimals === 0 ? MATH.numberToDigits(value, 0) : MATH.numberToDigits(value, cfg.decimals, cfg.decimals);
    return withUnit ? text + cfg.unit : text;
}

export {inputTiming, uiTiming, logChannels, mapConfig, unitsConfig, formatUnit}
