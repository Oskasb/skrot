// The area the player is in, for whatever shows it. game/world/areas/AreaSystem.js sets it.

let current = null;
const callbacks = [];

/** {id, label, kind: 'site' | 'terrain', type}, or null outside every named area. */
function getCurrentArea() {
    return current;
}

function setCurrentArea(area) {
    if (area === current) return;
    current = area;
    for (const callback of callbacks) callback(area);
}

/** callback(area) when the player has moved to another area (null: left them all). */
function onAreaChange(callback) {
    callbacks.push(callback);
}

export { getCurrentArea, setCurrentArea, onAreaChange };
