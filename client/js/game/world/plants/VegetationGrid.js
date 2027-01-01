import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {Vector2} from "three/webgpu";
import {MATH} from "../../../application/MATH.js";
import {getSetting} from "../../../application/utils/StatusUtils.js";
import {TerrainPlantsSection} from "./TerrainPlantsSection.js";
import {gridIndexForPos} from "../../../application/utils/GridUtils.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {addDetailListener, isDetailed} from "../../../3d/three/terrain/TerrainStreaming.js";
import {getCamera} from "../../../3d/three/ThreeContext.js";
import {registerPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";


class VegetationGrid {
    constructor(fileName) {
        const center = new Vector3()
        const indexPos = new Vector2();

        const pointAheadOfCamera = new Vector3();
        const activeLodBoxes = [];
        const inactiveLodBoxes = [];
        const deactivateBoxes = [];
        const cam = getCamera();
        const lastLookAt = new Vector3();
        const lastCamPos = new Vector3();

        const settings = {
            vegTilesSide : 7,
            densityFactor : 10,
            tileScale : 2
        }


        const availableVegTiles = [];
        const activeTiles = [];

        let json = null;
        let skipped = false; // a tile was left out: its ground has no detail yet
        let retests = 0;     // updates to make without camera movement (one adds a tile, the next plants it)

        function tileByIndexXY(x, y) {
            for (let i = 0; i < activeTiles.length; i++) {
                let iPos = activeTiles[i].call.getIndexPos();
                if (iPos.x === x && iPos.y === y) {
                    return activeTiles[i];
                }
            }

            let tile = availableVegTiles.pop();
            if (!tile) {
                tile = new TerrainPlantsSection();
                activeTiles.push(tile)
            }
            tile.call.setIndexPos(x, y);

            return tile;

        }

        function updateVegGridSections(boxSize, dens, sideSize) {

            for (let i = 0; i < activeTiles.length;i++) {
                let tile = activeTiles[i];
                let isVis = tile.call.visibilityTestPlantSector(boxSize, sideSize, settings.vegTilesSide, dens, json);
                if (isVis === false) {
                    tile.call.setIndexPos(0.1, 0.1);
                    availableVegTiles.push(tile);
                    MATH.splice(activeTiles, tile);
                    i--;
                }
            }

            for (let i = 0; i < settings.vegTilesSide; i++) {
                for (let j = 0; j < settings.vegTilesSide; j++) {

                    let indexX = i + indexPos.x - Math.floor(settings.vegTilesSide * 0.5);
                    let indexY = j + indexPos.y - Math.floor(settings.vegTilesSide * 0.5);
                    if (!isDetailed((indexX + 0.5) * sideSize, (indexY + 0.5) * sideSize, sideSize * 0.7)) {
                        skipped = true;
                        continue;
                    }
                    let tile = tileByIndexXY(indexX, indexY);
                }
            }
        }

        function update() {

            let boxSize = settings.tileScale * getSetting(ENUMS.Settings.VEGETATION_RANGE) || 15;
            let dens = getSetting(ENUMS.Settings.VEGETATION_DENSITY) || 5;

            let sideSize = boxSize * settings.vegTilesSide;
            let centerDistanceMargined = sideSize * settings.vegTilesSide * 0.4;

            pointAheadOfCamera.set(0, 0, -1);
            pointAheadOfCamera.applyQuaternion(cam.quaternion);
            pointAheadOfCamera.y = 0;
            pointAheadOfCamera.normalize();
            pointAheadOfCamera.multiplyScalar(centerDistanceMargined);
            pointAheadOfCamera.add(cam.position)

            let lookDist = MATH.distanceBetween(pointAheadOfCamera, lastLookAt)
            let camPosDist = MATH.distanceBetween(cam.position, lastCamPos)

            const moved = lookDist >= sideSize * 0.01 || camPosDist >= sideSize * 0.01;
            if (retests === 0 && !moved) {
                //    debugDrawActiveBoxes()
            //    return;1
            } else {
                // After a move too: the view the tiles are tested with is a frame behind.
                retests = moved ? 3 : retests - 1;
                skipped = false;
                lastLookAt.copy(pointAheadOfCamera);
                lastCamPos.copy(cam.position)
                gridIndexForPos(pointAheadOfCamera, indexPos, sideSize);
                updateVegGridSections(boxSize, dens * settings.densityFactor, sideSize)
            }


        }

        // Place every plant again (after the ground map or terrain changed): clear the active sections and make
        // the next update re-test them.
        function refresh() {
            for (let i = 0; i < activeTiles.length; i++) {
                activeTiles[i].call.clearPlants();
            }
            lastLookAt.set(Infinity, Infinity, Infinity);
            lastCamPos.set(Infinity, Infinity, Infinity);
        }

        function onDetail() {
            if (skipped) retests = 2;
        }

        this.call = {
            refresh: refresh
        };

        function onJson(jsn) {
            json = jsn;
            settings.vegTilesSide = json["side_tiles"]
            settings.densityFactor  = json["density"]
            settings.tileScale = json["tile_scale"]
            registerPrerenderCallback(update);
            addDetailListener(onDetail);
        }


        jsonAsset(fileName, onJson)
    }
}

export { VegetationGrid }