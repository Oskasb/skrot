import {ENUMS} from "../../application/ENUMS.js";
import {evt} from "../../application/event/evt.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";
import {HuntView} from "./HuntView.js";

// The mode an aircraft is flown in, chosen in the row of buttons above its stick (Selections APPLY_FLIGHT_MODE). A mode
// sets the inputs below when it is chosen; each of them can still be changed on its own.

const MODES = {
    MODE_LANDING: {INPUT_GEAR: 1, INPUT_SIGHT: 0, INPUT_TARGET_SELECT: 0},
    MODE_CRUISE: {INPUT_SIGHT: 0, INPUT_TARGET_SELECT: 0},
    MODE_HUNT: {INPUT_SIGHT: 1, INPUT_TARGET_SELECT: 1},    // and the view closes in on the target (HuntView)
    MODE_DOGFIGHT: {INPUT_SIGHT: 1, INPUT_TARGET_SELECT: 1} // the same with the whole view
};
const GEAR_UP_ABOVE = 15; // m over the ground: leaving the landing mode lower than that keeps the wheels down

function isFlying(piece) {
    const position = piece.getPos();
    return piece.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WHEELS) !== 1
        && position.y - Math.max(0, terrainAt(position)) > GEAR_UP_ABOVE;
}

function setMode(piece, mode) {
    const before = piece.flightMode;
    if (before === mode) return;
    piece.flightMode = mode;
    // Its buttons open again with this mode: after a scene of a story, or when the player gets back in.
    for (const id in piece.ui) piece.ui[id].call.preselect(mode);
    if (!before) return; // the mode it starts with: its inputs are as the scenario wants them
    const inputs = Object.assign({}, MODES[mode]);
    if (before === 'MODE_LANDING' && isFlying(piece)) inputs.INPUT_GEAR = 0;
    for (const id in inputs) {
        if (piece.inputs[id]) piece.restInput(id, inputs[id]);
    }
}

class FlightModes {
    constructor(player) {
        evt.on(ENUMS.Event.FLIGHT_MODE_SELECTION, ({select}) => {
            const piece = player.call.getPlayerControllable();
            if (piece && piece.assetInstance && MODES[select]) setMode(piece, select);
        });
        new HuntView(player);
    }
}

export {FlightModes};
