import {poolFetch} from "../../utils/PoolUtils.js";
import {ENUMS} from "../../ENUMS.js";
import {addClickFunction, addElementClass, removeElementClass} from "./DomUtils.js";
import {DomSettings} from "./DomSettings.js";
import {resetGame} from "../../utils/GameUtils.js";
import {isFullscreen, needsFullscreenButton, onFullscreenChange, toggleFullscreen} from "../MobileKiosk.js";
import {registerPrerenderCallback} from "../../utils/FrameCallbacks.js";

class DomWorldHud {
    constructor(audioCallbacks = null) {

        let rightBarElement = null;
        let statusMap = {};
        let buttonDivs = {};

        function update() {

            rightBarElement.call.applyTransformSettings(
                ENUMS.Settings.OFFSET_RBAR_X,
                ENUMS.Settings.OFFSET_RBAR_Y,
                ENUMS.Settings.SCALE_RBAR
            )

        }


        function close() {
        //    unregisterPrerenderCallback(update);
        }


        function closeSettings() {
            const settings = statusMap.settings;
            statusMap.settings = null;
            if (settings) settings.closeDomSettings();
        }

        function reset() {
            if (resetGame()) closeSettings();
        }

        let toggleSettings = function() {

            if (statusMap.settings) {
                closeSettings();
            } else {

                function settingsClosed() {
                    closeSettings(); // the menu's own close button
                    removeElementClass(buttonDivs.settingsDiv, 'bar_button_active')
                }

                statusMap.settings = new DomSettings()
                statusMap.settings.initDomSettings(settingsClosed, reset, audioCallbacks)
                addElementClass(buttonDivs.settingsDiv, 'bar_button_active')
            }

        }

        function setupFullscreenButton() {
            if (!needsFullscreenButton()) {
                return;
            }
            const div = rightBarElement.call.getChildElement('button_fullscreen');
            div.style.display = '';
            // The bar starts one button higher, so that the settings button keeps its place above the trim controls.
            addElementClass(rightBarElement.container, 'bar_right_fullscreen');

            function showState(on) {
                if (on) addElementClass(div, 'bar_button_active');
                else removeElementClass(div, 'bar_button_active');
            }

            addClickFunction(div, function() {
                const advice = toggleFullscreen();
                if (advice) window.alert(advice);
            });
            onFullscreenChange(showState);
            showState(isFullscreen());
        }

        function rightBarReady() {
            setupFullscreenButton();
            buttonDivs.settingsDiv = rightBarElement.call.getChildElement('button_settings');
            addClickFunction(buttonDivs.settingsDiv, toggleSettings)
            registerPrerenderCallback(update);
        }


        function activate() {
            rightBarElement = poolFetch('HtmlElement');
            rightBarElement.initHtmlElement('bar_right', null, statusMap, 'bar_right', rightBarReady);
        }

        function hide() {
            rightBarElement.hideHtmlElement(0.3)
        }

        function show() {
            rightBarElement.showHtmlElement(0.3)
        }

        this.call = {
            close:close,
            activate:activate
        }

        activate();
    }

}

export { DomWorldHud }