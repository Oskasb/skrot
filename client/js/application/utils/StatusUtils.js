import {getUrlParam, isDev} from "./DebugUtils.js";
import {ENUMS} from "../ENUMS.js";
import {getLocalAccountStatus, storeLocalAccountStatus} from "../setup/Database.js";
import {SETTINGS_FALLBACK, settingsDefaults} from "../ui/config/SettingsTable.js";
import {loadUiConfig} from "../ui/config/UiConfigDocs.js";

// Setting defaults come from the settings table (ui/config/SettingsTable.js, live copy in the doc ui_settings), with
// the ?low, ?hi, ?wild and ?dev presets applied. The doc is requested on the first getSetting call.
let settingsTable = SETTINGS_FALLBACK;
let defaultSettings = settingsDefaults(settingsTable, getUrlParam);
let settingsDocRequested = false;

function applySettingsTable(table) {
    settingsTable = table;
    defaultSettings = settingsDefaults(table, getUrlParam);
}

function requestSettingsDoc() {
    settingsDocRequested = true;
    loadUiConfig(SETTINGS_FALLBACK.id, applySettingsTable);
}

function getSettingsTable() {
    return settingsTable;
}

function getActorBySelectedTarget(actor) {
    return GameAPI.getActorById(actor.getStatus(ENUMS.ActorStatus.SELECTED_TARGET))
}

function hasHostileTarget(actor) {
    let target = getActorBySelectedTarget(actor);
    if (target) {
        if (target.getStatus(ENUMS.ActorStatus.ATTITUDE) === 'HOSTILE') {
            return true;
        }
    }
}

function clearTargetSelection(actor) {
    actor.setStatusKey(ENUMS.ActorStatus.SELECTED_TARGET, '')
}

function clearActorEncounterStatus(actor) {
    if (isDev()) {
        actor.actorText.say("Clearing Encounter Status")
    }

    actor.setStatusKey(ENUMS.ActorStatus.DEAD, false);
    actor.setStatusKey(ENUMS.ActorStatus.TRAVEL_MODE, ENUMS.TravelMode.TRAVEL_MODE_WALK);
    actor.setStatusKey(ENUMS.ActorStatus.HAS_TURN, false);
    actor.setStatusKey(ENUMS.ActorStatus.HAS_TURN_INDEX, -1);
    actor.setStatusKey(ENUMS.ActorStatus.SELECTED_TARGET, '');
    actor.setStatusKey(ENUMS.ActorStatus.SEQUENCER_SELECTED, false);
    actor.setStatusKey(ENUMS.ActorStatus.PARTY_SELECTED, false);
    actor.setStatusKey(ENUMS.ActorStatus.REQUEST_PARTY, '');
    actor.setStatusKey(ENUMS.ActorStatus.RETREATING, '');
    actor.setStatusKey(ENUMS.ActorStatus.EXIT_ENCOUNTER, '');
    actor.setStatusKey(ENUMS.ActorStatus.ACTIVATING_ENCOUNTER, '');
    actor.setStatusKey(ENUMS.ActorStatus.ACTIVATED_ENCOUNTER, '');
    actor.setStatusKey(ENUMS.ActorStatus.SELECTED_ENCOUNTER, '');
    actor.setStatusKey(ENUMS.ActorStatus.DAMAGE_APPLIED, 0);
    actor.setStatusKey(ENUMS.ActorStatus.NAVIGATION_STATE, ENUMS.NavigationState.WORLD)
    actor.setStatusKey(ENUMS.ActorStatus.ACTIVE_UI_STATES, [])

}

function getPlayerStatus(key) {
    return GameAPI.getPlayer().getStatus(key);
}

function setPlayerStatus(key, value) {
    GameAPI.getPlayer().setStatusKey(key, value);
}

function getSelectedActorStatus(key) {
    let selectedActor = GameAPI.getGamePieceSystem().getSelectedGameActor();
    if (!selectedActor) {
        return null;
    }
    return selectedActor.getStatus(key);
}

function setSelectedActorStatus(key, value) {
    let selectedActor = GameAPI.getGamePieceSystem().getSelectedGameActor();
    if (!selectedActor) {
        return null;
    }
    return selectedActor.setStatusKey(key, value);
}

function testStatusConditions(conditions) {
    if (isDev()) {
        return true
    }
    for (let i = 0; i < conditions.length; i++) {
        let cnd = conditions[i];
        let value = cnd.value;
        let status = null;

        if (typeof (cnd['ActorStatus']) === 'string') {
            status = getSelectedActorStatus(cnd['ActorStatus'])
        } else if (typeof (cnd['PlayerStatus']) === 'string') {
            status = getPlayerStatus(cnd['PlayerStatus'])
        }
        if (status === null) {
            return value === null;
        }

        if (typeof (status) === 'string') {
            if (status !== value) {
                return false;
            }
        } else if (typeof (status) === 'number') {
            if (status < value) {
                return false;
            }
        } else if (typeof (status) === 'object') {
            if (typeof (status.length) === 'number') {
                if (status.indexOf(value) === -1) {
                    return false;
                }
            }
        }
    }
    return true;
}

function setStatusValues(statusValues) {
    for (let i = 0; i < statusValues.length; i++) {
        let statusValue = statusValues[i];
        let value = statusValue.value;
        let status = null;

        if (typeof (statusValue['ActorStatus']) === 'string') {
            status = getSelectedActorStatus(statusValue['ActorStatus'])
            if (typeof (status.length) === 'number') {
                if (status.indexOf(value) === -1) {
                    status.push(value)
                }
            } else {
                status = value;
            }
            setSelectedActorStatus(statusValue['ActorStatus'], status);
        } else if (typeof (statusValue['PlayerStatus']) === 'string') {
            status = getPlayerStatus(statusValue['PlayerStatus'])
            if (typeof (status.length) === 'number') {
                if (status.indexOf(value) === -1) {
                    status.push(value)
                }
            } else {
                status = value;
            }
            setPlayerStatus(statusValue['PlayerStatus'], status)
        }
    }
    GameAPI.worldModels.notifyConditionsPossiblyChanged()
}

function getSetting(key) {
    if (!settingsDocRequested) {
        requestSettingsDoc();
    }
    let settings = getLocalAccountStatus(ENUMS.AccountStatus.ACCOUNT_SETTINGS) || {};
    if (settings[key] !== undefined) {
        return settings[key];
    }
    if (defaultSettings[key] !== undefined) {
        return defaultSettings[key];
    }
    return null;
}

function setSetting(key, value) {
    let settings = getLocalAccountStatus(ENUMS.AccountStatus.ACCOUNT_SETTINGS) || {};
    settings[key] = value;
    storeLocalAccountStatus(ENUMS.AccountStatus.ACCOUNT_SETTINGS, settings);
    return value;
}

export {
    getActorBySelectedTarget,
    hasHostileTarget,
    clearTargetSelection,
    clearActorEncounterStatus,
    setPlayerStatus,
    getPlayerStatus,
    getSelectedActorStatus,
    testStatusConditions,
    setStatusValues,
    getSetting,
    setSetting,
    getSettingsTable
}