import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {LatestAsset} from "../../../application/load/LatestAsset.js";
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
import {addLodProp, removeLodProp} from "../lod/PropLodView.js";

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
            state:null,         // BuildingState, kept by the site
            closed:false
        }

        this.info = info;
        const proxies = new ProxyShapes();
        const buildingDocument = new LatestAsset(jsonAsset, setJson);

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

        /** Each frame (PropLodView): one version of the whole building, or one for each structure. */
        function updateLod(eye) {
            // Knocked loose: its shapes are no longer where the simpler version has them.
            const disturbed = info.structures.some((struct) => struct.info.disturbed.size > 0);
            if (info.lods !== null && info.box.isEmpty()) measure();
            info.level = disturbed || info.lods === null || info.box.isEmpty() ? 0 :
                lodLevelFor(info.lods, eye.sizeOf(info.box, info.diagonal), info.level);
            for (const struct of info.structures) {
                if (info.level > 0) struct.call.cover();
                else struct.call.updateLod(eye);
            }
            setDrawn(info.lodMax < info.lod ? info.level : 0);
        }

        function setJson(jsn) {
            clearBuilding()
            info.state.setDocument(jsn);
            info.lods = jsn['lods'] || null;
            const structures = jsn['structures'];
            for (let i = 0; i < structures.length; i++) {
                MATH.obj3dFromConfig(tempObj3d, structures[i])
                inheritAsParent(tempObj3d, obj3d);

                const bStruct = createStructure(structures[i].id, tempObj3d, building, i)
                info.structures.push(bStruct)
            }
            registerGroundLodCallback(info.indexPos, lodUpdated)
            addLodProp(building);
        }

        /** Loads the building, one on the ground (posY 0) once its ground has full detail. */
        function load(fileName, posY) {
            if (posY !== 0) {
                buildingDocument.open(fileName);
                return;
            }
            whenDetailed([obj3d.position], 0, function() {
                if (info.closed) return; // the site was left meanwhile
                obj3d.position.y = terrainAt(obj3d.position);
                buildingDocument.open(fileName);
            });
        }

        function closeBuilding() {
            info.closed = true;
            buildingDocument.close();
            clearBuilding();
        }

        function clearBuilding() {
            unregisterGroundLodCallback(info.indexPos, lodUpdated)
            removeLodProp(building);
            setDrawn(0);
            info.level = 0;
            info.lod = 0;
            info.box.makeEmpty();
            while (info.structures.length) {
                const struct = info.structures.pop();
                struct.removeStructure();
            }
        }

        /** Something hit it: all its shapes can move until they are at rest. */
        function wakePhysics() {
            for (const struct of info.structures) struct.call.simulatePhysical();
        }

        function debugDrawStructures(color) {
            for (let i = 0; i < info.structures.length; i++) {
                info.structures[i].call.debugDraqBStruct(color)
            }
        }

        this.call = {
            updateLod:updateLod,
            load:load,
            closeBuilding:closeBuilding,
            wakePhysics:wakePhysics,
            clearBuilding:clearBuilding,
            applyTrx:applyTrx,
            debugDrawStructures:debugDrawStructures
        }

    }

    getPos() {
        return this.info.pos;
    }

}

/** state: its BuildingState, which outlives it. */
function createBuilding(fileName, trxObj, posY, state) {
    const sBuilding = poolFetch('SiteBuilding')
    sBuilding.info.state = state;
    sBuilding.call.applyTrx(trxObj, posY);
    sBuilding.call.load(fileName, posY);
    return sBuilding;
}

export {
    SiteBuilding,
    createBuilding
}