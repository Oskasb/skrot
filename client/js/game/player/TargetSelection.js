import {Vector3} from "../../../../libs/three/Three.Core.js";
import {ENUMS} from "../../application/ENUMS.js";
import {getCameraControls} from "../../application/utils/GameUtils.js";
import {addPrerenderCallback} from "../../application/utils/FrameCallbacks.js";
import {DomMarkers, add, addStylesheet} from "../../application/ui/dom/DomMarkers.js";
import {getCamera} from "../../3d/three/ThreeContext.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {activePieces} from "../pieces/ActivePieces.js";

// The target the player has selected: while their piece has INPUT_TARGET_SELECT on, one other vehicle, with a yellow
// crosshair around it. Turned on, it takes what is nearest to the middle of the view: an aircraft in the air wherever it
// is, else a vehicle on the ground or a ship the player looks at. When the target is gone it takes the next aircraft in
// the air, if there is one; until then it keeps looking.

const TARGET_INPUT = 'INPUT_TARGET_SELECT';
const RANGE = 20000;            // m
const IN_THE_AIR = 30;          // m over the ground or the sea
const LOOKED_AT = Math.PI / 12; // from the middle of the view, for what is not in the air

const ahead = new Vector3();
const toPiece = new Vector3();

let selected = null;

/** The ControllablePiece that is selected, or null. */
function getSelectedTarget() {
    return selected;
}

/** Another vehicle that is in the world and whole. Missiles and bombs have no controls of their own. */
function canBeTarget(piece, own) {
    return piece !== own && !piece.closed && !piece.isWreck && !!piece.assetInstance && !piece.json['character']
        && piece.json['ui'].length > 0 && activePieces.includes(piece);
}

function isInTheAir(piece) {
    const position = piece.getPos();
    return piece.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WHEELS) !== 1
        && position.y - Math.max(0, terrainAt(position)) > IN_THE_AIR;
}

function findTarget(own, onGroundToo) {
    const camera = getCamera();
    camera.getWorldDirection(ahead);
    let best = null;
    let bestAngle = Infinity;
    for (const piece of activePieces) {
        if (!canBeTarget(piece, own)) continue;
        toPiece.subVectors(piece.getPos(), camera.position);
        if (toPiece.length() > RANGE) continue;
        let angle = toPiece.angleTo(ahead);
        if (!isInTheAir(piece)) {
            if (!onGroundToo || angle > LOOKED_AT) continue;
            angle += Math.PI; // after all that fly
        }
        if (angle >= bestAngle) continue;
        best = piece;
        bestAngle = angle;
    }
    return best;
}

class TargetSelection {
    constructor(player) {
        let wasOn = false;
        let size = 0;
        let markers = null;

        function showMarker(own) {
            if (!markers) {
                addStylesheet();
                markers = new DomMarkers(add(document.body, 'div', 'story'));
            }
            if (!selected || getCameraControls().isScripted()) return markers.setMarkers([]);
            const body = selected.getAmmoBody();
            if (!size && body) size = AmmoAPI.getBodyWidth(body);
            markers.setMarkers([{key: selected, symbol: 'TARGET', label: selected.getLabel(), position: selected.getPos(), rise: 0,
                size: size || 1, distance: selected.getPos().distanceTo(own.getPos()), onClick: null, selected: true}]);
        }

        function update() {
            const own = player.call.getPlayerControllable();
            const isOn = !!own && !own.closed && !!own.assetInstance && !!own.inputs[TARGET_INPUT] && own.getInputState(TARGET_INPUT) > 0.5;
            const before = selected;
            if (!isOn) selected = null;
            else if (!selected || !canBeTarget(selected, own)) selected = findTarget(own, !wasOn);
            if (selected !== before) size = 0;
            wasOn = isOn;
            if (markers || selected) showMarker(own);
        }

        addPrerenderCallback(update);
    }
}

export {TargetSelection, getSelectedTarget};
