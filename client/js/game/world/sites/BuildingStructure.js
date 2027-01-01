import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {createStructureShape} from "./StructureShape.js";
import {MATH} from "../../../application/MATH.js";
import {inheritAsParent} from "../../../application/utils/ModelUtils.js";
import {Box3} from "three";
import {ENUMS} from "../../../application/ENUMS.js";
import {evt} from "../../../application/event/evt.js";
import {minLodLevelByBoxSize} from "../../../application/grids/GroundBoundLodGrid.js";
import {lodLevelFor} from "../lod/PropLod.js";
import {ProxyShapes} from "../lod/ProxyShapes.js";

const tempObj3d = new Object3D();

const HIDDEN = -1; // as the drawn version; else a level of PropLod: 0 the shapes, n its lods[n-1]

class BuildingStructure{
    constructor() {

        const obj3d = new Object3D();
        const bStruct = this;

        const info = {
            obj3d:obj3d,
            pos:obj3d.position,
            box:new Box3(),
            shapes:[],
            drawn:HIDDEN,
            level:HIDDEN,       // version for its size on screen; HIDDEN: not chosen yet, or the building draws itself as a whole
            lods:null,
            diagonal:0,
            physicalOn:false,
            lod:0,
            lodMax:4,
            building:null
        }

        this.info = info;
        const proxies = new ProxyShapes();

        function applyTrx(trxObj) {
            obj3d.position.copy(trxObj.position);
            obj3d.quaternion.copy(trxObj.quaternion);
            obj3d.scale.copy(trxObj.scale)
            info.box.makeEmpty();
            info.box.expandByPoint(obj3d.position);
        }

        function setJson(jsn) {

            if (info.shapes.length) {
                removeShapes()
                setTimeout(function() {
                    setJson(jsn)
                }, 400)
                return;
            }

            const shapes = jsn['shapes'];

            for (let i = 0; i < shapes.length; i++) {
                const shape = shapes[i]['id'];
                MATH.obj3dFromConfig(tempObj3d, shapes[i]);
                inheritAsParent(tempObj3d, obj3d);
                const sShape = createStructureShape(shape, tempObj3d)
                sShape.info.parent = bStruct;
                info.shapes.push(sShape)
                info.box.expandByPoint(sShape.info.box.min);
                info.box.expandByPoint(sShape.info.box.max);
            }

            info.box.getSize(tempObj3d.scale);
            info.diagonal = tempObj3d.scale.length();
            info.lodMax = minLodLevelByBoxSize(tempObj3d.scale)
            info.lods = jsn['lods'] || null;
            // The LOD level may have come before the shapes: they are new, none is shown yet.
            setDrawn(HIDDEN);
            info.level = HIDDEN;
        }

        function removeShapes() {
            setDrawn(HIDDEN);
            while (info.shapes.length) {
                const shape = info.shapes.pop();
                shape.removeShape();
            }
        }


        function debugDraqBStruct(color) {
            info.box.color = color || 'CYAN'
            evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:obj3d.position, to:ThreeAPI.getCameraCursor().getPos(), color:'GREEN'});
            evt.dispatch(ENUMS.Event.DEBUG_DRAW_AABOX, info.box)
        }

        function showShapes() {
            for (let i = 0; i < info.shapes.length; i++) {
                const shape = info.shapes[i];
                shape.call.activateVisualStructure()
            }
        }

        function hideShapes() {
            for (let i = 0; i < info.shapes.length; i++) {
                const shape = info.shapes[i];
                shape.call.deactivateVisualStructure()
            }
        }

        function setDrawn(version) {
            if (info.drawn === version) return;
            if (info.drawn === 0) hideShapes();
            if (info.drawn > 0) proxies.hide();
            info.drawn = version;
            if (version === 0) showShapes();
            if (version > 0) proxies.show(info.lods[version - 1].shapes, obj3d);
        }

        function redraw() {
            setDrawn(info.lodMax >= info.lod ? HIDDEN : info.level);
        }

        /** LOD level of the ground the building is on: the higher, the nearer. */
        function setLod(lod) {
            info.lod = lod;
            redraw();
        }

        /** Chooses the version for its size on screen; moving: its shapes are, so they are drawn. */
        function updateLod(eye, moving) {
            setLevel(moving || info.lods === null ? 0 : lodLevelFor(info.lods, eye.sizeOf(info.box, info.diagonal), info.level));
        }

        /** The building draws itself as a whole. */
        function cover() {
            setLevel(HIDDEN);
        }

        function setLevel(level) {
            info.level = level;
            redraw();
        }

        function simulatePhysical(bool) {
            debugDraqBStruct()
            for (let i = 0; i < info.shapes.length; i++) {
                const shape = info.shapes[i];
                shape.call.activatePhysicsSimulation(bool)
            }
        }

        this.call = {
            setLod:setLod,
            updateLod:updateLod,
            cover:cover,
            simulatePhysical:simulatePhysical,
            setJson:setJson,
            applyTrx:applyTrx,
            removeShapes:removeShapes,
            debugDraqBStruct:debugDraqBStruct
        }

    }

    removeStructure() {
        this.call.removeShapes();
        this.info.building = null;
        this.info.lod = 0;
        this.info.level = HIDDEN;
        this.info.lods = null;
        poolReturn(this)
    }

    getPos() {
        return this.info.pos;
    }

}

function createStructure(fileName, trxObj) {
    const struct = poolFetch('BuildingStructure')
    struct.call.applyTrx(trxObj);
    jsonAsset(fileName, struct.call.setJson);
    return struct;
}

export {
    BuildingStructure,
    createStructure
}