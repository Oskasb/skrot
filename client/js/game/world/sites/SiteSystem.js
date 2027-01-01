import {listJsonFilesByFirstSubstring} from "../../../application/utils/DataUtils.js";
import {WorldSite} from "./WorldSite.js";
import {DomWorldButtonLayer} from "../../../application/ui/dom/DomWorldButtonLayer.js";
import {getGamePlayer} from "../../../application/utils/GameUtils.js";

const siteList = []

const sites = [];

const siteButtonLayer = new DomWorldButtonLayer();

/** Creates the sites of the world, once: their buildings come and go with the camera. */
function activateSites() {
    if (sites.length) return;

    listJsonFilesByFirstSubstring('site', '_', siteList, 'json')
    console.log("Activate world sites ", siteList);

    for (let i = 0; i < siteList.length; i++) {
        sites.push(new WorldSite(siteList[i]));
    }

}

function activateSiteBySelection(e) {
    console.log('activateSiteBySelection', e);

    getGamePlayer().getPos().copy(e.target.value.getPos())

}

function editSites() {
    siteButtonLayer.initWorldButtonLayer(sites, 'PICK', activateSiteBySelection);
    siteButtonLayer.call.getSettings().maxDistance = 20000;
}

function closeSiteButtons() {
    siteButtonLayer.call.close();
}

/** Takes all buildings away; the camera brings them back as they were built. */
function resetSites() {
    for (const site of sites) site.reset();
}

/** Buildings that the physics broke stand as built again (a scenario loads). */
function restoreSites() {
    for (const site of sites) site.restore();
}

export {
    closeSiteButtons,
    resetSites,
    restoreSites,
    activateSites,
    editSites
}