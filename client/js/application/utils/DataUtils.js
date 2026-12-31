import { PipelineAPI } from "../../data_pipeline/PipelineAPI.js";
import {isDev} from "./DebugUtils.js";
import {beginLoad} from "../load/LoadTracker.js";
import {showLoadProgress} from "../ui/dom/DomLoadProgress.js";
import {loadAsset} from "./AssetUtils.js";
import {ENTRY_SEPARATOR} from "../../data_pipeline/ContentEnvelope.js";

let pipelineAPI = new PipelineAPI();

let frame = {
    tpf:0.01,
    tpfAvg:0.01,
    gameTime:0.01,
    systemTime:0.01,
    elapsedTime:0.01,
    frame:0
};

let configs = null;
const indexReadyCallbacks = [];

/** cb() once the data index (data/json/index.json) has loaded: at once if it has. */
function onDataIndexReady(cb) {
    if (configs && configs.files && configs.files['json']) {
        cb();
    } else {
        indexReadyCallbacks.push(cb);
    }
}

// Messages of the data pipeline: only failures matter here, the progress is LoadTracker's.
function pipeMsgCB(msg, channel, detail) {
    if (channel === 'data_error_channel') console.error('Data pipeline:', detail);
}

function initPipelineAPI(pipeReadyCB) {
    showLoadProgress();
    pipelineAPI.initConfigCache(pipeReadyCB, pipeMsgCB)
}

function loadEditIndex(url, callback) {
  //  console.log("loadEditIndex", pipelineAPI, url, callback)
    const file = beginLoad('index', 'index');
    let loaded = false;


    const dataPipelineOptions = {
        "jsonRegUrl":url,
        "jsonConfigUrl":"data/",
        "jsonPipe":{
            "polling":{
                "enabled":isDev(),
                "frequency":15
            }
        }
    };

    function onError(err, x, y, z) {
        console.log("Pipelinje setup error ", err, x, y, z)
    }

    let loadInitOk = function(msg) {
        configs = msg;
        while (indexReadyCallbacks.length) indexReadyCallbacks.shift()();
        console.log("Load init Ok", configs);
        if (loaded) return; // the index changed on disk
        loaded = true;
        file.complete(() => callback(configs));
    }

    pipelineAPI.dataPipelineSetup(url, dataPipelineOptions, loadInitOk, onError, function() {})
}

function urlFromIndexEntry(id, entry) {
    return entry.path + entry.root + '/' + entry.folder+ '/' + id + '.' + entry.format;
}

function urlFromMessageEntry(entry) {
    return './data/' + entry[2]+ '/'+entry[3]+ '/'+entry[4]+ '/' + entry[0] + '.' + entry[1];
}

function getCachedConfigs() {
    return pipelineAPI.getCachedConfigs();
}

function getFrame() {
    return frame;
}

function getGameTime() {
    return frame.gameTime;
}

function jsonLoadFail(e) {
    console.log("Json load fail", e)
}

function loadJsonFile(url, callback, onFail) {
    pipelineAPI.configCache.requestJsonFile(url, callback, onFail || jsonLoadFail)
}

function loadModelAsset(assetId, callback) {
    loadAsset(assetId, 'glb', callback)
}

function loadImageAsset(assetId, callback) {
    loadAsset(assetId, 'png', callback)
}

function getConfigs() {
    return configs;
}

function getJsonByFileName(fileName) {
    let file = configs.files['json'][fileName];

    if (!file) {
        console.log("No file!", fileName);
    }

    let url = 'data/'+file.url;
    return configs['urls'][url];

}

function getJsonUrlByFileName(fileName) {
    let file = configs.files['json'][fileName];

    if (!file) {
        console.log("No file!", fileName);
    }

    return './data/'+file.url;
}

function listJsonFilesByFirstSubstring(substr, splitBy, store, ext) {
    let files = configs.files[ext]
    for (let key in files) {
        // Entry documents (site_x__buildings_y) are parts of their parent file, not files of their own kind.
        if (key.indexOf(ENTRY_SEPARATOR) !== -1) continue;
        if (!substr) {
            store.push(key);
        } else {
            let sub1 = key.split(splitBy)[0];
            if (sub1 === substr) {
                store.push(key);
            }
        }
    }
}

export {
    onDataIndexReady,
    urlFromMessageEntry,
    urlFromIndexEntry,
    initPipelineAPI,
    loadEditIndex,
    getCachedConfigs,
    pipelineAPI,
    getFrame,
    getGameTime,
    loadJsonFile,
    loadImageAsset,
    loadModelAsset,
    getConfigs,
    getJsonByFileName,
    getJsonUrlByFileName,
    listJsonFilesByFirstSubstring
}