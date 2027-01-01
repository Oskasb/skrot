// What the running game is made of, for code below the startup code (Client.js) that needs to reach it: set once at the
// start, read from anywhere. Importing Client.js for these would make everything depend on everything.
let gameWorld;
let gamePlayer;
let cameraControls;
let gameReset = null;

function setGameWorld(world) {
    gameWorld = world;
}

function getGameWorld() {
    return gameWorld;
}

function setGamePlayer(player) {
    gamePlayer = player;
}

function getGamePlayer() {
    return gamePlayer;
}

function setCameraControls(controls) {
    cameraControls = controls;
}

function getCameraControls() {
    return cameraControls;
}

/** reset: the function behind resetGame. */
function setGameReset(reset) {
    gameReset = reset;
}

/** Back to the scenario selection (see Client.js). False when that is not possible now. */
function resetGame() {
    return gameReset ? gameReset() : false;
}

export {
    setGameWorld,
    getGameWorld,
    setGamePlayer,
    getGamePlayer,
    setCameraControls,
    getCameraControls,
    setGameReset,
    resetGame
}
