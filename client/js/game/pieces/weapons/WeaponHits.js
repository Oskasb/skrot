// Who wants to know that a weapon hit a body, or that something exploded: bullets (ActiveBullet) and missiles
// (MissileImpact) report here.

const listeners = new Map(); // body pointer -> function(momentum, position)

/** listener(momentum in kg m/s, position), until stopWatchingHits. */
function watchHits(ptr, listener) {
    listeners.set(ptr, listener);
}

function stopWatchingHits(ptr) {
    listeners.delete(ptr);
}

function reportHit(ptr, momentum, position) {
    const listener = listeners.get(ptr);
    if (listener) listener(momentum, position);
}

const blastListeners = new Set();

/** listener(position, {radius, impulse}) for every explosion with a blast, until stopWatchingBlasts. */
function watchBlasts(listener) {
    blastListeners.add(listener);
}

function stopWatchingBlasts(listener) {
    blastListeners.delete(listener);
}

function reportBlast(position, blast) {
    for (const listener of [...blastListeners]) listener(position, blast);
}

export {watchBlasts, stopWatchingBlasts, reportBlast, watchHits, stopWatchingHits, reportHit};
