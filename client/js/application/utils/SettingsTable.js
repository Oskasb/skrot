import {ENUMS} from "../ENUMS.js";

// The settings table: default, menu label and slider range of every setting key, the url-parameter presets and the
// settings menu pages. The live copy is the doc data/json/ui/config/ui_settings.json (urn:skrot:config:settings:Settings);
// this is its code copy, used until the doc has loaded or if it is missing. Keep the two equal.

const SETTINGS_FALLBACK = {
    id:'ui_settings',
    settings:[
        {key:'ENVIRONMENT_INDEX', label:'Environment', type:'range', min:0, max:9, default:0},
        {key:'BATTLE_CAMERA_MODE', default:0},
        {key:'DRAW_TILE_BOXES', default:1},
        {key:'RENDER_SCALE', default:1},
        {key:'NETWORK_RANDOM_DELAY', default:0},
        {key:'ADVENTURE_AUTO_SELECT_DISTANCE', default:2},
        {key:'TERRAIN_RANGE', default:2},
        {key:'INSTANCE_MULTIPLIER', default:1},
        {key:'LOD_BIAS', label:'Lod Bias', type:'range', min:1, max:99, default:40},
        {key:'VIEW_DISTANCE', default:2},
        {key:'VEGETATION_DENSITY', label:'Veg Density', type:'range', min:1, max:9, default:7},
        {key:'VEGETATION_RANGE', label:'Veg Range', type:'range', min:3, max:25, default:5},
        {key:'CAMERA_HORIZONTAL', default:15},
        {key:'CAMERA_VERTICAL', default:5},
        {key:'ZOOM_MAX', label:'Zoom Max', type:'range', min:0, max:100, default:60},
        {key:'ZOOM_MIN', label:'Zoom Min', type:'range', min:0, max:100, default:10},
        {key:'ZOOM_STRENGTH', default:25},
        {key:'LOOK_AHEAD', label:'Look Ahead', type:'range', min:0, max:100, default:20},
        {key:'ABOVE_HEIGHT', label:'Elevation', type:'range', min:-100, max:100, default:40},
        {key:'LOOK_ABOVE', label:'Look Above', type:'range', min:-100, max:100, default:50},
        {key:'RIG_STIFFNESS', label:'Stiffness', type:'range', min:0, max:100, default:45},
        {key:'CAMERA_TERRAIN_MIN', label:'Ground Min', type:'range', min:0, max:100, default:20},
        {key:'ROTATION_COMPENSATION', label:'Overcompensate', type:'range', min:-100, max:100, default:7},
        {key:'CHARACTER_STIFFNESS', label:'Auto Behind', type:'range', min:0, max:100, default:3},
        {key:'OBSTRUCTION_REACTIVITY', label:'Collide Push', type:'range', min:0, max:100, default:100},
        {key:'OBSTRUCTION_PENETRATION', label:'Collide Pierce', type:'range', min:0, max:100, default:50},
        {key:'ROLL_INFLUENCE', label:'Roll Influence', type:'range', min:0, max:100, default:0},
        {key:'PITCH_INFLUENCE', label:'Pitch Influence', type:'range', min:0, max:100, default:0},
        {key:'YAW_INFLUENCE', label:'Yaw Influence', type:'range', min:0, max:100, default:0},
        {key:'THROTTLE_INFLUENCE', label:'Throttle Influence', type:'range', min:0, max:100, default:0},
        {key:'FLIGHT_LOOK_AHEAD', label:'Look Ahead', type:'range', min:0, max:100, default:0},
        {key:'FLIGHT_LOOK_ABOVE', label:'Look Above', type:'range', min:-100, max:100, default:0},
        {key:'FLIGHT_ELEVATION', label:'Elevation', type:'range', min:-100, max:100, default:0},
        {key:'FLIGHT_STIFFNESS', label:'Stiffness', type:'range', min:0, max:100, default:0},
        {key:'FLIGHT_ROTATION_COMPENSATION', label:'Slack', type:'range', min:-100, max:100, default:0},
        {key:'DEBUG_VIEW_ACTIVE', label:'ACTIVE', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_RAYCASTS', label:'Physics Ray Casts', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_WHEELS', label:'View Wheels', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_LOD_TESTS', label:'Lod Tests', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_TERRAIN_QUERIES', label:'Terrain Queries', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_PHYSICS_SENSORS', label:'Physics Sensors', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_PHYSICS_KINEMATICS', label:'Physics Kinematics', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_PHYSICS_AABBS', label:'Physics AABBS', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_SKELETONS', label:'Skeletons', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_ATTACHMENTS', label:'Attachment Joints', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_PERFORMANCE', label:'Performance Stats', type:'range', min:0, max:1, default:0},
        {key:'DEBUG_VIEW_STATUS', label:'System Status', type:'range', min:0, max:1, default:0},
        {key:'PHYSICAL_DEBRIS', label:'Physical Debris', type:'range', min:0, max:800, default:50},
        {key:'DEBRIS_RANGE', label:'Debris Range', type:'range', min:3, max:50, default:20},
        {key:'DEBRIS_SCALE', default:0},
        {key:'DEBRIS_SCALE_MIN', label:'Debris Scale Min', type:'range', min:1, max:10, default:3},
        {key:'DEBRIS_SCALE_MAX', label:'Debris Scale Max', type:'range', min:5, max:20, default:10},
        {key:'DEBRIS_DEFORM', label:'Debris Deform', type:'range', min:0, max:10, default:0},
        {key:'ACTOR_INFLUENCE_PROBES', label:'Kick Probe Count', type:'range', min:0, max:10, default:3},
        {key:'ACTOR_INFLUENCE_REACH', label:'Kick Probe Reach', type:'range', min:1, max:20, default:3},
        {key:'ACTOR_INFLUENCE_POWER', label:'Kick Probe Power', type:'range', min:1, max:50, default:10},
        {key:'PHYSICS_VFX_INTENSITY', label:'Physics VFX Intensity', type:'range', min:0, max:20, default:3},
        {key:'BATTLE_BUTTON_LAYER', label:'Battle Buttons', type:'range', min:0, max:1, default:0},
        {key:'BATTLE_BUTTON_SCALE', label:'Battle Button Size', type:'range', min:-100, max:100, default:0},
        {key:'BATTLE_POINT_MOVE', label:'Battle Point Move', type:'range', min:0, max:1, default:0},
        {key:'OFFSET_CONTROL_STICK_X', label:'Stick Offset X', type:'range', min:-100, max:100, default:0},
        {key:'OFFSET_CONTROL_STICK_Y', label:'Stick Offset Y', type:'range', min:-100, max:100, default:0},
        {key:'OFFSET_CHAT_X', label:'Chat position X', type:'range', min:-100, max:100, default:0},
        {key:'OFFSET_CHAT_Y', label:'Chat position Y', type:'range', min:-100, max:100, default:0},
        {key:'CHAT_SCALE', label:'Chat scale', type:'range', min:-100, max:100, default:0},
        {key:'OFFSET_MINIMAP_X', label:'Minimap pos X', type:'range', min:-100, max:100, default:0},
        {key:'OFFSET_MINIMAP_Y', label:'Minimap pos Y', type:'range', min:-100, max:100, default:0},
        {key:'SCALE_MINIMAP', label:'Minimap scale', type:'range', min:-100, max:100, default:0},
        {key:'MAP_CSS', label:'CSS Map', type:'range', min:0, max:1, default:0},
        {key:'OFFSET_ADVENTURES_X', default:0},
        {key:'OFFSET_ADVENTURES_Y', default:0},
        {key:'SCALE_ADVENTURES', default:0},
        {key:'OFFSET_RBAR_X', label:'Right bar pos X', type:'range', min:-100, max:100, default:2},
        {key:'OFFSET_RBAR_Y', label:'Right bar pos Y', type:'range', min:-100, max:100, default:2},
        {key:'SCALE_RBAR', label:'Right bar scale', type:'range', min:-100, max:100, default:-30},
        {key:'TORQUE_BOOST', label:'Torque Boost', type:'range', min:0, max:9, default:0},
        {key:'SHOW_PIECE_POINTS', label:'Show Points', type:'range', min:0, max:1, default:0},
        {key:'SHOW_FLIGHT_FORCES', label:'Show Flight Forces', type:'range', min:0, max:1, default:0},
        {key:'ADD_SURFACE_UP_FORCE', label:'Add Up Forces', type:'range', min:-100, max:100, default:0}
    ],
    presets:[
        {id:'low', urlParam:'low', scale:0.5, scaleKeys:['TERRAIN_RANGE', 'PHYSICAL_DEBRIS', 'VIEW_DISTANCE', 'LOD_BIAS', 'VEGETATION_DENSITY', 'VEGETATION_RANGE', 'ACTOR_INFLUENCE_PROBES', 'PHYSICS_VFX_INTENSITY'], values:{RENDER_SCALE:2}},
        {id:'hi', urlParam:'hi', scale:2, scaleKeys:['TERRAIN_RANGE', 'PHYSICAL_DEBRIS', 'VIEW_DISTANCE', 'LOD_BIAS', 'VEGETATION_DENSITY', 'VEGETATION_RANGE', 'ACTOR_INFLUENCE_PROBES', 'PHYSICS_VFX_INTENSITY', 'INSTANCE_MULTIPLIER'], values:{RENDER_SCALE:1}},
        {id:'wild', urlParam:'wild', values:{TERRAIN_RANGE:4, PHYSICAL_DEBRIS:200, VIEW_DISTANCE:4, VEGETATION_DENSITY:7, VEGETATION_RANGE:2, ACTOR_INFLUENCE_PROBES:3, PHYSICS_VFX_INTENSITY:6, DEBRIS_RANGE:5, ACTOR_INFLUENCE_REACH:6, ACTOR_INFLUENCE_POWER:40}},
        {id:'dev', urlParam:'dev', values:{DEBUG_VIEW_ACTIVE:1, PHYSICAL_DEBRIS:0}}
    ],
    pages:[
        {label:'GENERAL', icon:'icon_settings', keys:['ENVIRONMENT_INDEX', 'LOD_BIAS', 'VEGETATION_RANGE', 'VEGETATION_DENSITY', 'TORQUE_BOOST', 'SHOW_PIECE_POINTS', 'DEBUG_VIEW_WHEELS', 'SHOW_FLIGHT_FORCES', 'ADD_SURFACE_UP_FORCE']},
        {label:'SOUND', icon:'icon_sound', controls:'audio', keys:[]},
        {label:'UI', icon:'CRAFT', keys:['OFFSET_MINIMAP_X', 'OFFSET_MINIMAP_Y', 'SCALE_MINIMAP', 'MAP_CSS', 'OFFSET_RBAR_X', 'OFFSET_RBAR_Y', 'SCALE_RBAR']},
        {label:'WORLD CAMERA', icon:'icon_camera', keys:['CHARACTER_STIFFNESS', 'ABOVE_HEIGHT', 'LOOK_ABOVE', 'LOOK_AHEAD', 'RIG_STIFFNESS', 'CAMERA_TERRAIN_MIN', 'ROTATION_COMPENSATION', 'OBSTRUCTION_REACTIVITY', 'OBSTRUCTION_PENETRATION', 'ZOOM_MAX', 'ZOOM_MIN'], hidden:true},
        {label:'FLiGHT CAMERA', icon:'icon_camera_flight', keys:['FLIGHT_LOOK_ABOVE', 'FLIGHT_LOOK_AHEAD', 'FLIGHT_ELEVATION', 'FLIGHT_STIFFNESS', 'THROTTLE_INFLUENCE', 'ROLL_INFLUENCE', 'PITCH_INFLUENCE', 'YAW_INFLUENCE', 'FLIGHT_ROTATION_COMPENSATION'], hidden:true},
        {label:'DEBUG RENDER', icon:'icon_paper_note', keys:['DEBUG_VIEW_ACTIVE', 'DEBUG_VIEW_ATTACHMENTS', 'DEBUG_VIEW_LOD_TESTS', 'DEBUG_VIEW_TERRAIN_QUERIES', 'DEBUG_VIEW_SKELETONS', 'DEBUG_VIEW_RAYCASTS', 'DEBUG_VIEW_PHYSICS_KINEMATICS', 'DEBUG_VIEW_PHYSICS_SENSORS', 'DEBUG_VIEW_PHYSICS_AABBS', 'DEBUG_VIEW_PERFORMANCE', 'DEBUG_VIEW_STATUS'], hidden:true},
        {label:'PHYSICS', icon:'USE', keys:['PHYSICAL_DEBRIS', 'DEBRIS_RANGE', 'DEBRIS_SCALE_MIN', 'DEBRIS_SCALE_MAX', 'DEBRIS_DEFORM', 'ACTOR_INFLUENCE_PROBES', 'ACTOR_INFLUENCE_REACH', 'ACTOR_INFLUENCE_POWER', 'PHYSICS_VFX_INTENSITY'], hidden:true},
        {label:'CONTROLS', icon:'icon_joystick', keys:['BATTLE_BUTTON_LAYER', 'BATTLE_BUTTON_SCALE', 'BATTLE_POINT_MOVE', 'OFFSET_CONTROL_STICK_X', 'OFFSET_CONTROL_STICK_Y'], hidden:true},
        {label:'CHAT', icon:'TALK', keys:['OFFSET_CHAT_X', 'OFFSET_CHAT_Y', 'CHAT_SCALE'], hidden:true}
    ]
};

// Default value of every setting key for the url parameters in effect: every ENUMS.Settings key starts at 0, then
// takes its table default, then each preset whose url parameter is set floors key*scale for its scaleKeys and sets
// its values, in table order (this reproduces the order of the old inline code in StatusUtils.js).
function settingsDefaults(table, hasUrlParam) {
    let defaults = {};
    for (let key in ENUMS.Settings) {
        defaults[key] = 0;
    }
    let settings = table.settings || [];
    for (let i = 0; i < settings.length; i++) {
        defaults[settings[i].key] = settings[i].default;
    }
    let presets = table.presets || [];
    for (let i = 0; i < presets.length; i++) {
        let preset = presets[i];
        if (!hasUrlParam(preset.urlParam)) {
            continue;
        }
        let scaleKeys = preset.scaleKeys || [];
        for (let j = 0; j < scaleKeys.length; j++) {
            defaults[scaleKeys[j]] = Math.floor(defaults[scaleKeys[j]] * preset.scale);
        }
        let values = preset.values || {};
        for (let key in values) {
            defaults[key] = values[key];
        }
    }
    return defaults;
}

function settingByKey(table, key) {
    let settings = table.settings || [];
    for (let i = 0; i < settings.length; i++) {
        if (settings[i].key === key) {
            return settings[i];
        }
    }
    return null;
}

/** The pages the menu shows: not the hidden ones, nor those whose code-made controls are not in availableControls. */
function visiblePages(table, availableControls) {
    return (table.pages || []).filter((page) => !page.hidden && (!page.controls || availableControls.includes(page.controls)));
}

export {SETTINGS_FALLBACK, settingsDefaults, settingByKey, visiblePages}
