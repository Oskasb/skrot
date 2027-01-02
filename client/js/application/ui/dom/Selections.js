import {evt} from "../../event/evt.js";
import {ENUMS} from "../../ENUMS.js";
import {getSavedSetting, setSetting} from "../../utils/StatusUtils.js";
import {getGameWorld} from "../../utils/GameUtils.js";

function applyCameraSelection(select) {
    evt.dispatch(ENUMS.Event.CAMERA_SELECTION, {select:select})
}

function applyFlightMode(select) {
    evt.dispatch(ENUMS.Event.FLIGHT_MODE_SELECTION, {select:select})
}

function applyEnvironmentSelection(select) {
    setSetting(ENUMS.Settings.ENVIRONMENT_INDEX, select);
}

function applyScenarioSelection(select) {
    getGameWorld().call.loadScenario(select);
}

function applyStory(select) {
    getGameWorld().call.startStory(select);
}

const selectCalls = {}
selectCalls['APPLY_CAMERA_SELECTION'] = applyCameraSelection
selectCalls['APPLY_FLIGHT_MODE'] = applyFlightMode
selectCalls['APPLY_ENV_SELECTION'] = applyEnvironmentSelection
selectCalls['APPLY_SCENARIO'] = applyScenarioSelection
selectCalls['START_STORY'] = applyStory

// What is chosen already when a row of buttons appears, for calls that keep their choice in a setting; null for none.
const savedSelections = {
    APPLY_ENV_SELECTION: () => getSavedSetting(ENUMS.Settings.ENVIRONMENT_INDEX)
}

export {selectCalls, savedSelections}