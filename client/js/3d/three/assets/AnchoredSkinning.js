import {Matrix4} from "../../../../../libs/three/math/Matrix4.js";
import {Vector3} from "../../../../../libs/three/math/Vector3.js";

// Skinning without precision loss far from the world origin.
//
// Stock three.js uploads bone matrices in absolute world space as 32-bit floats and cancels the mesh's own world
// position on the GPU (bindMatrixInverse), so skinned meshes jitter far out even with renderer.highPrecision. Here both
// matrices are relative to an anchor near the model, and the large positions cancel in 64-bit on the CPU:
//   bone matrix         = T(-anchor) * bone.matrixWorld * boneInverse
//   bindMatrixInverse   = inverse(T(-anchor) * mesh.matrixWorld)
// The anchor only moves when the model has left it by REANCHOR_DISTANCE, always for all meshes of the skeleton at once.

const REANCHOR_DISTANCE = 256;
const tempMatrix = new Matrix4();
const tempPos = new Vector3();

function anchorSkinnedMeshes(skeleton, meshes) {

    const anchor = new Vector3();

    function applyBindMatrixInverse(mesh) {
        const e = tempMatrix.copy(mesh.matrixWorld).elements;
        e[12] -= anchor.x;
        e[13] -= anchor.y;
        e[14] -= anchor.z;
        mesh.bindMatrixInverse.copy(tempMatrix).invert();
    }

    skeleton.update = function() {
        const boneMatrices = this.boneMatrices;
        for (let i = 0; i < this.bones.length; i++) {
            tempMatrix.copy(this.bones[i].matrixWorld);
            const e = tempMatrix.elements;
            e[12] -= anchor.x;
            e[13] -= anchor.y;
            e[14] -= anchor.z;
            tempMatrix.multiply(this.boneInverses[i]).toArray(boneMatrices, i * 16);
        }
        if (this.boneTexture !== null) {
            this.boneTexture.needsUpdate = true;
        }
    };

    for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const proto = Object.getPrototypeOf(mesh);

        mesh.updateMatrixWorld = function(force) {
            proto.updateMatrixWorld.call(this, force);
            tempPos.setFromMatrixPosition(this.matrixWorld);
            if (tempPos.distanceToSquared(anchor) > REANCHOR_DISTANCE * REANCHOR_DISTANCE) {
                anchor.copy(tempPos);
                for (let j = 0; j < meshes.length; j++) {
                    applyBindMatrixInverse(meshes[j]);
                }
            } else {
                applyBindMatrixInverse(this);
            }
        };

        // CPU skinning (raycasts, bounds) multiplies by the absolute bone matrices, so it needs the absolute inverse.
        mesh.applyBoneTransform = function(index, target) {
            this.bindMatrixInverse.copy(this.matrixWorld).invert();
            proto.applyBoneTransform.call(this, index, target);
            applyBindMatrixInverse(this);
            return target;
        };

        applyBindMatrixInverse(mesh);
    }
}

export { anchorSkinnedMeshes }
