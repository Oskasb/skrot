import {HtmlElement} from "./HtmlElement.js";
import {DomWorldmap} from "./DomWorldmap.js";
import {Vector2} from "../../../../../libs/three/math/Vector2.js";
import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {poolFetch, poolReturn} from "../../utils/PoolUtils.js";
import {ENUMS} from "../../ENUMS.js";
import {PerformanceMonitorUiSystem} from "../gui/systems/PerformanceMonitorUiSystem.js";
import {isDev} from "../../utils/DebugUtils.js";
import {getPlayerStatus, getSetting, setPlayerStatus} from "../../utils/StatusUtils.js";
import {DomSettings} from "./DomSettings.js";
import {
    addClickFunction,
    addElementClass,
    createDivElement,
    removeDivElement,
    removeElementClass, transformElement3DPercent,
    translateElement3DPercent
} from "./DomUtils.js";
import {getCameraControls, getGamePlayer} from "../../../Client.js";
import {getFrame} from "../../utils/DataUtils.js";
import {MATH} from "../../MATH.js";
import {mapConfig} from "../config/UiConfig.js";
import {getWorldMapLayers, getWorldMapVersion} from "../../../game/world/WorldMapLayers.js";
import {getConfigs} from "../../utils/DataUtils.js";
import {assetFileUrl} from "../../utils/LoaderUtils.js";

// Zoom range and steps, indicator constants and colours: the Map doc (ui_map, minimap).

let tempVec2 = new Vector2()
// Zoom reference: at zoom z the minimap spans worldSize / z metres (the main island's side, as the zoom steps assume).
let worldSize = 2048 * 10;
let tenMeterIndicators = [];
let actorIndicators = [];
let itemIndocators = [];
let gridTileIndicators = [];
let pathIndicators = [];
let preCombatZoom = 0;

// The map images drawn: one background layer per terrain of the loaded world (WorldMapLayers).
let activeMapVersion = -1;

function mapImageUrl(mapId) {
    const png = getConfigs().files['png'];
    const cfg = png && png[mapId];
    if (!cfg) {
        console.warn("Minimap: no image asset", mapId);
        return null;
    }
    return assetFileUrl(cfg.url);
}

/** Set the minimap background to the world map layers (when they changed since the last call). */
function applyMapImages(minimapDiv) {
    const version = getWorldMapVersion();
    if (version === activeMapVersion) return false;
    activeMapVersion = version;
    const urls = getWorldMapLayers().map((layer) => mapImageUrl(layer.map));
    minimapDiv.style.backgroundImage = urls.map((url) => url ? 'url("' + url + '")' : 'none').join(', ');
    return true;
}

/** Size and place each map layer: its origin and extent at the view centre and zoom, like the indicators. */
function placeMapImages(minimapDiv, zoom, centerPos) {
    const s = zoom / worldSize; // share of the map per metre
    const w = minimapDiv.clientWidth, h = minimapDiv.clientHeight;
    const sizes = [], positions = [];
    for (const layer of getWorldMapLayers()) {
        sizes.push(layer.extent * s * w + 'px ' + layer.extent * s * h + 'px');
        positions.push(w * (0.5 + (layer.origin[0] - centerPos.x) * s) + 'px ' + h * (0.5 + (layer.origin[1] - centerPos.z) * s) + 'px');
    }
    minimapDiv.style.backgroundSize = sizes.join(', ');
    minimapDiv.style.backgroundPosition = positions.join(', ');
}

function calcMapMeterToDivPercent(zoom, worldSize) {
    return MATH.percentify(zoom, worldSize, true);
}

function calcZoomForSize(size, worldSize)  {
    return worldSize/size;
}

function updateMinimapCenter(htmlElement, minimapDiv, statusMap, centerPos, inCombat) {
    statusMap.posX = 'x:'+MATH.numberToDigits(centerPos.x, 1, 4);
    statusMap.posZ = 'z:'+MATH.numberToDigits(centerPos.z, 1, 4);

    placeMapImages(minimapDiv, statusMap.zoom, centerPos);


    if (inCombat === true) {
        let gameTime = getFrame().gameTime;
        let flash = Math.sin(gameTime*8)*0.5 + 0.5;
        let shadowSize = flash*1.5+0.2
        minimapDiv.style.boxShadow = '0 0 '+shadowSize+'em rgba(255, 125, 75, 0.75)';
        minimapDiv.style.borderColor = "rgb(255, "+flash*180+20+", "+(flash)*100+5+")";
    }

}


function addGridTiles(htmlElement, minimapDiv, statusMap, centerPos, encounterGrid) {

    let tiles = filterForWalkableTiles(encounterGrid.gridTiles, 'walkable');
    let zoomFactor = calcMapMeterToDivPercent(statusMap.zoom, worldSize);
    while (tiles.length) {
        let tile = tiles.pop();
        let pos = tile.getPos();
        tempVec2.set((pos.x-centerPos.x)*zoomFactor, (pos.z-centerPos.z)*zoomFactor);
        let indicator = createDivElement(minimapDiv, 'tile'+tempVec2.x+"_"+tempVec2.y, '', 'indicator_tile')
        indicator.style.top = 50 + tempVec2.y + '%';
        indicator.style.left = 50 + tempVec2.x + '%';
        indicator.style.padding = zoomFactor*0.35+'%';
        gridTileIndicators.push(indicator);
    }
}

function clearGridTiles() {
    while (gridTileIndicators.length) {
        removeDivElement(gridTileIndicators.pop())
    }
}

function switchCombatMode(htmlElement, minimapDiv, statusMap, centerPos, inCombat) {

}

function indicateTenMeterScale(tenMeterIndicators, htmlElement, minimapDiv, statusMap) {

    let scaleTicks = mapConfig().minimap.scaleTicks;
    while (tenMeterIndicators.length < scaleTicks.count) {
        let indicator = createDivElement(minimapDiv, 'indicator_10m_'+tenMeterIndicators.length, '', 'indicator_10m')
        tenMeterIndicators.push(indicator);
    }

    let zoom = statusMap.zoom;
    let zoomFactor = calcMapMeterToDivPercent(zoom, worldSize) * scaleTicks.distance;
    let trY0 = -zoomFactor
    let trY1 = zoomFactor

    translateElement3DPercent(tenMeterIndicators[0], 0, trY0, 0);
    translateElement3DPercent(tenMeterIndicators[1], 0, trY1, 0);
    translateElement3DPercent(tenMeterIndicators[2], trY0, 0, 0);
    translateElement3DPercent(tenMeterIndicators[3], trY1, 0, 0);

}

let adventureIndicators = []

function updateActiveAdventures(activeAdventures, htmlElement, minimapDiv, statusMap, centerPos) {
    while (activeAdventures.length < adventureIndicators.length) {
        removeDivElement(adventureIndicators.pop())
    }
    while (activeAdventures.length > adventureIndicators.length) {
        let indicator = createDivElement(minimapDiv, 'indicator_adv_'+adventureIndicators.length, '', 'heading')
        adventureIndicators.push(indicator);
    }

    let zoom = statusMap.zoom;
    let zoomFactor = calcMapMeterToDivPercent(zoom, worldSize);
    let cursorPos = centerPos;
    let cfg = mapConfig().minimap;

    for (let i = 0; i < activeAdventures.length; i++) {
        let adv = activeAdventures[i];
        let indicator = adventureIndicators[i];
        let pos = adv.getPos();

        tempVec2.set(pos.x-cursorPos.x, pos.z-cursorPos.z);
        let distance = tempVec2.length(); // is in units m from cursor (Center of minimap)

        if (distance > cfg.adventureRange) {
            if (indicator.style.display !== 'none') {
                indicator.style.display = 'none';
            }
        } else {
            if (indicator.style.display === 'none') {
                indicator.style.display = 'block';
            }

            let mapPctX = tempVec2.x*zoomFactor
            let mapPctZ = tempVec2.y*zoomFactor

            let top = cfg.indicator.offsetTop + mapPctZ * cfg.indicator.scale // + '%';
            let left = 50 + mapPctX * cfg.indicator.scale // + '%';
            let angle = 0.74;

            transformElement3DPercent(indicator, left, top, 0, angle);

            let rgba2 = cfg.colors.adventureBorder;
            let rgba = cfg.colors.adventureFill;

            if (indicator.style.borderColor !== rgba2) {
                indicator.style.borderColor = rgba2
            }

                if (indicator.style.backgroundColor !== rgba) {
                    indicator.style.backgroundColor = rgba;
                }

        }
    }
}

let playerIndicator = null;

function indicateGamePlayer(htmlElement, minimapDiv, statusMap, centerPos) {

    let player = getGamePlayer();

    if (playerIndicator === null) {
        playerIndicator = createDivElement(minimapDiv, 'indicator_actor_'+actorIndicators.length, '', 'heading')
    }

    let zoom = statusMap.zoom;
    let zoomFactor = calcMapMeterToDivPercent(zoom, worldSize);
    let cursorPos = centerPos;
    let cfg = mapConfig().minimap;

        let actorPos = player.getPos();
        tempVec2.set(actorPos.x-cursorPos.x, actorPos.z-cursorPos.z);
            let mapPctX = tempVec2.x*zoomFactor
            let mapPctZ = tempVec2.y*zoomFactor

            let top = cfg.indicator.offsetTop + mapPctZ * cfg.indicator.scale // + '%';
            let left = 50 + mapPctX * cfg.indicator.scale // + '%';
            let angle = -MATH.eulerFromQuaternion(player.getQuat()).y + MATH.HALF_PI * 0.5 // Math.PI //;

            transformElement3DPercent(playerIndicator, left, top, 0, angle);

            let rgba = cfg.colors.player

            if (playerIndicator.style.borderColor !== rgba) {
                playerIndicator.style.borderColor = rgba
            }


}

let cameraIndicator = null;
let camAngle = 0;
let lastAspect = 0;
let lastScale = 0;
function makeGradientString(angle, edgeRgba, centerRgba) {
    let edgeAnglePos = angle;
    let edgeAngleNeg = (360-angle)

    let edge = 0.2;
    let fade = 3;

    let grad = "conic-gradient("+centerRgba+" "+(edgeAnglePos-fade)+"deg, "+edgeRgba+" "+edgeAnglePos+"deg, rgba(0, 0, 0, 0) "+(edgeAnglePos+edge)+"deg, rgba(0, 0, 0, 0) "+(edgeAngleNeg-edge)+"deg,"+edgeRgba+" "+edgeAngleNeg+"deg, "+centerRgba+" "+(edgeAngleNeg+fade)+"deg)";
 //   console.log(grad)
     return grad

}

function indicateCameraFrustum(htmlElement, minimapDiv, statusMap, centerPos) {

    if (cameraIndicator === null) {
        cameraIndicator = createDivElement(minimapDiv, 'indicator_camera', '', 'camera')
    }

    let cam = ThreeAPI.getCamera()
    let camCfg = mapConfig().minimap.camera;
    let zoom = statusMap.zoom;
    let zoomFactor = calcMapMeterToDivPercent(zoom, worldSize);
    let actorPos = cam.position;

    tempVec2.set(actorPos.x-centerPos.x, actorPos.z-centerPos.z);
    // let distance = tempVec2.length(); // is in units m from cursor (Center of minimap)

        let mapPctX = tempVec2.x*zoomFactor
        let mapPctZ = tempVec2.y*zoomFactor

    let angle = -MATH.eulerFromQuaternion(cam.quaternion).y

    transformElement3DPercent(cameraIndicator, mapPctX, mapPctZ, 0, angle, null)

    if (lastAspect !== GameScreen.getAspect()) {
        lastAspect = GameScreen.getAspect();
        cameraIndicator.style.backgroundImage = makeGradientString(MATH.curveSqrt( lastAspect*camCfg.aspectFactor)*camCfg.angleDegrees, camCfg.edgeColor, camCfg.centerColor)
    }

    let scale = zoom / camCfg.scaleZoom

    if (lastScale !== scale) {
        lastScale = scale;
        cameraIndicator.style.scale = scale;
    }


}

function populateTravelPath(minimapDiv) {
    while (pathIndicators.length) {
        let ind = pathIndicators.pop();
        removeDivElement(ind.div);
        poolReturn(ind.pos);
    }

    while (pathIndicators.length < mapConfig().minimap.path.markers) {
        
        let ind = {
            div: createDivElement(minimapDiv, 'path_'+pathIndicators.length, '', 'indicator_path'),
            pos: poolFetch('Vector3'),
            time:getFrame().gameTime
        };
        pathIndicators.push(ind);
    }
    
}

function markTravelPath(pos, timeElapsed) {
    if (pathIndicators.length === 0) {
        console.log("No path indocators")
        return;
    }
    let indicator = pathIndicators.pop();
    pathIndicators.unshift(indicator);
    indicator.pos.copy(pos);
    indicator.time = timeElapsed;
}

function updateTravelPath(pos, statusMap) {
    let zoom = statusMap.zoom;
    let zoomFactor = calcMapMeterToDivPercent(zoom, worldSize);
    for (let i = 0; i < pathIndicators.length; i++) {
        let ind = pathIndicators[i];
        let x = ind.pos.x - statusMap.x;
        let z = ind.pos.z - statusMap.z;

        let trY = z*zoomFactor // * 0.74;
        let trX = x*zoomFactor // * 0.74;

        //   ind.div.style.top  = (50+z*zoomFactor)+'%';
        //   ind.div.style.left = (50+x*zoomFactor)+'%';

        translateElement3DPercent(ind.div, trX, trY, 0)
    }
}

function updatePathTime(markTime, timeElapsed) {
    let now = timeElapsed;
    for (let i = 0; i < pathIndicators.length; i++) {
        let ind = pathIndicators[i];
        let startTime = ind.time;
        let fraction = 1 - MATH.calcFraction(startTime, startTime+markTime*pathIndicators.length, now);
        ind.div.style.opacity  = fraction;
    }
}

class DomMinimap {
    constructor() {
        let htmlElement = new HtmlElement();
        let inCombat = false;

        let statusMap = {
            x :0,
            y: 0,
            z :0,
            posX : 0,
            posZ : 0,
            zoom : mapConfig().minimap.zoom.init
        }

        let closeMapCb = function() {
            htmlElement.showHtmlElement()
            console.log("Close Minimap...")
        }

        let zoomIn = function() {
            let zoomCfg = mapConfig().minimap.zoom;
            statusMap.zoom = MATH.clamp(statusMap.zoom * zoomCfg.inFactor, zoomCfg.min, zoomCfg.max);
        }

        let zoomOut = function() {
            let zoomCfg = mapConfig().minimap.zoom;
            statusMap.zoom = MATH.clamp(statusMap.zoom * zoomCfg.outFactor, zoomCfg.min, zoomCfg.max);
        }

        let openWorldMap = function() {
            htmlElement.hideHtmlElement()
            new DomWorldmap(closeMapCb);
        }

        let openChat = function() {
            let open = getPlayerStatus(ENUMS.PlayerStatus.CHAT_INPUT_ACTIVE);
            setPlayerStatus(ENUMS.PlayerStatus.CHAT_INPUT_ACTIVE, !open);
        }

        let openSettings = function() {
            GuiAPI.setNavigationState(ENUMS.NavigationState.SETTINGS);
            setTimeout(function() {
                client.setClientStatus(ENUMS.ActorStatus.NAVIGATION_STATE, ENUMS.NavigationState.SETTINGS)
                let settingsPage = new DomSettings();

                function onCloseCB() {
                    console.log("Settings Page closed")
                }
                settingsPage.initDomSettings(onCloseCB)

            }, 200)
        }

        let editWorld = null;

        let perfMonOn = false;
        let perfMonSys = new PerformanceMonitorUiSystem();
        let monitorPerformance = function() {
            perfMonOn = !perfMonOn;

            if (perfMonOn === true) {
                perfMonSys.initPerformanceMonitorUiSystem()
            } else {
                perfMonSys.closePerformanceMonitorUiSystem();
            }
        }

        let openLocEdit = function() {
            if (client.page) {
                GuiAPI.closePage(client.page)
                client.page = null;
            }
            if (editWorld === null) {
                editWorld = poolFetch('DomEditWorld');
                editWorld.initDomEditWorld(openLocEdit)
            } else {
                editWorld.closeDomEditWorld();
                poolReturn(editWorld);
                editWorld = null;
            }
        }

        let readyCb = function() {
            lastAspect = 0;
            let mapDiv = htmlElement.call.getChildElement('minimap')
        //    let closeDiv = htmlElement.call.getChildElement(htmlElement.id+'_close')
            let zoomInDiv = htmlElement.call.getChildElement('zoom_in')
            let zoomOutDiv = htmlElement.call.getChildElement('zoom_out')

            addClickFunction(mapDiv, openWorldMap)
            addClickFunction(zoomInDiv, zoomIn)
            addClickFunction(zoomOutDiv, zoomOut)
            populateTravelPath(mapDiv);
        }


        let rebuild = function() {

            htmlElement.closeHtmlElement()
            htmlElement.initHtmlElement('minimap', null, statusMap, 'minimap', readyCb);
            setTimeout(function() {
                activeMapVersion = -1;

                if (cameraIndicator !== null) {
                    removeDivElement(cameraIndicator)
                    cameraIndicator = null;
                }

                while (actorIndicators.length) {
                    removeDivElement(actorIndicators.pop())
                }
                while (tenMeterIndicators.length) {
                    removeDivElement(tenMeterIndicators.pop())
                }

            }, 200);

            console.log("Rebuild Minimap...")
        }

        htmlElement.initHtmlElement('minimap', null, statusMap, 'minimap', readyCb);
        let centerPos = ThreeAPI.getCameraCursor().getLookAroundPoint()

        let frameTravelDistance = 0;
        let travelTime = 0;
        let lastFramePos = new Vector3();
        let lastZoom = statusMap.zoom;
        let markTime = mapConfig().minimap.path.markSeconds;
        let timeElapsed = 0;
        let mapUpdated = true;
        let update = function() {

            let minimapDiv = htmlElement.call.getChildElement('minimap');


            let params = ThreeAPI.getTerrainSystem().getTerrain().call.getTerrainParameters();
        //    worldSize = params.tx_width * params.unitScale;

        //    console.log("Update Minimap")

            if (minimapDiv) {

                htmlElement.call.applyTransformSettings(ENUMS.Settings.OFFSET_MINIMAP_X, ENUMS.Settings.OFFSET_MINIMAP_Y, ENUMS.Settings.SCALE_MINIMAP)

                frameTravelDistance = MATH.distanceBetween(lastFramePos, centerPos);

                if (frameTravelDistance !== 0 || lastZoom !== statusMap.zoom) {
                    mapUpdated = true;
                } else {
                    mapUpdated = false;
                }

                centerPos = ThreeAPI.getCameraCursor().getPos()


                statusMap.x = centerPos.x;
                statusMap.y = centerPos.y;
                statusMap.z = centerPos.z;
                
                if (applyMapImages(minimapDiv)) {
                    mapUpdated = true;
                }

                frameTravelDistance = MATH.distanceBetween(lastFramePos, centerPos);
                lastFramePos.copy(centerPos);
                if (frameTravelDistance !== 0) {

                    travelTime += getFrame().tpf;
                    timeElapsed+=getFrame().tpf
                    if (travelTime > markTime) {
                        travelTime -= markTime;
                        markTravelPath(lastFramePos, timeElapsed)
                    }
                    updatePathTime(markTime, timeElapsed)
                }
                if (mapUpdated === true) {
                    lastZoom = statusMap.zoom;
                    updateTravelPath(lastFramePos, statusMap);
                    updateMinimapCenter(htmlElement, minimapDiv, statusMap, centerPos, inCombat);
                    indicateTenMeterScale(tenMeterIndicators, htmlElement, minimapDiv, statusMap)
                }


                indicateGamePlayer(htmlElement, minimapDiv, statusMap, centerPos)
                indicateCameraFrustum(htmlElement, minimapDiv, statusMap, centerPos)
            }

        }

        ThreeAPI.registerPrerenderCallback(update);

    }


}



export {DomMinimap}