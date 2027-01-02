import {poolFetch} from "../../../application/utils/PoolUtils.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {LatestAsset} from "../../../application/load/LatestAsset.js";
import {createStructure} from "./BuildingStructure.js";
import {MATH} from "../../../application/MATH.js";
import {inheritAsParent} from "../../../application/utils/ModelUtils.js";
import {terrainAt} from "../../../3d/three/terrain/TerrainData.js";
import {whenDetailed} from "../../../3d/three/terrain/TerrainStreaming.js";
import {registerGroundLodCallback, unregisterGroundLodCallback} from "../lod/GroundBoundLodBox.js";
import {Vector2} from "../../../../../libs/three/math/Vector2.js";
import {gridIndexForPos} from "../../../application/utils/GridUtils.js";
import {Box3} from "three";
import {getBaseGridSize, minLodLevelByBoxSize} from "../lod/GroundBoundLodGrid.js";
import {lodLevelFor} from "../lod/PropLod.js";
import {ProxyShapes} from "../lod/ProxyShapes.js";
import {collapse, isLost} from "./BuildingCollapse.js";
import {addLodProp, removeLodProp} from "../lod/PropLodView.js";
import {physIndexForPos, registerPhysicsGridCallback, unregisterPhysicsGridCallback} from "../../../application/physics/PhysicsLodGrid.js";

// A building with simpler versions has its structures, with hundreds of shapes, only while they are needed: near enough to
// be drawn, close to something that moves (the physics grid), or moved by the physics. Else it is a few boxes.

const KEEP_SECONDS = 10;    // it keeps them after the last need

const tempObj3d = new Object3D();
const tempIndex = new Vector2();
const tempBox = new Box3();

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
            box:new Box3(),     // of its simplest version, if it has one
            isBreaking:false,   // a shape broke since the last frame
            isPhysicsNear:false, // since the last frame
            neededTime:0,       // when it last needed its structures
            physCells:[],       // of the physics grid, those it stands in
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

        /** The box of a version's shapes, placed in the world. */
        function measureVersion({shapes}) {
            for (const shape of shapes) {
                MATH.obj3dFromConfig(tempObj3d, shape);
                inheritAsParent(tempObj3d, obj3d);
                tempObj3d.updateMatrix();
                tempBox.min.set(-0.5, -0.5, -0.5);
                tempBox.max.set(0.5, 0.5, 0.5);
                info.box.union(tempBox.applyMatrix4(tempObj3d.matrix));
            }
            setSize();
        }

        function setSize() {
            info.box.getSize(tempObj3d.scale);
            info.diagonal = tempObj3d.scale.length();
            info.lodMax = minLodLevelByBoxSize(tempObj3d.scale);
        }

        /** Makes the structures it does not have yet: all, or those the frame has time for. */
        function openStructures(eye = null) {
            const structures = info.json['structures'];
            for (let i = info.structures.length; i < structures.length; i++) {
                if (eye !== null && !eye.hasTime()) return;
                MATH.obj3dFromConfig(tempObj3d, structures[i])
                inheritAsParent(tempObj3d, obj3d);
                const struct = createStructure(structures[i].id, tempObj3d, building, i);
                struct.call.setLod(info.lod);
                info.structures.push(struct);
            }
        }

        function closeStructures(eye = null) {
            while (info.structures.length && (eye === null || eye.hasTime())) info.structures.pop().removeStructure();
        }

        /** Something that moves is near (value > 0): its shapes get their bodies. */
        function physicsNear(value) {
            if (value === 0) return;
            info.isPhysicsNear = true;
            openStructures();
        }

        function watchPhysics() {
            physIndexForPos(info.box.min, tempIndex);
            const {x, y} = tempIndex;
            physIndexForPos(info.box.max, tempIndex);
            for (let i = x; i <= tempIndex.x; i++) {
                for (let j = y; j <= tempIndex.y; j++) info.physCells.push(new Vector2(i, j));
            }
            for (const cell of info.physCells) registerPhysicsGridCallback(cell, physicsNear);
        }

        function unwatchPhysics() {
            while (info.physCells.length) unregisterPhysicsGridCallback(info.physCells.pop(), physicsNear);
        }

        /** Opens or closes the structures by need; isNear: they are to be drawn. */
        function updateNeed(eye, isNear) {
            if (isNear || info.isPhysicsNear || info.state.isDisturbed) {
                info.neededTime = eye.time;
                openStructures(eye);
            } else if (eye.time - info.neededTime > KEEP_SECONDS) {
                closeStructures(eye);
            }
            info.isPhysicsNear = false;
        }

        const isReady = () => info.structures.length === info.json['structures'].length && info.structures.every((struct) => struct.info.shapes.length > 0);

        function setDrawn(version) {
            if (info.drawn === version) return;
            info.drawn = version;
            if (version === 0) proxies.hide();
            else proxies.show(info.lods[version - 1].shapes, obj3d);
        }

        /** Each frame (PropLodView): one version of the whole building, or one for each structure. */
        function updateLod(eye) {
            checkStands();
            // Knocked loose: its shapes are no longer where the simpler version has them.
            const disturbed = info.structures.some((struct) => struct.info.disturbed.size > 0);
            info.level = disturbed || info.lods === null ? 0 :
                lodLevelFor(info.lods, eye.sizeOf(info.box, info.diagonal), info.level);
            const isShown = info.lodMax < info.lod;
            if (info.lods !== null) {
                updateNeed(eye, isShown && info.level === 0);
                if (info.level === 0 && !isReady()) info.level = 1; // until they have loaded
            }
            for (const struct of info.structures) {
                if (info.level > 0) struct.call.cover();
                else struct.call.updateLod(eye);
            }
            setDrawn(isShown ? info.level : 0);
        }

        function setJson(jsn) {
            clearBuilding()
            info.state.setDocument(jsn);
            info.lods = jsn['lods'] || null;
            info.json = jsn;
            if (info.lods === null) {
                openStructures();
            } else {
                measureVersion(info.lods[info.lods.length - 1]);
                watchPhysics();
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
            unwatchPhysics();
            setDrawn(0);
            info.level = 0;
            info.lod = 0;
            info.box.makeEmpty();
            info.isPhysicsNear = false;
            info.isBreaking = false;
            closeStructures();
        }

        function noteBroken() {
            info.isBreaking = true;
        }

        /** Once it has lost too much, it comes down. */
        function checkStands() {
            if (!info.isBreaking || !isReady()) return;
            info.isBreaking = false;
            if (info.state.isCollapsed) return;
            const shapes = info.structures.flatMap((struct) => struct.info.shapes);
            if (!isLost(shapes)) return;
            info.state.isCollapsed = true;
            collapse(shapes);
        }

        /** What stood in box gave way: the shapes that rested on it can move, and theirs when they do. The rest stands still. */
        function loseSupport(box) {
            for (const struct of info.structures) {
                for (const shape of struct.info.shapes) shape.call.loseSupport(box);
            }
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
            loseSupport:loseSupport,
            noteBroken:noteBroken,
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