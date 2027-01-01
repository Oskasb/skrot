import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {createStructure} from "./BuildingStructure.js";
import {MATH} from "../../../application/MATH.js";
import {inheritAsParent} from "../../../application/utils/ModelUtils.js";
import {terrainAt} from "../../../3d/three/terrain/ComputeTerrain.js";
import {whenDetailed} from "../../../3d/three/terrain/TerrainStreaming.js";
import {registerGroundLodCallback, unregisterGroundLodCallback} from "../../../application/grids/GroundBoundLodBox.js";
import {Vector2} from "../../../../../libs/three/math/Vector2.js";
import {gridIndexForPos} from "../../../application/utils/GridUtils.js";
import {Box3} from "three";
import {getBaseGridSize, minLodLevelByBoxSize} from "../../../application/grids/GroundBoundLodGrid.js";
import {lodLevelFor} from "../lod/PropLod.js";
import {ProxyShapes} from "../lod/ProxyShapes.js";
import {addBuildingLod, removeBuildingLod} from "./BuildingLods.js";

const tempObj3d = new Object3D();

class SiteBuilding{
    constructor() {

        const obj3d = new Object3D();

        const building = this;

        const info = {
            obj3d:obj3d,
            indexPos:new Vector2(),
            pos:obj3d.position,
            structures:[],
            json:null,
            lod:0,              // of the ground it is on: the higher, the nearer
            lods:null,          // versions that replace all its structures (PropLod)
            level:0,
            drawn:0,            // the version drawn as a whole; 0: the structures draw themselves
            box:new Box3(),     // of its structures, empty until all have loaded
            diagonal:0,
            lodMax:0,
            physicallyDynamic:false,
            closed:false
        }

        this.info = info;
        const proxies = new ProxyShapes();

        function applyTrx(trxObj, posY) {
            obj3d.position.copy(trxObj.position);
            if (posY === 0) {
                obj3d.position.y = terrainAt(obj3d.position);
            }
            obj3d.quaternion.copy(trxObj.quaternion);
            obj3d.scale.copy(trxObj.scale)
            info.closed = false;
            gridIndexForPos(obj3d.position, info.indexPos, getBaseGridSize())
        }

        function lodUpdated(lod) {
            info.lod = lod;
            for (const struct of info.structures) struct.call.setLod(lod);
        }

        function measure() {
            if (info.structures.some((struct) => struct.info.shapes.length === 0)) return;
            for (const struct of info.structures) info.box.union(struct.info.box);
            info.box.getSize(tempObj3d.scale);
            info.diagonal = tempObj3d.scale.length();
            info.lodMax = minLodLevelByBoxSize(tempObj3d.scale);
        }

        function setDrawn(version) {
            if (info.drawn === version) return;
            info.drawn = version;
            if (version === 0) proxies.hide();
            else proxies.show(info.lods[version - 1].shapes, obj3d);
        }

        /** Each frame (BuildingLods): one version of the whole building, or one for each structure. */
        function updateLod(eye) {
            // Knocked loose: its shapes are no longer where the simpler versions have them.
            const moving = info.physicallyDynamic;
            if (info.lods !== null && info.box.isEmpty()) measure();
            info.level = moving || info.lods === null || info.box.isEmpty() ? 0 :
                lodLevelFor(info.lods, eye.sizeOf(info.box, info.diagonal), info.level);
            for (const struct of info.structures) {
                if (info.level > 0) struct.call.cover();
                else struct.call.updateLod(eye, moving);
            }
            setDrawn(info.lodMax < info.lod ? info.level : 0);
        }

        function setJson(jsn) {
            clearBuilding()
            info.lods = jsn['lods'] || null;
            const structures = jsn['structures'];
            for (let i = 0; i < structures.length; i++) {
                MATH.obj3dFromConfig(tempObj3d, structures[i])
                inheritAsParent(tempObj3d, obj3d);

                const bStruct = createStructure(structures[i].id, tempObj3d)
                bStruct.info.building = building;
                info.structures.push(bStruct)
            }
            registerGroundLodCallback(info.indexPos, lodUpdated)
            addBuildingLod(building);
        }

        /** Loads the building, one on the ground (posY 0) once its ground has full detail. */
        function load(fileName, posY) {
            if (posY !== 0) {
                jsonAsset(fileName, setJson);
                return;
            }
            whenDetailed([obj3d.position], 0, function() {
                if (info.closed) return; // the site was left meanwhile
                obj3d.position.y = terrainAt(obj3d.position);
                jsonAsset(fileName, setJson);
            });
        }

        function closeBuilding() {
            info.closed = true;
            clearBuilding();
        }

        function clearBuilding() {
            unregisterGroundLodCallback(info.indexPos, lodUpdated)
            removeBuildingLod(building);
            setDrawn(0);
            info.level = 0;
            info.lod = 0;
            info.box.makeEmpty();
            info.physicallyDynamic = false; // rebuilt as it was: it is pooled too
            while (info.structures.length) {
                const struct = info.structures.pop();
                struct.removeStructure();
            }
        }

        function activateDynamicPhysics(bool) {
            if (info.physicallyDynamic !== bool) {
                info.physicallyDynamic = bool;
                for (let i = 0; i < info.structures.length; i++) {
                    info.structures[i].call.simulatePhysical(bool)
                }
            }
        }

        function debugDrawStructures(color) {
            for (let i = 0; i < info.structures.length; i++) {
                info.structures[i].call.debugDraqBStruct(color)
            }
        }

        this.call = {
            setJson:setJson,
            updateLod:updateLod,
            load:load,
            closeBuilding:closeBuilding,
            activateDynamicPhysics:activateDynamicPhysics,
            clearBuilding:clearBuilding,
            applyTrx:applyTrx,
            debugDrawStructures:debugDrawStructures
        }

    }

    getPos() {
        return this.info.pos;
    }

}

function createBuilding(fileName, trxObj, posY) {
    const sBuilding = poolFetch('SiteBuilding')
    sBuilding.call.applyTrx(trxObj, posY);
    sBuilding.call.load(fileName, posY);
    return sBuilding;
}

export {
    SiteBuilding,
    createBuilding
}