import {ENUMS} from "../../application/ENUMS.js";
import {evt} from "../../application/event/evt.js";
import {isHigherThan} from "../pieces/PieceHeight.js";
import {HuntPilot} from "./HuntPilot.js";
import {HuntView} from "./HuntView.js";
import {flightAssist, loadFlightAssist} from "./FlightAssist.js";

// The mode an aircraft is flown in, chosen in the row of buttons above its stick (Selections APPLY_FLIGHT_MODE). A mode
// sets its inputs in flight_assist.json when it is chosen; each of them can still be changed on its own.


function setMode(piece, mode) {
    const before = piece.flightMode;
    if (before === mode) return;
    piece.flightMode = mode;
    // Its buttons open again with this mode: after a scene of a story, or when the player gets back in.
    for (const id in piece.ui) piece.ui[id].call.preselect(mode);
    const assist = flightAssist();
    if (!before || !assist) return; // the mode it starts with: its inputs are as the scenario wants them
    const inputs = {...assist.modes[mode].inputs};
    if (before === 'MODE_LANDING' && isHigherThan(piece, assist.gear_up_above)) inputs.INPUT_GEAR = 0;
    for (const id in inputs) {
        if (piece.inputs[id]) piece.restInput(id, inputs[id]);
    }
}

class FlightModes {
    constructor(player) {
        evt.on(ENUMS.Event.FLIGHT_MODE_SELECTION, ({select}) => {
            const piece = player.call.getPlayerControllable();
            if (piece && piece.assetInstance) setMode(piece, select);
        });
        loadFlightAssist();
        new HuntView(player);
        new HuntPilot(player);
    }
}

export {FlightModes};
