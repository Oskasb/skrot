import {evt} from "../../application/event/evt.js";
import {ENUMS} from "../../application/ENUMS.js";
import {setSetting} from "../../application/utils/StatusUtils.js";
import {getGameWorld} from "../../application/utils/GameUtils.js";
import {openLandingSetup} from "../../application/ui/dom/DomLandingSetup.js";

function applyCameraSelection(select) {
    evt.dispatch(ENUMS.Event.CAMERA_SELECTION, {select:select})
}

function applyEnvironmentSelection(select) {
    setSetting(ENUMS.Settings.ENVIRONMENT_INDEX, select);
}

function applyScenarioSelection(select) {
    getGameWorld().call.loadScenario(select);
}

// A game:LandingSetup: the player chooses runway, aircraft and approach, then its scenario starts with them.
function applyLandingSetup(select) {
    openLandingSetup(select, (scenario, controllable) => getGameWorld().call.loadScenario(scenario, [controllable]));
}

const selectCalls = {}
selectCalls['APPLY_CAMERA_SELECTION'] = applyCameraSelection
selectCalls['APPLY_ENV_SELECTION'] = applyEnvironmentSelection
selectCalls['APPLY_SCENARIO'] = applyScenarioSelection
selectCalls['OPEN_LANDING_SETUP'] = applyLandingSetup

export {selectCalls}