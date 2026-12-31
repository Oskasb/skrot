import {addIndexEntry, getEditIndex, sendToClient, setEditIndex} from "./EditorFunctions.js";

let rootPath;
let server = null;
let edit_index = null;
let editsFolder = "data";
function updateEditWriteIndex(message, deleted) {
    addIndexEntry(message.path, message.root, message.folder, message.id, message.format, deleted);
}

let folder;
let root;
let synchList = {};



function registerEntryUpdate(file, entry) {
    if (entry[2] === 'tmp') {
        return;
    }
    console.log("File Change; ", file, entry);
    clearTimeout(synchList[file]);
    synchList[file] = setTimeout(function() {
        sendToClient(JSON.stringify({url:file, entry:entry}));
    }, 200)

}

let watchList = [];

function getAllEditFiles(dir, done) {
    let results = [];
    server.readdir(dir, function(err, list) {
        if (err) return done(err);
        let pending = list.length;
        if (!pending) return done(null, results);
        list.forEach(function(file) {
            file = server.resolvePath(dir, file);
            server.lstat(file, function(err, stat) {
                // Terrain streaming files (<heights>.chunks/, <ground>.chunks/, <map>.tiles/) are generated and found
                // by path next to their source, not by name: left out of the index.
                if (stat && stat.isDirectory() && /\.(chunks|tiles)$/.test(file)) {
                    if (!--pending) done(null, results);
                    return;
                }
                if (stat && stat.isDirectory()) {
                    root = folder;
                    folder = stat;
                //    console.log("Folder: ", dir)
                    getAllEditFiles(file, function(err, res) {
                        results = results.concat(res);
                        if (!--pending) done(null, results);
                    });
                } else {
                //    console.log("File: ", file)
                    let splits = file.split('\\')
                    if (splits.length < 2) {
                        splits = file.split('/')
                    }
                    let entry = splits.pop().split('.');
                    let startIndex = splits.indexOf('data');
                    let iPath = ""
                    for (let i = startIndex+1; i < splits.length-2; i++) {
                        iPath += splits[i]+"/";
                    }
                    entry.push(iPath);
                    entry.push(splits[splits.length-2]);
                    entry.push(splits[splits.length-1]);
                    entry.mtime = Math.round(stat.mtimeMs);
                    entry.file = file;

                    function notifyFileChanged(curr, prev) {
                        registerEntryUpdate(file, entry);
                    }

                    if (watchList.indexOf(file) === -1) {
                        server.watchFile(file, notifyFileChanged)
                    }

                    results.push(entry);
                //    console.log("File: ", file, entry)
                    if (!--pending) done(null, results);
                }
            });
        });
    });
}

function traverseAndIndexEdits(dir, indexCb) {

    // The index is keyed by file name, so files sharing a name (model.FBX next to model.glb) compete for one
    // entry. Resolve that the same way on every scan: a format the client loads wins over other runtime formats,
    // which win over source formats; then the alphabetically first format, then file path. (The scan itself
    // finishes in no fixed order.) The index file itself is left out: its own modification time would change the
    // index on every write.
    const CLIENT_FORMATS = ['json', 'glb', 'png', 'r32']; // what the client loads by name
    const SOURCE_FORMATS = ['fbx', 'blend', 'max', 'ma', 'mb', 'psd', 'xcf', 'kra'];
    function rank(res) {
        const format = String(res[1]).toLowerCase();
        if (CLIENT_FORMATS.indexOf(format) !== -1) return 0;
        return SOURCE_FORMATS.indexOf(format) === -1 ? 1 : 2;
    }

    const where = (res) => String(res.file);
    function better(res, prev) {
        if (rank(res) !== rank(prev)) return rank(res) < rank(prev);
        if (String(res[1]) !== String(prev[1])) return String(res[1]) < String(prev[1]);
        return where(res) < where(prev);
    }

    function traverseCB(err, results) {

        const chosen = {};
        for (let i = 0; i < results.length; i++) {
            let res = results[i];
            if (res[0] === 'index' && res[1] === 'json' && res[3] === 'data' && res[4] === 'json') continue;
            let prev = chosen[res[0]];
            if (!prev || better(res, prev)) {
                chosen[res[0]] = res;
            }
        }
        for (let key of Object.keys(chosen).sort()) {
            let res = chosen[key];
            addIndexEntry(res[2], res[3], res[4], res[0], res[1], false, true, res.mtime);
        }
        indexCb(getEditIndex());
    }

    getAllEditFiles(dir, traverseCB);
}

let reIndexTO = null;

function indexReloadedCb(e) {
    console.log("indexReloadedCb", Object.keys(e).length);
}

function handleDirChange(e, filename) {
//    console.log("Notify Change", e);
    if (e === 'change') {
        return;
    }
    // Writing terrain streaming files (left out of the index) does not change the index.
    if (filename && /\.(chunks|tiles)([\\/]|$)/.test(String(filename))) {
        return;
    }
    clearTimeout(reIndexTO);
    reIndexTO = setTimeout(function() {
        loadEditIndex(indexReloadedCb);
    }, 1000)
}

function loadEditIndex(cb) {
    rootPath = server.resolvePath('./')
    console.log("Root Path ", rootPath+"/"+editsFolder)

    let watching = false;

    let indexCb = function(data) {
    //    console.log("indexCb:", data);
        let writeCB = function(res) {
            if (res !== null) {
                console.log("writeFile error:", res);
            } else {
                setEditIndex(edit_index);
                cb(edit_index);

                if (watching === false) {
                    watching = true;
                    server.watch(rootPath+"/"+editsFolder, { recursive: true }, handleDirChange)
                }

            }
        }

        edit_index = data;
        server.writeFile(rootPath+"/"+editsFolder+"/json/index.json", JSON.stringify(data), writeCB)
    }

    setEditIndex({});
    traverseAndIndexEdits(rootPath+"/"+editsFolder, indexCb)
 //   indexCb(getEditIndex)
}

function fileFromMessage(message) {
    return rootPath+"/"+editsFolder+"/"+message.path+message.root+"/"+message.folder+"/"+message.id+"."+message.format;
}

class FileProcessor {
    constructor() {

    }

    initContentData(srvr, onIndexCB) {
        server = srvr
        loadEditIndex(onIndexCB)
    }

    writeDataToFile(message) {
        let data = message.data;
        if (message.format === 'buffer') {

        }

        let deleted = false;
        if (data['DELETED'] === true) {
            deleted = true;
        }
        let file = fileFromMessage(message)
        console.log("PATH FILE: ", message.path,  file);
        let timestamp = addIndexEntry(message.path, message.root, message.folder, message.id, message.format, deleted);
        message.timestamp = timestamp;

        let writeCB = function(res) {
            if (res !== null) {
                console.log("writeFile error:", res);
            } else {
                if (deleted === false) {
                    updateEditWriteIndex(message, deleted);
                }
            }
        }
        console.log("writeDataToFile", message.id, file);

        let path = rootPath+"/"+editsFolder+"/"+message.path  //  +message.root+"/"+message.folder;
        try {
            if (!server.existsSync(path)) {
                console.log("Make dir for path: ", path)
                server.mkdirSync(path);
            }
            path += message.root+"/"
            if (!server.existsSync(path)) {
                console.log("Make dir for path: ", path)
                server.mkdirSync(path);
            }
            path += message.folder
            if (!server.existsSync(path)) {
                console.log("Make dir for path: ", path)
                server.mkdirSync(path);
            }

        } catch (err) {
            console.error(err);
        }

        server.writeFile(file, data, writeCB)

    }

    readDataFromFile(message, callback) {
        let file = fileFromMessage(message)

        //	console.log("Read File: ",file, indexEntry, message)

        let dataCb = function(error, data) {
            if (error) {
                console.log("Data Read Error: ", message.id, file, error);
            } else {
                let value = JSON.parse(data);
                //	console.log("File Loaded", message.id, file);
                //	console.log(value);
                callback(value)
            }
        }
        //	console.log("readDataFromFile", message.id, file);
        server.readFile(file, dataCb)
    }


};

export {FileProcessor}