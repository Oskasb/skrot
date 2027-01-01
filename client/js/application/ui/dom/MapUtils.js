import {getGroundDataArray, getHeightmapData, getTerrainParams} from "../../../3d/three/terrain/ComputeTerrain.js";


function saveBufferAsPng(buffer, filenmae) {
    let side = Math.sqrt(buffer.length/4)
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    let context = canvas.getContext('2d');
    let imgData = new ImageData(buffer, side, side);
    context.putImageData(imgData, 0, 0);

    //     let png = context.canvas.toDataURL( 'image/png' );
    //     window.open(png);

    let png = canvas.toDataURL( 'image/png' )
    let link = document.createElement('a');
    link.download = filenmae;
    link.href = png;
    link.click();
}

let activeWorker = null;

function generateActiveWorldMap() {

    console.log("generateActiveWorldMap")

    let heightData = getHeightmapData();
    let groundData = getGroundDataArray();
    if (!groundData) {
        // The game streams the ground map in chunks; only the terrain tool (and a world without ground chunks) holds
        // the whole map this generator reads.
        console.warn("generateActiveWorldMap: the whole ground map is not loaded (the game streams it); run it where the terrain loads the whole map");
        return;
    }
    let mapWorker = new Worker("/client/js/application/utils/WorldMapGeneratorWorker.js", { type: "module" });

    let tParams = getTerrainParams();

    let worldLevel =  "20";

    if (activeWorker !== null) {
        activeWorker.terminate();
        activeWorker = null;
    }

    mapWorker.onmessage = function(msg) {
        console.log("Map Worker Msg ", msg)
        if (msg.data === "Loaded") {
            mapWorker.postMessage({worldLevel: worldLevel, minHeight:tParams.minHeight, maxHeight:tParams.maxHeight, heightData:heightData, groundData:groundData})
        } else {
            console.log("Result: ", msg.data);
            let mapData = msg.data.mapData;
            let worldLevel = msg.data.worldLevel;

            saveBufferAsPng(mapData, 'worldmap_w01_'+worldLevel+'.png')

            let groundData = msg.data.groundData;
            saveBufferAsPng(groundData, 'terrainmap_w01_'+worldLevel+'.png')

            activeWorker = mapWorker;
        //    mapWorker.terminate();
        }
    }
}

export { generateActiveWorldMap }