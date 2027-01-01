import {HtmlElement} from "./HtmlElement.js";
import {DomWorldmap} from "./DomWorldmap.js";
import {Vector2} from "../../../../../libs/three/math/Vector2.js";
import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {poolFetch, poolReturn} from "../../utils/PoolUtils.js";
import {ENUMS} from "../../ENUMS.js";
import {addClickFunction, createDivElement, removeDivElement, transformElement3DPercent, translateElement3DPercent} from "./DomUtils.js";
import {getGamePlayer} from "../../utils/GameUtils.js";
import {getFrame} from "../../utils/DataUtils.js";
import {MATH} from "../../MATH.js";
import {getCurrentArea} from "../../utils/CurrentArea.js";
import {mapConfig} from "../config/UiConfig.js";
import {GpuMinimap} from "./GpuMaps.js";
import {mapsUseGpu} from "./MapRenderer.js";
import {MapImageLayers, metresToPercent, stepZoom} from "./MapProjection.js";
import {getCamera, getCameraCursor} from "../../../3d/three/ThreeContext.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../utils/FrameCallbacks.js";

// Zoom range and steps, indicator constants and colours: the Map doc (ui_map, minimap).

let tempVec2 = new Vector2()
let tenMeterIndicators = [];
let actorIndicators = [];
let pathIndicators = [];

const mapImages = new MapImageLayers(); // the world map images under the indicators

function updateMinimapCenter(htmlElement, minimapDiv, statusMap, centerPos, inCombat) {
    statusMap.posX = 'x:'+MATH.numberToDigits(centerPos.x, 1, 4);
    statusMap.posZ = 'z:'+MATH.numberToDigits(centerPos.z, 1, 4);

    mapImages.place(minimapDiv, statusMap.zoom, centerPos);


    if (inCombat === true) {
        let gameTime = getFrame().gameTime;
        let flash = Math.sin(gameTime*8)*0.5 + 0.5;
        let shadowSize = flash*1.5+0.2
        minimapDiv.style.boxShadow = '0 0 '+shadowSize+'em rgba(255, 125, 75, 0.75)';
        minimapDiv.style.borderColor = "rgb(255, "+flash*180+20+", "+(flash)*100+5+")";
    }

}


function indicateTenMeterScale(tenMeterIndicators, htmlElement, minimapDiv, statusMap) {

    let scaleTicks = mapConfig().minimap.scaleTicks;
    while (tenMeterIndicators.length < scaleTicks.count) {
        let indicator = createDivElement(minimapDiv, 'indicator_10m_'+tenMeterIndicators.length, '', 'indicator_10m')
        tenMeterIndicators.push(indicator);
    }

    let zoom = statusMap.zoom;
    let zoomFactor = metresToPercent(zoom) * scaleTicks.distance;
    let trY0 = -zoomFactor
    let trY1 = zoomFactor

    translateElement3DPercent(tenMeterIndicators[0], 0, trY0, 0);
    translateElement3DPercent(tenMeterIndicators[1], 0, trY1, 0);
    translateElement3DPercent(tenMeterIndicators[2], trY0, 0, 0);
    translateElement3DPercent(tenMeterIndicators[3], trY1, 0, 0);

}

let adventureIndicators = []

let playerIndicator = null;

function indicateGamePlayer(htmlElement, minimapDiv, statusMap, centerPos) {

    let player = getGamePlayer();

    if (playerIndicator === null) {
        playerIndicator = createDivElement(minimapDiv, 'indicator_actor_'+actorIndicators.length, '', 'heading')
    }

    let zoom = statusMap.zoom;
    let zoomFactor = metresToPercent(zoom);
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

    let cam = getCamera()
    let camCfg = mapConfig().minimap.camera;
    let zoom = statusMap.zoom;
    let zoomFactor = metresToPercent(zoom);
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
    let zoomFactor = metresToPercent(zoom);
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

/** Takes the CSS map's images and indicators off the minimap. */
function clearCssMap(mapDiv) {
    while (pathIndicators.length) poolReturn(pathIndicators.pop().pos);
    mapDiv.replaceChildren();
    mapImages.reset();
    playerIndicator = cameraIndicator = null;
    lastScale = lastAspect = 0;
    actorIndicators.length = tenMeterIndicators.length = 0;
}

/** The name of the area the player is in, over the map. */
function showAreaTitle(titleDiv) {
    const area = getCurrentArea();
    const title = area ? area.label : '';
    if (titleDiv && titleDiv.textContent !== title) titleDiv.textContent = title;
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

        let worldmap = null;
        let gpuMap = null; // the WebGPU map, while that is how the map is drawn

        // The map drawn the way that is chosen now (MapRenderer).
        function applyMapRenderer() {
            const mapDiv = htmlElement.call.getChildElement('minimap');
            if (gpuMap) gpuMap.close();
            gpuMap = null;
            clearCssMap(mapDiv);
            const useGpu = mapsUseGpu();
            mapDiv.classList.toggle('minimap_gpu', useGpu);
            if (useGpu) gpuMap = new GpuMinimap(mapDiv);
            else populateTravelPath(mapDiv);
            lastZoom = null; // lays the CSS map out again
        }

        let closeMapCb = function() {
            worldmap = null;
            htmlElement.showHtmlElement()
            console.log("Close Minimap...")
        }

        let zoomIn = function() {
            statusMap.zoom = stepZoom(mapConfig().minimap.zoom, statusMap.zoom, 1);
        }

        let zoomOut = function() {
            statusMap.zoom = stepZoom(mapConfig().minimap.zoom, statusMap.zoom, -1);
        }

        let openWorldMap = function() {
            htmlElement.hideHtmlElement()
            worldmap = new DomWorldmap(closeMapCb);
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
            applyMapRenderer();
        }


        let rebuild = function() {

            htmlElement.closeHtmlElement()
            htmlElement.initHtmlElement('minimap', null, statusMap, 'minimap', readyCb);
            setTimeout(function() {
                mapImages.reset();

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
        let centerPos = new Vector3();

        let frameTravelDistance = 0;
        let travelTime = 0;
        let lastFramePos = new Vector3();
        let lastZoom = statusMap.zoom;
        let markTime = mapConfig().minimap.path.markSeconds;
        let timeElapsed = 0;
        let mapUpdated = true;
        let update = function() {

            let minimapDiv = htmlElement.call.getChildElement('minimap');



        //    console.log("Update Minimap")

            if (minimapDiv) {

                htmlElement.call.applyTransformSettings(ENUMS.Settings.OFFSET_MINIMAP_X, ENUMS.Settings.OFFSET_MINIMAP_Y, ENUMS.Settings.SCALE_MINIMAP)

                showAreaTitle(htmlElement.call.getChildElement('area_title'));

                if (mapsUseGpu() !== (gpuMap !== null)) applyMapRenderer(); // the setting changed

                if (gpuMap) {
                    if (!worldmap) gpuMap.update(getCameraCursor().getPos(), statusMap.zoom);
                    return;
                }

                frameTravelDistance = MATH.distanceBetween(lastFramePos, centerPos);

                if (frameTravelDistance !== 0 || lastZoom !== statusMap.zoom) {
                    mapUpdated = true;
                } else {
                    mapUpdated = false;
                }

                centerPos = getCameraCursor().getPos()


                statusMap.x = centerPos.x;
                statusMap.y = centerPos.y;
                statusMap.z = centerPos.z;
                
                if (mapImages.update(minimapDiv)) {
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

        registerPrerenderCallback(update);

        /** Removes the map; the indicators go with its element. */
        this.close = function() {
            if (worldmap) worldmap.close();
            if (gpuMap) gpuMap.close();
            gpuMap = null;
            unregisterPrerenderCallback(update);
            htmlElement.closeHtmlElement();
            mapImages.reset();
            playerIndicator = cameraIndicator = null;
            lastScale = 0;
            actorIndicators.length = tenMeterIndicators.length = 0;
            while (pathIndicators.length) poolReturn(pathIndicators.pop().pos);
        };

    }


}



export {DomMinimap}