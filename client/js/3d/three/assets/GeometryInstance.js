import {poolFetch, poolReturn} from "../../../application/utils/PoolUtils.js";
import {loadAsset, loadAssetMaterial} from "../../../application/utils/AssetUtils.js";
import {DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4} from "three";
import {BufferCapacity} from "../BufferCapacity.js";
import {addToScene} from "../ThreeContext.js";
import {addPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

// Copies of a geometry drawn with a material as one InstancedMesh (tracers, debug boxes). The instances in use are kept
// together at the start of the buffer, so only they are drawn; the buffer is as large as they need.

const MIN_INSTANCES = 32;
const NO_SIZE = new Matrix4().makeScale(0, 0, 0); // of an instance that has no place yet

const sets = {};        // material name -> geometry name -> InstanceSet
const materials = {};   // name -> Promise<material>
const geometries = {};  // name -> Promise<geometry>

function loadMaterial(name) {
    materials[name] ??= new Promise((resolve) => loadAssetMaterial(name, (settings) => resolve(settings.material)));
    return materials[name];
}

function loadGeometry(name) {
    geometries[name] ??= new Promise((resolve) => loadAsset(name, 'glb', (geo) => resolve(geo.scene.children[0].geometry)));
    return geometries[name];
}

class InstanceSet {
    constructor(geometryName, materialName) {
        this.mesh = null;
        this.size = new BufferCapacity(MIN_INSTANCES);
        this.instances = []; // { index } at their places in the buffer
        this.ready = Promise.all([loadGeometry(geometryName), loadMaterial(materialName)]).then(([geometry, material]) => {
            this.mesh = new InstancedMesh(geometry, material, this.size.capacity);
            this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
            this.mesh.frustumCulled = false;
            this.mesh.count = 0;
            addToScene(this.mesh);
            addPrerenderCallback(() => this.fitTo(this.instances.length));
        });
    }

    fitTo(needed) {
        const capacity = this.size.fit(needed, performance.now() / 1000);
        if (capacity === this.size.capacity) return;
        const old = this.mesh.instanceMatrix;
        const array = new Float32Array(capacity * 16);
        array.set(old.array.subarray(0, this.instances.length * 16));
        this.mesh.instanceMatrix = new InstancedBufferAttribute(array, 16);
        this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        old.dispose();
        this.size.set(capacity);
    }

    add(info) {
        this.fitTo(this.instances.length + 1);
        info.index = this.instances.length;
        this.mesh.setMatrixAt(info.index, NO_SIZE);
        this.instances.push(info);
        this.mesh.count = this.instances.length;
    }

    /** The last instance takes the place of the one that goes. */
    remove(info) {
        const last = this.instances.pop();
        if (last !== info) {
            const array = this.mesh.instanceMatrix.array;
            array.copyWithin(info.index * 16, last.index * 16, last.index * 16 + 16);
            last.index = info.index;
            this.instances[last.index] = last;
        }
        info.index = null;
        this.mesh.count = this.instances.length;
    }
}

function instanceSet(geometryName, materialName) {
    sets[materialName] ??= {};
    sets[materialName][geometryName] ??= new InstanceSet(geometryName, materialName);
    return sets[materialName][geometryName];
}

class GeometryInstance {
    constructor() {

        const geoIns = this;
        const info = {index:null};
        let set = null;
        let pending = null; // a transform given before the instance is in its set
        let use = 0;        // counts its owners: it is pooled

        function instantiateGeo(geometryName, materialName) {
            const thisUse = ++use;
            set = instanceSet(geometryName, materialName);
            if (set.mesh !== null) {
                set.add(info);
                return;
            }
            set.ready.then(function() {
                if (thisUse !== use) return; // closed while it loaded
                set.add(info);
                if (pending !== null) set.mesh.setMatrixAt(info.index, pending);
            });
        }

        function applyTrxObj(obj3d) {
            obj3d.updateMatrix();
            if (info.index !== null) {
                set.mesh.setMatrixAt(info.index, obj3d.matrix);
            } else if (set !== null) {
                pending = (pending || obj3d.matrix.clone()).copy(obj3d.matrix);
            }
        }

        function closeGeoInstance() {
            use++;
            if (info.index !== null) set.remove(info);
            set = null;
            pending = null;
            poolReturn(geoIns);
        }

        this.call = {
            instantiateGeo:instantiateGeo,
            applyTrxObj:applyTrxObj,
            closeGeoInstance:closeGeoInstance
        }

    }

}

function createGeometryInstance(geometryName, materialName) {
    let geoInstance = poolFetch('GeometryInstance');
    geoInstance.call.instantiateGeo(geometryName, materialName)
    return geoInstance;
}

export { GeometryInstance,
    createGeometryInstance
}
