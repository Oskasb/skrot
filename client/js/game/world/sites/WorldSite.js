import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {Vector3} from "three/webgpu";
import {MATH} from "../../../application/MATH.js";
import {createBuilding} from "./SiteBuilding.js";
import {getGridRange} from "../lod/GroundBoundLodGrid.js";
import {BuildingState} from "./BuildingState.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {registerLowFrequencySpatialCallback} from "../../player/PlayerCamera.js";
import {streamScope} from "../../../application/load/LoadTracker.js";
import {setSiteArea} from "../areas/AreaSystem.js";
import {setMownGround} from "../plants/MownGround.js";
import {terrainOrigin} from "../../../3d/three/terrain/TerrainInstances.js";
import {once} from "../../../application/utils/ObjectUtils.js";

const tempObj3d = new Object3D();

const MARGIN = 1500; // m beyond the range of the ground grid: a site's buildings stand around its position

/** How near the camera a site has its buildings, in steps of the low resolution points (100 m). */
const siteRange = () => Math.ceil((getGridRange() + MARGIN) / 100);

class WorldSite {
    constructor(fileName) {

        this.info = {
            isActive:false,
            pos:new Vector3(),
            lowResPoint:[0, 0, 0],
            label:'N/A',
            buildings:[],
            states:[],      // BuildingState of each, kept while the buildings are away
            json:null
        }

        const info = this.info;

        function activateSite() {
            info.isActive = true;
            const jsn = info.json;
            if (jsn['buildings']) {
                for (let i = 0; i < jsn['buildings'].length; i++) {
                    MATH.obj3dFromConfig(tempObj3d, jsn['buildings'][i])
                    tempObj3d.position.add(info.pos);
                    info.buildings.push(createBuilding(jsn['buildings'][i].id, tempObj3d, jsn['buildings'][i].pos[1], info.states[i] ??= new BuildingState()))
                }
            }
        }

        function deactivateSite() {
            info.isActive = false;
            while (info.buildings.length) {
                const siteBuilding = info.buildings.pop();
                siteBuilding.call.closeBuilding();
            }
        }

        function onLowResSpatialUpdate(lowResXYZ) {
            let dst = MATH.lowResMaxDistance(lowResXYZ, info.lowResPoint);
            if (info.isActive === false) {
                if (dst < siteRange()) {
                    streamScope('sites', 'Sites').run(activateSite)
                }
            } else {
                if (dst > siteRange()) {
                    deactivateSite()
                }
            }
        }

        /** The document has loaded or changed: the site goes to its terrain, and nowhere if the world has none like it. */
        function setJson(jsn) {
            const place = (terrain) => {
                const origin = terrainOrigin(terrain.heights);
                if (origin) setPlaced(jsn, origin);
            };
            jsonAsset(jsn['terrain'], once(place));
        }

        function setPlaced(jsn, origin) {
            const wasActive = info.isActive; // the document changed on disk: its buildings stand again at once
            deactivateSite();
            info.states = [];
            info.label = jsn['label'];
            MATH.vec3FromArray(info.pos, jsn['pos'])
            info.pos.x += origin[0];
            info.pos.z += origin[1];
            MATH.posToLowResPoint(info.pos, info.lowResPoint)
            info.json = jsn;
            setSiteArea(fileName, jsn, origin);
            setMownGround(fileName, jsn['mown'], origin);
            registerLowFrequencySpatialCallback(onLowResSpatialUpdate)
            if (wasActive) activateSite();
        }

        /** Takes the buildings away; those that come back stand as built. */
        function reset() {
            deactivateSite();
            info.states = [];
        }

        /** The same, if any part of them was moved, hit or broken. */
        function restore() {
            if (info.states.some((state) => state && state.isTouched)) reset();
        }

        this.reset = reset;
        this.restore = restore;

        jsonAsset(fileName, setJson)

    }

    getPos() {
        return this.info.pos;
    }

    getLabel() {
        return this.info.label;
    }

}

export { WorldSite }