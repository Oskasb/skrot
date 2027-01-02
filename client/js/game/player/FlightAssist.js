import {jsonAsset} from "../../application/utils/AssetUtils.js";

// The numbers of the flight modes, the hunt and the choice of targets: game:FlightAssist, flight_assist.json. They are
// asked for every frame, so that a change to the document is in the game at once.

let assist = null;

function loadFlightAssist() {
    jsonAsset('flight_assist', (json) => { assist = json; });
}

/** The document, or null while it loads. */
function flightAssist() {
    return assist;
}

export {loadFlightAssist, flightAssist};
