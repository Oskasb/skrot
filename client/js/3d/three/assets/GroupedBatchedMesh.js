import {BatchedMesh} from "three";

// A BatchedMesh that draws its instances one geometry after the other. WebGPU has no multi draw: three.js issues a draw
// call for every run of neighbouring instances with the same geometry, and instances in the order they were added mix
// them, so nearly every instance cost a call of its own. Grouped it is one call for each geometry in use.
//
// The order changes only when an instance is added, removed or shown: no sorting or culling per frame.
class GroupedBatchedMesh extends BatchedMesh {
    constructor(...args) {
        super(...args);
        this.sortObjects = false;
        this.perObjectFrustumCulled = false;
    }

    /** three.js copies the instances into new textures but leaves it to the next change of an instance to upload them. */
    setInstanceCount(count) {
        super.setInstanceCount(count);
        this._matricesTexture.needsUpdate = true;
        if (this._colorsTexture) this._colorsTexture.needsUpdate = true;
        this._visibilityChanged = true; // writes and uploads the draw order
    }

    _updateDrawParameters(camera, geometry, material, drawFormat = 'multiDraw', indirectTexture = this._indirectTexture) {
        const changed = this._visibilityChanged;
        super._updateDrawParameters(camera, geometry, material, drawFormat, indirectTexture);
        if (!changed || drawFormat !== 'merged') return;

        const ranges = this._geometryInfo;
        const scale = this._multiDrawBytesPerElement * (material.wireframe ? 2 : 1);
        const firsts = new Uint32Array(ranges.length + 1); // where each geometry's instances start in the order
        const isDrawn = (info) => info.active && info.visible;
        for (const info of this._instanceInfo) if (isDrawn(info)) firsts[info.geometryIndex + 1]++;

        let calls = 0;
        for (let id = 0; id < ranges.length; id++) {
            const count = firsts[id + 1];
            firsts[id + 1] += firsts[id];
            if (count === 0) continue;
            this._mergedDrawStarts[calls] = ranges[id].start * scale;
            this._mergedDrawCounts[calls] = ranges[id].count * (material.wireframe ? 2 : 1);
            this._mergedDrawInstanceCounts[calls] = count;
            calls++;
        }
        this._mergedDrawCount = calls;

        const order = indirectTexture.image.data;
        this._instanceInfo.forEach((info, id) => {
            if (isDrawn(info)) order[firsts[info.geometryIndex]++] = id;
        });
        indirectTexture.needsUpdate = true;
    }
}

export { GroupedBatchedMesh };
