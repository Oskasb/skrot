import {ENUMS} from "../../application/ENUMS.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";

/** Whether a piece is off its wheels and more than so many metres over the ground or the sea. */
function isHigherThan(piece, metres) {
    const position = piece.getPos();
    return piece.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WHEELS) !== 1
        && position.y - Math.max(0, terrainAt(position)) > metres;
}

export {isHigherThan};
