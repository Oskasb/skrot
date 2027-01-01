import {getUrlParam} from "./UrlParams.js";
import {ENUMS} from "../ENUMS.js";
import {getLocalAccountStatus, storeLocalAccountStatus} from "../setup/Database.js";
import {SETTINGS_FALLBACK, settingsDefaults} from "./SettingsTable.js";
import {loadDoc} from "../load/ConfigDocs.js";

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
    loadDoc(SETTINGS_FALLBACK.id, applySettingsTable);
}

function getSettingsTable() {
    return settingsTable;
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

/** The value the player has chosen for a setting, or null while it is at its default. */
function getSavedSetting(key) {
    let settings = getLocalAccountStatus(ENUMS.AccountStatus.ACCOUNT_SETTINGS) || {};
    return settings[key] ?? null;
}

function setSetting(key, value) {
    let settings = getLocalAccountStatus(ENUMS.AccountStatus.ACCOUNT_SETTINGS) || {};
    settings[key] = value;
    storeLocalAccountStatus(ENUMS.AccountStatus.ACCOUNT_SETTINGS, settings);
    return value;
}

export {
    getSetting,
    getSavedSetting,
    setSetting,
    getSettingsTable
}