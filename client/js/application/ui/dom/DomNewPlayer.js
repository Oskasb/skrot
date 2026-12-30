import {poolFetch} from "../../utils/PoolUtils.js";
import {getPlayerStatus, setPlayerStatus} from "../../utils/StatusUtils.js";
import {ENUMS} from "../../ENUMS.js";
import {getConfigByEditId} from "../../utils/ConfigUtils.js";
import {getPlayerActor} from "../../utils/ActorUtils.js";
import {DomCustomCharacter} from "./DomCustomCharacter.js";
import {addClickFunction, addElementClass, createDivElement, removeElementClass} from "./DomUtils.js";

class DomNewPlayer {
    constructor(onCloseCB, auto) {


        let isValid = false;

        let mainPanelDiv;
        let buttonCharDiv;
        let buttonNameDiv;
        let buttonPlayDiv;
        let editString = null;
        let charListDiv;
        let isReady = false;
        let actorSelectDivs = [];
        let nameLabelDiv;

        let newPlayerCharOptions;

        function switchSelection() {
            removeElementClass(buttonCharDiv, 'bar_button_active')
            removeElementClass(buttonNameDiv, 'bar_button_active')
            removeElementClass(charListDiv, 'character_list_active')
        }

        function onUpdate(inValue, validationCb) {

            setTimeout(function() {
                if (inValue.length > 2) {

                    if (!/[^a-zA-Z]/.test(inValue)) {
                        validationCb(inValue, 'Name is Ok!')
                        isValid = true;
                    } else {
                        validationCb(statusMap.out, 'Standard letters please')
                        isValid = false;
                    }
                } else {
                    validationCb(statusMap.out, 'Name too short')
                    isValid = false;
                }
            }, 200)

        }

        let validName = false;

        function onSubmit(inValue, sMap) {

            if (isValid === true) {
                setPlayerStatus(ENUMS.PlayerStatus.PLAYER_NAME, inValue);
                statusMap.NAME = inValue;

                if (editString !== null) {
                    editString.closeEditTool();
                    editString = null;
                }

                validName = true;
                removeElementClass(buttonNameDiv, 'animate_button_border')
                removeElementClass(nameLabelDiv, 'animate_button_border')
                nameLabelDiv.style.borderColor = "rgba(88,255,136, 1)";
                addElementClass(buttonNameDiv, 'button_complete')
                setTimeout(selectChar, 500)
            }
        }

        let statusMap = {
            id:"PLAYER_NAME",
            in:"",
            out:"",
            status:"",
            value:"",
            header:"Name",
            context:"Select a display name.",
            from:"input",
            NAME:"ENTER NAME",
            text_top:"info_text_top",
            text_bottom:"info_text_bottom",
            onUpdate:onUpdate,
            onSubmit:onSubmit
        }


        function selectName() {
            switchSelection()

            if (editString === null) {
            addElementClass(buttonNameDiv, 'bar_button_active')

            let stringEditClose = function() {
                console.log("Close String Edit")
                switchSelection();
                editString = null;
            }


            let stringEditReady = function() {
                console.log("String Edit Ready")
                //    editString = null;
            }

                editString = poolFetch('DomEditString')
                editString.initEditTool(stringEditClose, statusMap, stringEditReady)
            } else {
                editString.closeEditTool();
                editString = null;
            }


        }

        function selectChar() {
            if (editString !== null) {
                editString.closeEditTool();
                editString = null;
            }
            switchSelection()
            addElementClass(buttonCharDiv, 'bar_button_active')
            addElementClass(charListDiv, 'character_list_active')

        }

        let selectedCharDiv = null;
        let selectedCharacterId = null;
        function charSelected(div, id) {
            selectedCharacterId = id;
            statusMap.text_bottom = statusMap[selectedCharacterId].text;
            if (selectedCharDiv !== null) {
                removeElementClass(selectedCharDiv, 'character_select_active')
            }
            selectedCharDiv = div;
            console.log("charSelected", selectedCharacterId, div);
            addElementClass(div, 'character_select_active')
            removeElementClass(buttonCharDiv, 'button_incomplete')
            addElementClass(buttonCharDiv, 'button_complete')


                let value = {
                    pos: statusMap[selectedCharacterId].pos || [-893, 4, 519],
                    actor_id: id,
                    inventory_items: statusMap[selectedCharacterId].inventory_items,
                    equipped_items: statusMap[selectedCharacterId].equipped_items,
                    status: {
                        ATTITUDE: "FRIENDLY",
                        STRONGHOLD_ID: "SH_MANSION"
                    }
                }

            setTimeout(function() {
                evt.dispatch(ENUMS.Event.SELECT_ADVENTURER, value)
            }, 100);


            gtag('event', 'SELECT_ADVENTURER', {
                "event_category": "NEW_PLAYER",
                "event_label": id
            });


        }

        function enterWorld() {
            console.log("Enter World ", selectedCharacterId, statusMap.NAME, statusMap);
            setPlayerStatus(ENUMS.PlayerStatus.PLAYER_NAME, statusMap.NAME)
            htmlElement.closeHtmlElement()
            setTimeout(function() {
                evt.dispatch(ENUMS.Event.SELECT_ADVENTURER, {activate_selection:true})
            }, 100)

            gtag('event', 'ENTER_WORLD', {
                "event_category": "PLAYER_START",
                "event_label": selectedCharacterId
            });
            ThreeAPI.unregisterPrerenderCallback(update);
        }

        function customCharacter() {
            console.log("Create Custom Character");
            selectedCharacterId = "CUSTOM_CHARACTER"
            gtag('event', 'CUSTOM_CHARACTER', {
                "event_category": "PLAYER_START",
                "event_label": "INIT"
            });
            htmlElement.hideHtmlElement(1)
            new DomCustomCharacter(enterWorld, statusMap)
        }


        function poopulateActorList(actors) {
            for (let i = 0; i < actors.length; i++) {

                let actorId = actors[i].id;
                let actorText = actors[i].text;
                statusMap[actorId] = actors[i];

                let div = createDivElement(charListDiv, 'select_'+actorId, actorId, 'character_select')
                addElementClass(div, 'character_'+actorId);
                actorSelectDivs.push(div)
                let onClick = function() {
                    charSelected(div, actorId)
                }
                addClickFunction(div, onClick)

                if (i === 0) {
                    setTimeout(function() {
                        onClick()
                        isValid = true;
                        onSubmit('Tester')
                    }, 100)

                }
            }
        }

        function update() {

            if (!newPlayerCharOptions) {
                newPlayerCharOptions = getConfigByEditId('new_player_character_options')
                console.log(newPlayerCharOptions);
                if (newPlayerCharOptions) {
                    statusMap.text_top = newPlayerCharOptions['info_text_top']
                    statusMap.text_bottom = newPlayerCharOptions['info_text_bottom']
                }
            } else {
                let actors = newPlayerCharOptions.actors;
                if (actorSelectDivs.length !== actors.length) {
                    poopulateActorList(actors)
                }
            }

            if (isReady === false) {
                if (selectedCharacterId !== null && validName === true) {
                    isReady = true;
                    removeElementClass(buttonPlayDiv, 'bar_button_disabled')
                    removeElementClass(buttonPlayDiv, 'button_incomplete')
                    addElementClass(buttonPlayDiv, 'animate_button_border')
                    addElementClass(buttonPlayDiv, 'button_complete')
                    addElementClass(buttonPlayDiv, 'animate_scale_pulsate_p')
                }

            } else {
                if (auto === true) {
                    enterWorld();
                }
            }

        }

            let readyCb = function() {

                let nameDiv = htmlElement.call.getChildElement('NAME');
                mainPanelDiv = htmlElement.call.getChildElement('equipment_container');
                charListDiv = htmlElement.call.getChildElement('character_list');

                let customCharButton = htmlElement.call.getChildElement('character_create_custom');

                buttonNameDiv = htmlElement.call.getChildElement('button_name');
                buttonCharDiv = htmlElement.call.getChildElement('button_character');
                buttonPlayDiv = htmlElement.call.getChildElement('button_play');

                nameLabelDiv = htmlElement.call.getChildElement('NAME');

                addClickFunction(nameLabelDiv, selectName)
                addClickFunction(buttonNameDiv, selectName)
                addClickFunction(buttonCharDiv, selectChar)
                addClickFunction(buttonPlayDiv, enterWorld)
                addClickFunction(customCharButton, customCharacter)


                addElementClass(buttonPlayDiv, 'bar_button_disabled')
                addElementClass(buttonPlayDiv, 'button_incomplete')
                addElementClass(buttonNameDiv, 'button_incomplete')
                addElementClass(buttonCharDiv, 'button_incomplete')
                addElementClass(buttonNameDiv, 'animate_button_border')
                addElementClass(nameLabelDiv, 'animate_button_border')
                //    headerDiv = htmlElement.call.getChildElement('header_container');
                //    topDiv = htmlElement.call.getChildElement('top_container');
                //    bottomDiv = htmlElement.call.getChildElement('bottom_container');
                let reloadDiv = htmlElement.call.getChildElement('reload');
                //    addClickFunction(invDiv, openInventory)
                addClickFunction(reloadDiv, init)

                ThreeAPI.registerPrerenderCallback(update);


            //    setTimeout(selectName, 500);

            }


        let htmlElement = poolFetch('HtmlElement')
        function init() {
            htmlElement.initHtmlElement('new_player', onCloseCB, statusMap, 'full_screen', readyCb);
        }
        init()

    }

}

export { DomNewPlayer }