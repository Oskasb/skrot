import {Object3D, Vector3} from "../../../../libs/three/Three.Core.js";
import {toTerrainLocal} from "../../3d/three/terrain/TerrainInstances.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {CHUNK_SIZE} from "../../3d/three/terrain/TerrainChunks.js";
import {addDetailListener, datasetSpacing} from "../../3d/three/terrain/TerrainStreaming.js";
import {bodyTransformToObj3d} from "../../application/utils/PhysicsUtils.js";
import {activePieces} from "./ActivePieces.js";

// The ground under a piece can change once, when its height detail arrives (TerrainStreaming): metres up or down. What
// stands on it keeps its height above it; what flies is only moved if the new ground would be over it.

const STANDS_WITHIN = 8; // m between the ground and the origin of a piece standing on it (a B-52: 5 m)

const local = new Vector3();
const transform = new Object3D();
const velocity = new Vector3();
const over = [];         // pieces over the chunk that is about to change: {piece, ground}

function isOver(piece, d, cx, cz) {
    if (toTerrainLocal(piece.getPos(), local) !== d) return false;
    const side = CHUNK_SIZE * datasetSpacing(d);
    return Math.floor(local.x / side) === cx && Math.floor(local.z / side) === cz;
}

function beforeDetail(d, cx, cz) {
    over.length = 0;
    for (const piece of activePieces) {
        const obj3d = piece.getObj3d();
        if (obj3d.userData.attachedToPoint || !obj3d.userData.body || (piece.assetInstance.seated)) continue;
        if (isOver(piece, d, cx, cz)) over.push({ piece, ground: terrainAt(piece.getPos()) });
    }
}

function afterDetail() {
    for (const { piece, ground } of over) {
        const pos = piece.getPos();
        const rise = terrainAt(pos) - ground;
        const height = pos.y - ground;
        if (height < -1 || (height > STANDS_WITHIN && rise < height)) continue; // under the ground already, or clear of it
        movePiece(piece, rise);
    }
    over.length = 0;
}

function movePiece(piece, rise) {
    const instance = piece.assetInstance;
    const obj3d = piece.getObj3d();
    if (piece.json['character']) {
        velocity.copy(instance.body.velocity);
        local.copy(obj3d.position);
        local.y += rise;
        instance.body.setFeet(local);
        instance.body.setVelocity(velocity);
        obj3d.position.copy(local);
        return;
    }
    const body = obj3d.userData.body;
    bodyTransformToObj3d(body, transform);
    transform.position.y += rise;
    AmmoAPI.setBodyTransform(body, transform.position, transform.quaternion);
    body.activate(true);
    obj3d.position.y += rise;
}

/** Pieces follow the ground when its detail arrives (once). */
function keepPiecesOnGround() {
    addDetailListener(afterDetail, beforeDetail);
}

export { keepPiecesOnGround };
