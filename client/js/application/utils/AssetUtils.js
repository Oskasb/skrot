import {getConfigs, loadJsonFile, pipelineAPI, urlFromMessageEntry} from "./DataUtils.js";
import {parentIdOf} from "../../data_pipeline/ContentEnvelope.js";

const isEntryDocumentId = (id) => parentIdOf(id) !== null;
import {contentStore} from "../../data_pipeline/ContentStore.js";
import {assetFileUrl, getLoader} from "./LoaderUtils.js";
import {poolFetch} from "./PoolUtils.js";
import "../event/evt.js";
import {Object3D} from "../../../../libs/three/Three.Core.js";
import {JsonAsset} from "../load/JsonAsset.js";
import {beginLoad, waitInScope} from "../load/LoadTracker.js";

let loadedAssets = {};
let loadedModels = {};
let loadedMaterials = {};
let loadedGeometries = {};
let loadedTextures = {};
let jsonAssets = {};
let tempObj = new Object3D()


function jsonAsset(name, callback) {
    if (!jsonAssets[name]) {
        jsonAssets[name] = new JsonAsset(name);
    }

    jsonAssets[name].subscribe(jsonAssets[name].json === null ? waitInScope(name, callback) : callback);

}

function assetReloaded(e) {
    console.log("Asset Reloaded", e);
}

/** A file changed on disk. hash: of its new content (an older server sends none: it is then loaded directly). */
function notifyAssetUpdated(url, entry, hash) {
    console.log("Asset Updated: ", url, entry)
    let locUrl = urlFromMessageEntry(entry)
    let fileType = entry[1];
    contentStore.setHash(locUrl, hash);

    if (fileType === 'json') {

        // An entry document changed: reassemble the documents that inline it (see ContentEnvelope.js).
        if (isEntryDocumentId(entry[0]) && pipelineAPI.configCache.gameDataPipeline.jsonPipe.refreshEntry(entry[0])) {
            return;
        }

        if (!jsonAssets[entry[0]]) {
            console.log("No JsonAsset")
            loadJsonFile(locUrl, assetReloaded);
        } else {
            jsonAssets[entry[0]].loadJsonAsset();
        }

    } else if (fileType === 'png') {
        loadImageAsset(entry[0], assetReloaded)
    } else if (fileType === 'glb') {
        loadModelAsset(entry[0], assetReloaded)
    } else {
        console.log("Unhandled file type updated", entry, url);
    }
}

/**
 * Documents changed on disk, entry documents too (their hashes are set): loads the documents in use again, each once.
 * Resolves when everything that uses them has the new content.
 */
function reloadDocuments(ids) {
    const urls = pipelineAPI.configCache.gameDataPipeline.jsonPipe.forgetEntries(ids.filter(isEntryDocumentId));
    const names = new Set(ids.filter((id) => !isEntryDocumentId(id)));
    for (const url of urls) names.add(url.split('/').pop().replace(/\.json$/, ''));
    return Promise.all([...names].filter((name) => jsonAssets[name]).map((name) => jsonAssets[name].reload()));
}

/** Load a file of the index with a loader: from the content store, or directly when the index has no hash for it. */
function loadIndexedFile(loader, url, onLoad, onProgress, onError) {
    const fileUrl = assetFileUrl(url);
    if (!contentStore.knows(fileUrl)) {
        loader.load(fileUrl, onLoad, onProgress, onError);
        return;
    }
    contentStore.blob(fileUrl, (loaded, total) => onProgress && onProgress({loaded, total})).then((blob) => {
        const blobUrl = URL.createObjectURL(blob);
        loader.load(blobUrl, (asset) => {
            URL.revokeObjectURL(blobUrl);
            onLoad(asset);
        }, undefined, (error) => {
            URL.revokeObjectURL(blobUrl);
            onError(error);
        });
    }, onError);
}

function loadAsset(fileName, fileType, callback) {
    let configs = getConfigs();
    let files = configs['files'];
    let assetCfgs = files[fileType];
    let assetCfg = assetCfgs[fileName];

    if (!assetCfg) {
        console.log("Config error ", fileName, fileType)
    }

    let url = assetCfg.url;
 //   console.log("load url:", url);

    if (loadedAssets[url]) {
        callback(loadedAssets[url])
        return;
    }

    const file = beginLoad(fileType, fileName);

    function onLoad(asset) {
        loadedAssets[url] = asset;
        file.complete(() => callback(asset));
    }

    function onProgress(event) {
        file.progress(event.loaded, event.total);
    }

    function onError(error) {
        console.error('Asset', url, error); // also what a callback of a glb throws: the loader reports it here
        file.fail(error);
    }

    let loader = getLoader(fileType);
    loadIndexedFile(loader, url, onLoad, onProgress, onError);
}


function loadModelAsset(assetId, callback) {
    loadAsset(assetId, 'glb', callback)
}

function loadImageAsset(assetId, callback) {
    loadAsset(assetId, 'png', callback)
}

/** A png as an ImageBitmap, decoded in the background: an image element is decoded in the frame that uploads it. */
function loadImageBitmap(fileName, callback) {
    const url = getConfigs()['files']['png'][fileName].url;
    const key = 'bitmap:' + url;
    if (loadedAssets[key]) {
        callback(loadedAssets[key]);
        return;
    }
    const file = beginLoad('png', fileName);
    loadIndexedFile(getLoader('bitmap'), url, (bitmap) => {
        loadedAssets[key] = bitmap;
        file.complete(() => callback(bitmap));
    }, undefined, (error) => {
        console.error('Asset', url, error); // also what a callback throws
        file.fail(error);
    });
}

function loadAssetModel(modelFileName, callback, obj3d) {
    if (!loadedModels[modelFileName]) {
        loadedModels[modelFileName] = poolFetch('ModelAsset');
        loadedModels[modelFileName].initModelAsset(modelFileName);
    }
    loadedModels[modelFileName].subscribeToModel(waitInScope('model ' + modelFileName, callback), obj3d);
}

function loadAssetMaterial(materialFileName, callback) {
    if (!loadedMaterials[materialFileName]) {
        loadedMaterials[materialFileName] = poolFetch('ModelMaterial');
        loadedMaterials[materialFileName].initModelMaterial(materialFileName);
    }
    loadedMaterials[materialFileName].subscribeToMaterial(waitInScope('material ' + materialFileName, callback))
}

function loadModelGeometry(geometryFileName, callback) {
    if (!loadedGeometries[geometryFileName]) {
        loadedGeometries[geometryFileName] = poolFetch('ModelGeometry');
        loadedGeometries[geometryFileName].initModelGeometry(geometryFileName);
    }
    loadedGeometries[geometryFileName].subscribeToGeometry(waitInScope('geometry ' + geometryFileName, callback));
}

function loadAssetTexture(textureFileName, callback) {
    if (!loadedTextures[textureFileName]) {
        loadedTextures[textureFileName] = poolFetch('AssetTexture');
        loadedTextures[textureFileName].initAssetTexture(textureFileName);
    }
    loadedTextures[textureFileName].subscribeToTexture(waitInScope('texture ' + textureFileName, callback));
}

function loadAssetInstance(assetName, pos, rot, callback) {
    let instance = poolFetch('AssetInstance')
    instance.call.instantiate(assetName,pos, rot, callback);
}

function applyMaterial(mesh, materialName) {
    // console.log("applyMaterial", materialName, mesh);
    //    console.log("applyMaterial", call, materialName, mesh);
    function matCB(matSetting) {
        mesh.material = matSetting.material;

        let shadows = matSetting.material.userData.shadows;
        if (shadows) {
            mesh.castShadow = shadows['cast']
            mesh.receiveShadow = shadows['receive'];
        }

    }

    loadAssetMaterial(materialName, matCB)
}

function getBoneByName(bones, name) {
    for (let i = 0; i < bones.length; i++) {
        if (bones[i].name === name) {
            return bones[i];
        }
    }
    console.log("No bone by name:", name);
}

function getAssetBoneByName(assetInstance, name) {
    let obj3d = assetInstance.getObj3d();
    let skeleton = obj3d.skeleton;
    let bone = getBoneByName(skeleton.bones, name);
    return bone;
}

function getBoneWorldTransform(bone, obj3d) {
    if (bone) {
        bone.matrixWorld.decompose(obj3d.position, obj3d.quaternion, obj3d.scale);
    }
}



export {
    jsonAsset,
    notifyAssetUpdated,
    reloadDocuments,
    loadAsset,
    loadModelAsset,
    loadImageAsset,
    loadAssetModel,
    loadAssetMaterial,
    loadModelGeometry,
    loadAssetTexture,
    loadImageBitmap,
    loadAssetInstance,
    applyMaterial,
    getAssetBoneByName,
    getBoneWorldTransform
}