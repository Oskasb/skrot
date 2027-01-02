import {poolFetch, poolReturn} from "../../utils/PoolUtils.js";
import {getSetting, getSettingsTable, setSetting} from "../../utils/StatusUtils.js";
import {settingByKey, visiblePages} from "../../utils/SettingsTable.js";
import {ENUMS} from "../../ENUMS.js";
import {addClickFunction, addElementClass, clearDivArray, createDivElement, removeElementClass} from "./DomUtils.js";
import {getEnvironment} from "../../../3d/three/ThreeContext.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../utils/FrameCallbacks.js";
import {DomAudioControls} from "./DomAudioControls.js";

let htmlElement = null;
let statusMap = {};
let pages = [];

/** The index of the last environment there is (the environment tool can add some). */
function lastEnvironment(fallback) {
    let ids = getEnvironment().getStatusMap().configIds;
    return ids ? ids.length - 1 : fallback;
}

// The menu pages come from the settings table (ui/config/SettingsTable.js, live copy in the doc ui_settings) and are
// rebuilt each time the menu opens. Pages marked hidden are defined but not shown, nor is the sound page without audio.
function buildPages() {
    let table = getSettingsTable();
    let tablePages = visiblePages(table, audioCallbacks ? ['audio'] : []);
    let list = [];
    for (let i = 0; i < tablePages.length; i++) {
        let page = tablePages[i];
        let settings = [];
        for (let j = 0; j < page.keys.length; j++) {
            let key = page.keys[j];
            let setting = settingByKey(table, key) || {key:key, default:0};
            settings.push({
                name:setting.label || key,
                key:key,
                type:setting.type || 'range',
                min:setting.min,
                max:key === ENUMS.Settings.ENVIRONMENT_INDEX ? lastEnvironment(setting.max) : setting.max,
                default:setting.default
            });
        }
        list.push({label:page.label, icon_class:page.icon || '', controls:page.controls, settings:settings});
    }
    return list;
}

let settingContainers = [];
let onReset = null;
let audioCallbacks = null;
let audioControls = null;

let activePage = null;

function clearAudioControls() {
    if (audioControls) audioControls.dispose();
    audioControls = null;
}

function attachSettingControl(parent, setting, htmlElem) {
    let key = setting.key;

    let box = createDivElement(parent, 'box_'+key, '', 'control_container height_024');

    if (statusMap[key] === null) {
        statusMap[key] = setting.default;
    }

    let iHtml = '<h3>'+setting.name+'</h3>';
    if (setting.type === 'range') {
        iHtml +=  '<input id='+key+" type="+setting.type+" value="+statusMap[key]+" min="+setting.min+" max="+setting.max+'>'
        iHtml +=  '<p id='+key+'_value>'+statusMap[key]+'</p>'
    } else if (setting.type === 'select') {

        iHtml +=  '<select name='+setting.name+' id='+setting.key+'></select>';
        iHtml +=  '<h2 id='+key+'_value>'+statusMap[key]+'</h2>'
        setTimeout(function() {
            htmlElem.call.populateSelectList(key, setting.list)
        }, 100)
    }

    createDivElement(box, 'container_' + key, iHtml, 'slider_container');
    settingContainers.push(box);



}

function activatePage(page) {
    if (activePage!== null) {
        removeElementClass(activePage.buttonDiv, 'bar_button_active')
    }
    console.log('activatePage', page);
    let pageName = htmlElement.call.getChildElement('page_name');
    pageName.innerHTML = page.label;
    activePage = page;
    addElementClass(page.buttonDiv, 'bar_button_active');
    clearDivArray(settingContainers);
    clearAudioControls();
    let dynamicContainer = htmlElement.call.getChildElement('dynamic_container');
    for (let i = 0; i < page.settings.length; i++) {
        attachSettingControl(dynamicContainer, page.settings[i], htmlElement)
    }
    if (page.controls === 'audio') audioControls = new DomAudioControls(dynamicContainer, audioCallbacks);
}

function attachPageSelectionButton(page, parent, pageIndex) {
    let buttonDiv = createDivElement(parent, 'select_page_'+pageIndex, '<p>'+page.label+'</p>>', 'bar_button');
    addElementClass(buttonDiv, page.icon_class);
    page.buttonDiv = buttonDiv;
    function selectPage() {
        activatePage(page);
    }

    addClickFunction(buttonDiv, selectPage);

}

function onReady() {
    activePage = null;
    pages = buildPages();
    let leftTopBar = htmlElement.call.getChildElement('left_bar_top');
    for (let i = 0; i < pages.length;i++) {
        attachPageSelectionButton(pages[i], leftTopBar, i);
    }
    activatePage(pages[0])

    const resetButton = htmlElement.call.getChildElement('button_reset');
    if (onReset) addClickFunction(resetButton, onReset);
    else resetButton.style.display = 'none';
}

function update() {
    for (let key in statusMap) {
        if (key !== 'init') {
            let value = getSetting(key);
            if (value !== statusMap[key]) {
                setSetting(key, statusMap[key])
            }
        }
    }
}

class DomSettings {
    constructor() {

        for (let key in ENUMS.Settings) {
            statusMap[key] = getSetting(key);
        }
        console.log("Settings StatusMap", statusMap)
    }

    /** resetCb: called by the Reset button of the menu; without it there is none. */
    initDomSettings(closeCb, resetCb = null, audio = null) {
        onReset = resetCb;
        audioCallbacks = audio;
        if (htmlElement !== null) {
            console.log("DomSettings not properly closed before opening...", this);
        }
        htmlElement = poolFetch('HtmlElement')
        htmlElement.initHtmlElement('settings', closeCb, statusMap, 'settings_frame', onReady);
    //    this.htmlElement.hideOtherRootElements();
        registerPrerenderCallback(update);
    }

    closeDomSettings() {
    //    this.htmlElement.revealHiddenRootElements();
        clearAudioControls();
        audioCallbacks = null;
        htmlElement.closeHtmlElement();
        poolReturn(htmlElement);
        htmlElement = null;
        unregisterPrerenderCallback(update);
    }

}

export { DomSettings }