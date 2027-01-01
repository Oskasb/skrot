import {Object3D} from "../../../../../libs/three/Three.Core.js";
import {jsonAsset, loadAssetModel} from "../../../application/utils/AssetUtils.js";
import {SimpleStatus} from "../../../application/setup/SimpleStatus.js";
import {ControlDynamics} from "./ControlDynamics.js";
import {MATH} from "../../../application/MATH.js";
import {DynamicPoint} from "./DynamicPoint.js";
import {mirrorPointConfig} from "./PointMirror.js";
import {PhysicalModel} from "../../../application/physics/PhysicalModel.js";
import {
    bodyTransformToObj3d,
    getBodyAngularVelocity,
    getBodyVelocity, setBodyVelocity
} from "../../../application/utils/PhysicsUtils.js";
import {addToScene as addObjectToScene, removeFromScene as removeObjectFromScene} from "../ThreeContext.js";
import {Vector3} from "../../../../../libs/three/Three.Core.js";

const tempVec3 = new Vector3();


class AssetInstance {
    constructor () {

        let obj3d = new Object3D();
        obj3d.userData.attachedToPoint = null;
        let settings = {
            assetInstance:this
        };

        let status = new SimpleStatus();
        this.status = status;

        this.dynamicBones = {};


        let controlDynamics = {};
        this.controlDynamics = controlDynamics;
        // Called when the instance closes (effects owned by others than the control dynamics, e.g. engines).
        const closeCallbacks = [];
        this.closeCallbacks = closeCallbacks;

        let dynamicPoints = [];
        this.dynamicPoints = dynamicPoints;

        function getPointById(id) {
            for (let i = 0; i < dynamicPoints.length; i++) {
                let point = dynamicPoints[i];
                if (point.id === id) {
                    return point;
                }
            }
            return null; // not there (yet: point lists load asynchronously)
        }

        function addPoint(config, groupId) {
            let existingPoint = getPointById(config.id)
            if (existingPoint) {
                MATH.splice(dynamicPoints, existingPoint);
            }
            dynamicPoints.push(new DynamicPoint(settings.assetInstance, config, groupId))
        }

        function attachPoints(groupId, fileName) {
            function attachPointList(data) {
                console.log("Attach Point List", data)
                for (let i = 0; i < data.length; i++) {
                    addPoint(data[i], groupId);
                    // A mirrored pair is stored once; its partner is derived by reflecting across X = 0.
                    if (data[i].mirror) {
                        addPoint(mirrorPointConfig(data[i]), groupId);
                    }
                }
            }

            jsonAsset(fileName, attachPointList)
        }

        function attachControlDynamic(id, fileName) {

            function dynLoaded(ctrlDyn) {
                controlDynamics[id] = ctrlDyn;
             //   console.log("Control Dyns", controlDynamics)
            }

            new ControlDynamics(settings.assetInstance, id, fileName, dynLoaded)

        }

        function instantiate(assetFileName, pos, rot, callback) {

            function onJsonLoaded(data) {
                settings.json = data;
                let modelName = settings.json.model;

                function modelLoaded(modelObj3d) {

                    let points = data['points'];
                    callback(settings.assetInstance)

                    if (points.length) {
                        for (let i = 0; i < points.length; i++) {
                            attachPoints(points[i].id, points[i].file)
                        }
                    }

                    let ctrDyns = data['control_dynamics'];

                    if (ctrDyns.length) {
                        for (let i = 0; i < ctrDyns.length; i++) {
                            attachControlDynamic(ctrDyns[i].id, ctrDyns[i].file)
                        }
                    }

                }

                loadAssetModel(modelName, modelLoaded, obj3d);

                MATH.rotXYZFromArray(obj3d, rot);
                MATH.vec3FromArray(obj3d.position, pos)
                MATH.testVec3ForNaN (obj3d.position)
                if (settings.json['physical']) {
                    console.log("Load Physical Model", settings.json['physical']);
                    settings.assetInstance.physicalId = settings.json['physical'];
                    settings.physicalModel = new PhysicalModel(obj3d, settings.json['physical'], status);
                    settings.assetInstance.physicalModel = settings.physicalModel;
                    MATH.testVec3ForNaN (obj3d.position)
                }

            }

            jsonAsset(assetFileName, onJsonLoaded)

        }

        function setPos(pos) {
            obj3d.position.copy(pos);
            MATH.testVec3ForNaN (obj3d.position)
        }

        function setQuat(quat) {
            obj3d.quaternion.copy(quat);
        }

        function getObj3d() {
            MATH.testVec3ForNaN (obj3d.position)
            return obj3d;
        }

        function closeAsset() {

        }

        function addToScene() {
            MATH.testVec3ForNaN (obj3d.position)
            addObjectToScene(obj3d);
        }

        function removeFromScene() {
            removeObjectFromScene(obj3d);
        }

        function closeInstance() {
            for (let key in controlDynamics) {
                controlDynamics[key].call.closeEffects();
            }
            while (closeCallbacks.length) closeCallbacks.pop()();
            if (settings.physicalModel) {
                settings.physicalModel.close();
                settings.physicalModel = null;
            }
            removeFromScene();
            closeAsset();
        }

        function attachToPoint(dynPoint) {
            obj3d.userData.attachedToPoint = dynPoint;
        }

        function detachFromPoint() {
        //    console.log("detachFromPoint", obj3d.userData.attachedToPoint.getVel())

            if (!obj3d.userData.body || !obj3d.userData.attachedToPoint) return; // closed on the way
            setBodyVelocity(obj3d.userData.body, obj3d.userData.attachedToPoint.getVel())
            obj3d.userData.attachedToPoint = null;
        }

        this.call = {
            instantiate:instantiate,
            closeInstance:closeInstance,
            setPos:setPos,
            setQuat:setQuat,
            getObj3d:getObj3d,
            addToScene:addToScene,
            closeAsset:closeAsset,
            removeFromScene:removeFromScene,
            getPointById:getPointById,
            attachToPoint:attachToPoint,
            detachFromPoint:detachFromPoint
        }

    }

    getAssetBodyVelocity() {
        let body = this.call.getObj3d().userData.body;
        if (!body) {
            tempVec3.set(0, 0, 0)
            return tempVec3;
        }
        return getBodyVelocity(body);
    }

    getBodyTransform(store) {
        let body = this.call.getObj3d().userData.body;
        if (body) {
            bodyTransformToObj3d(body, store);
        }
    }

    getAssetBodyAngularVelocity() {
        let body = this.call.getObj3d().userData.body;
        if (!body) {
            tempVec3.set(0, 0, 0)
            return tempVec3;
        }
        return getBodyAngularVelocity(body);
    }

    registerStatusChangeCallback(statusKey, callback) {
        this.status.addStatusKeyCallback(statusKey, callback);
    }

    registerPointStatusChangeCallback(pointId, statusKey, callback) {
        let point = this.call.getPointById(pointId);
        if (!point) {
            console.log("No point at assetInstance", pointId, this)
            callback(0);
        } else {
            point.status.addStatusKeyCallback(statusKey, callback);
        }

    }

    setPos(pos) {
        this.call.setPos(pos);
    }

    setQuat(quat) {
        this.call.setQuat(quat);
    }

    getObj3d() {
        return this.call.getObj3d();
    }

    getControlDynamic(id) {
        return this.controlDynamics[id];
    }

    getControlDynamicByName(name) {
        for (let key in this.controlDynamics) {
            if (this.controlDynamics[key].dynamic === name) {
                return this.controlDynamics[key];
            }
        }
    }

}

export { AssetInstance }