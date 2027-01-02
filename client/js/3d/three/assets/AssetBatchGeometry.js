import {MATH} from "../../../application/MATH.js";
import {jsonAsset, loadAssetMaterial, loadModelGeometry} from "../../../application/utils/AssetUtils.js";
import {GroupedBatchedMesh} from "./GroupedBatchedMesh.js";
import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {BufferCapacity} from "../BufferCapacity.js";
import {Matrix4} from "../../../../../libs/three/math/Matrix4.js";
import {addToScene, removeFromScene} from "../ThreeContext.js";
import {addPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

const MIN_INSTANCES = 256;
const tempMatrix = new Matrix4();

// Geometries of one material drawn as a BatchedMesh. Its instance buffers are as large as the instances in use need: the
// whole matrix texture goes to the GPU when any instance moves. A batch whose count rises in bursts (flying into a city)
// says how many it usually has (usual_instances): it starts with room for those, and never has less.

class AssetBatchGeometry {
    constructor(fileName) {

        let ready = false;
        let json = null;
        let batchGeo = this;
        let subscribers = [];

        let batchGeometries = {}
        let batchMaterial = null;
        let batchedMesh = null;
        let size = null;            // BufferCapacity of the mesh's instances
        let instances = new Map();  // id in the mesh -> BatchInstance

        let geoIdMap = {};

        function sendToSubscribers() {
            MATH.callAll(subscribers, batchGeo)
            ready = true;
        }

        function subscribe(cb) {
            subscribers.push(cb);
            if (ready === true) {
                cb(batchGeo);
            }
        }


        function cleanup() {
            if (batchedMesh !== null) {
                removeFromScene(batchedMesh);
                if (batchedMesh.dispose ) {
                    batchedMesh.dispose();
                }
            }
        }


        function batchDataLoaded() {
            console.log("batchDataLoaded", batchGeometries, batchMaterial, batchGeo, json)

            cleanup();
            let indexCount = 0;
            let vertexCount = 0;

            let geos = [];

            for (let key in batchGeometries) {
                let geo = batchGeometries[key].call.getGeometry();

                let geoIndexCount = geo.index.count;
              //  if (geoIndexCount > indexCount) {
                    indexCount += geoIndexCount;
              //  }
                let geoVCount = geo.getAttribute( 'position' ).count;
                console.log("geoVCount: ", geoIndexCount, geoVCount);
              //  if (geoVCount > vertexCount) {
                    vertexCount += geoVCount;
              //  }
                geos.push(geo);

            }
            console.log("Geo: ", vertexCount, indexCount);
            size = new BufferCapacity(json['usual_instances'] || MIN_INSTANCES);
            instances = new Map();
            batchedMesh = new GroupedBatchedMesh(size.capacity, vertexCount, indexCount, batchMaterial);
            batchedMesh.frustumCulled = false;

            for (let key in batchGeometries) {
                let geo = batchGeometries[key].call.getGeometry();
                let geoId = batchedMesh.addGeometry(geo, geo.getAttribute( 'position' ).count, geo.index.count)
                geoIdMap[key] = geoId;
            }
        //    batchedMesh.optimize()
            addToScene(batchedMesh);
            addPrerenderCallback(fitInstances);
            sendToSubscribers()
        }


        function setJson(jsn) {
            json = jsn;
            let geometries = json['geometries'];
            let material = json['material'];

            function materialLoaded(matSettings) {
                batchMaterial = matSettings.material;
                let loadQueue = [];

                for (let i = 0; i < geometries.length; i++) {
                    loadQueue.push(geometries[i]);
                }

                for (let i = 0; i < geometries.length; i++) {
                    let geoName = geometries[i]

                    function geoLoaded(geo) {
                        let fileName = geo.call.getFileName()
                        batchGeometries[fileName] = geo;
                        MATH.splice(loadQueue, fileName);

                        if (loadQueue.length === 0) {
                            batchDataLoaded();
                        }

                    }

                    loadModelGeometry(geoName, geoLoaded)

                }

            }

            loadAssetMaterial(material, materialLoaded)

        }

        /** Gives the mesh the instance capacity that `needed` instances ask for now. */
        function fitTo(needed) {
            const capacity = size.fit(needed, performance.now() / 1000);
            if (capacity === size.capacity) return;
            if (capacity < size.capacity) packInstances(capacity);
            batchedMesh.setInstanceCount(capacity);
            size.set(capacity);
        }

        function fitInstances() {
            fitTo(instances.size);
        }

        /** Moves the instances with ids from `limit` on to free ones below it, so that the mesh can shrink. */
        function packInstances(limit) {
            for (const [id, instance] of [...instances]) {
                if (id < limit) continue;
                const packedId = batchedMesh.addInstance(batchedMesh.getGeometryIdAt(id)); // takes the lowest free id
                batchedMesh.getMatrixAt(id, tempMatrix);
                batchedMesh.setMatrixAt(packedId, tempMatrix);
                batchedMesh.deleteInstance(id);
                instances.delete(id);
                instances.set(packedId, instance);
                instance.call.activateInstance(packedId, batchedMesh);
            }
        }

        function activateBatchInstance(geoName) {
            fitTo(instances.size + 1);
            let id = batchedMesh.addInstance(geoIdMap[geoName])
            let bInstance = poolFetch('BatchInstance')
            bInstance.call.activateInstance(id, batchedMesh)
            instances.set(id, bInstance);
            return bInstance;
        }

        function deactivateBatchInstance(batchInstance) {
            // One from before a hot reload went with its mesh.
            if (batchInstance.call.getMesh() === batchedMesh) {
                const id = batchInstance.call.getId();
                batchedMesh.deleteInstance(id);
                instances.delete(id);
            }
            poolReturn(batchInstance);
        }

        function getTriangleCount(geoName) {
            return batchedMesh.getGeometryRangeAt(geoIdMap[geoName]).count / 3;
        }

        this.call = {
            getTriangleCount:getTriangleCount,
            getInstanceCount: function() { return instances.size; },
            getBatchedMesh: function() { return batchedMesh; }, // recreated on hot reload: read it each time
            subscribe:subscribe,
            activateBatchInstance:activateBatchInstance,
            deactivateBatchInstance:deactivateBatchInstance
        }

        jsonAsset(fileName, setJson)

    }

}

export { AssetBatchGeometry }