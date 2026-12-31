import {GLTFLoader} from "../../../../libs/jsm/loaders/GLTFLoader.js";
import {FileLoader, ImageBitmapLoader, ImageLoader} from "../../../../libs/three/Three.Core.js";

let path = '../../data/'
if (window.islocal === true) {
//    path = './data/'
}

let loaders = {}
loaders['glb'] = new GLTFLoader().setPath(path);
loaders['png'] = new ImageLoader().setPath(path);
loaders['bitmap'] = new ImageBitmapLoader().setPath(path); // png as ImageBitmap: decoded off the main thread
loaders['r32'] = new FileLoader().setPath(path).setResponseType('arraybuffer'); // raw Float32 grids (terrain heights)

function getLoader(fileType) {
    if (loaders[fileType]) {
        return loaders[fileType];
    } else {
        return null;
    }
}

/** Absolute URL of an asset file (an index url such as assets/images/textures/x.png), as the loaders fetch it. */
function assetFileUrl(indexUrl) {
    return new URL(path + indexUrl, document.baseURI).href;
}

export {
    getLoader,
    assetFileUrl
}