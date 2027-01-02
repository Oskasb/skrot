import {Box3, Matrix4, Vector3} from "../../../../libs/three/Three.Core.js";

// The middle and size of a piece as it is drawn. Its position is the centre of its mass, which for an aircraft is
// some metres from there.

const extents = new WeakMap(); // piece -> {centre: in its own axes, size: m across, the larger of length and width}
const box = new Box3();
const part = new Box3();
const toPiece = new Matrix4();
const partToPiece = new Matrix4();

function measure(piece) {
    const root = piece.getObj3d();
    root.updateWorldMatrix(true, true);
    toPiece.copy(root.matrixWorld).invert();
    box.makeEmpty();
    root.traverse((obj) => {
        if (!obj.isMesh || !obj.visible || !obj.geometry || !obj.geometry.getAttribute('position')) return;
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        box.union(part.copy(obj.geometry.boundingBox).applyMatrix4(partToPiece.multiplyMatrices(toPiece, obj.matrixWorld)));
    });
    if (box.isEmpty()) return null; // its model has not loaded
    return {
        centre: box.getCenter(new Vector3()),
        size: Math.max(box.max.x - box.min.x, box.max.z - box.min.z)
    };
}

function extentOf(piece) {
    let extent = extents.get(piece);
    if (!extent) {
        extent = measure(piece);
        if (extent) extents.set(piece, extent);
    }
    return extent;
}

/** out: the middle of what is drawn of the piece, in the world. */
function pieceCentre(piece, out) {
    const extent = extentOf(piece);
    if (!extent) return out.copy(piece.getPos());
    const root = piece.getObj3d();
    return out.copy(extent.centre).multiply(root.scale).applyQuaternion(root.quaternion).add(root.position);
}

/** Metres across; 0 before its model has loaded. */
function pieceSize(piece) {
    const extent = extentOf(piece);
    return extent ? extent.size * piece.getObj3d().scale.x : 0;
}

export {pieceCentre, pieceSize};
