// Every loaded ControllablePiece in the world (vehicles, characters, missiles), added and removed by the piece itself.

const activePieces = [];

/** The first one of a game:Piece that is there and not closed, or null. */
function findPiece(pieceId) {
    return activePieces.find((piece) => piece.pieceId === pieceId && !piece.closed && piece.assetInstance) || null;
}

export {activePieces, findPiece}
