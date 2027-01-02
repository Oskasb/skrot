/** Whether a piece is something to fly: of all that can be driven only aircraft have a landing gear to work. */
function isAircraft(piece) {
    return !!(piece && piece.inputs && piece.inputs['INPUT_GEAR']);
}

export {isAircraft};
