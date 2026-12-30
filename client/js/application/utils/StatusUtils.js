import {getUrlParam} from "./DebugUtils.js";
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
    setPlayerStatus,
    getPlayerStatus,
    getSelectedActorStatus,
    getSetting,
    setSetting,
    getSettingsTable
}