import {getJsonUrlByFileName, loadJsonFile} from "../utils/DataUtils.js";
import {MATH} from "../MATH.js";
import {beginLoad} from "./LoadTracker.js";


class JsonAsset {
    constructor(name) {
        this.url = getJsonUrlByFileName(name);
        this.name = name;
        this.json = null;

        this.subscribers = [];

        let onDataUpdated = function(url,data) {
            this.json = data;
        //    console.log("Json Data Updated", url, data)
            // The first time in the scope that asked for it; later calls are updates of the document on disk.
            this.file.complete(() => MATH.callAll(this.subscribers, this.json));
        }.bind(this);

        this.call = {
            onDataUpdated:onDataUpdated
        }

        this.file = beginLoad('json', name);
        this.loadJsonAsset();
    }

    loadJsonAsset() {
        loadJsonFile(this.url, this.call.onDataUpdated, (error) => this.file.fail(error))
    }

    /** The document changed on disk. Resolves when its subscribers have the new content. */
    reload() {
        return new Promise((resolve, reject) => {
            loadJsonFile(this.url, (url, data) => {
                this.call.onDataUpdated(url, data);
                resolve();
            }, (error) => reject(new Error(String(error))));
        });
    }

    subscribe(callback) {
        this.subscribers.push(callback);
        if (this.json !== null) {
        //    console.log("Already loaded", this.json)
            callback(this.json);
        }
    }

}

export {JsonAsset}