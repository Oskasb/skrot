import {MATH} from "../../../application/MATH.js";
import {jsonAsset, loadAssetMaterial, loadModelGeometry} from "../../../application/utils/AssetUtils.js";
import {Object3D, Skeleton} from "../../../../../libs/three/Three.Core.js";
import {anchorSkinnedMeshes} from "./AnchoredSkinning.js";

/**
 * The skeleton a skinned part is bound to: the model's own when the part's file lists the same bones in the same order.
 * Otherwise (armour, which has only the bones it follows) one of its own on the model's bones of those names.
 */
function skeletonForPart(part, skeleton, obj3d) {
    if (part === skeleton) return skeleton;
    const { bones } = part;
    // A part may list fewer bones; what counts is that each index means the same one.
    if (bones.every((bone, i) => skeleton.bones[i] && skeleton.bones[i].name === bone.name)) return skeleton;
    const byName = {};
    obj3d.traverse((node) => { if (node.isBone) byName[node.name] = node; });
    const own = bones.map((bone) => byName[bone.name]);
    const missing = bones.filter((bone, i) => !own[i]);
    if (missing.length !== 0) {
        console.warn("Skinned part has bones the model lacks", missing.map((bone) => bone.name));
        return skeleton;
    }
    return new Skeleton(own, part.boneInverses);
}

class ModelAsset {
    constructor() {
        let settings = {
            skeletonGeometry:null,
            rotation:[0, 0, 0],
            scale:[1, 1, 1]
        }
        let subscribers = [];

        let ready = false;

        let loadCalls = [];
        let geometries = [];
        let skeleton = null

        function getGeometryByName(name) {
            for (let i = 0; i< geometries.length; ++i) {
                if (geometries[i].call.getFileName() === name) {
                    return geometries[i];
                }
            }
        }

        function getAssetMaterialName(fileName) {
            let assets = settings.assets;
            for (let i = 0; i < assets.length; i++) {
                if (fileName === assets[i].file) {
                    return assets[i].material;
                }
            }
        }

        function instantiate(obj3d) {

            obj3d.frustumCulled = false;
            let skeleton = null;

            for (let i = 0; i < geometries.length; i++) {
                let clone = geometries[i].call.cloneToParent(obj3d, getAssetMaterialName(geometries[i].call.getFileName()))
                MATH.vec3FromArray(clone.scale, settings.scale);
            //    MATH.rotateObj(clone, settings.rotation);
                if (settings.skeletonGeometry === geometries[i]) {
                    skeleton = clone.skeleton;
                    MATH.rotateObj(skeleton.bones[0], settings.rotation);
                }
            }

            const skinnedMeshes = [];
            for (let i = 0; i < obj3d.children.length; i++) {
                let child = obj3d.children[i];
                if (child.isSkinnedMesh === true) {
                    const own = skeletonForPart(child.skeleton, skeleton, obj3d);
                    // The file's own bind matrix: a skinned mesh's node transform does not apply to it (glTF).
                    child.bind(own, child.bindMatrix)
                    if (own === skeleton) {
                        skinnedMeshes.push(child);
                    } else {
                        anchorSkinnedMeshes(own, [child]);
                    }
                }
            }

            if (skinnedMeshes.length !== 0) {
                anchorSkinnedMeshes(skeleton, skinnedMeshes);
            }

            console.log("modelJson instantiated", obj3d.userData );
            return obj3d;
        }

        function sendToSubscribers() {
            for (let i = 0; i < subscribers.length; i++) {
                let obj3d = subscribers[i];
                obj3d.userData.modelCallback(instantiate(obj3d))
            }
            // Later subscribers (another instance of an already loaded model) get theirs at once in subscribe().
            ready = true;
        }

        function initAsset(modelFileName) {
            settings.modelFileName = modelFileName;

            function onJson(data) {

                let json = data;
                    console.log("modelJson", json);

                settings.rotation = json.rotation || settings.rotation;
                settings.scale = json.scale || settings.scale;

                let assets = json.assets;
                settings.assets = assets;

                function geoLoaded(geo) {
                    let fileName = geo.call.getFileName()
                    //    console.log("geoLoaded", fileName, geo);
                    geometries.push(geo);
                    MATH.splice(loadCalls, fileName);
                    if (json['skeleton_file'] === fileName) {
                        geo.call.setHasSkeleton(true);
                        settings.skeletonGeometry = geo;
                    }
                    if (loadCalls.length === 0) {

                        sendToSubscribers()
                    }
                }

                let materialList = []

                for (let i = 0; i < assets.length; i++) {
                    if (typeof (assets[i].material) === 'string') {
                        if (materialList.indexOf(assets[i].material) === -1) {
                            materialList.push(assets[i].material);
                        }
                    }
                    loadCalls.push(assets[i].file);
                }

                function loadGeometries() {
                    // A copy: a file that is loaded already takes itself off the list at once.
                    for (const file of loadCalls.slice()) {
                        loadModelGeometry(file, geoLoaded);
                    }
                }

                function matLoaded(matSettings) {
                       console.log("matLoaded", materialList, matSettings);
                    MATH.splice(materialList, matSettings.fileName);
                    if (materialList.length === 0) {
                        loadGeometries();
                    } else {
                        loadAssetMaterial(materialList.pop(), matLoaded);
                    }
                }

                if (materialList.length === 0) {
                    loadGeometries();
                } else {
                    loadAssetMaterial(materialList.pop(), matLoaded);
                }

            }

            jsonAsset(modelFileName, onJson);
        }

        function subscribe(cb, obj3d) {
            if (!obj3d) {
                obj3d = new Object3D()
            }
            obj3d.userData.modelCallback = cb;
            subscribers.push(obj3d);
            if (ready === true) {
                obj3d.userData.modelCallback(instantiate(obj3d))
            }
        }

        this.call = {
            initAsset:initAsset,
            subscribe:subscribe
        }

    }

    initModelAsset(modelFileName) {
        this.call.initAsset(modelFileName);

    }

    subscribeToModel(callback, obj3d) {
        this.call.subscribe(callback, obj3d);
    }

}

export { ModelAsset }