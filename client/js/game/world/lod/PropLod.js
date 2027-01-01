// Which version of a prop to draw. A prop's document can hold simpler versions, the finest first:
//
//   lods: [{screen_size, shapes: [{batched, pos, rot, scale}]}]
//
// A version takes over while the prop is smaller than its screen_size: the prop's size (its box's diagonal) as a part of
// the view's height, so a narrower view (zoom) brings the detail back. Level 0 is the prop itself, level n is lods[n-1].
// The game (SiteBuilding, BuildingStructure) and the props tool both decide here.

const HYSTERESIS = 1.1; // how much larger than screen_size a prop must be to get its finer version back

/** A size (m) at a distance (m) as a part of the view's height; fov: vertical, in degrees. */
function screenSize(size, distance, fov) {
    return size / (Math.max(distance, 0.01) * 2 * Math.tan(fov * Math.PI / 360));
}

/** The distance at which a size takes that part of the view's height. */
function distanceForScreenSize(size, part, fov) {
    return size / (part * 2 * Math.tan(fov * Math.PI / 360));
}

/** The level to draw at a size on screen; current: the level drawn now. */
function lodLevelFor(lods, onScreen, current = 0) {
    if (!lods) return 0;
    let level = 0;
    while (level < lods.length) {
        const limit = lods[level].screen_size * (level < current ? HYSTERESIS : 1);
        if (onScreen >= limit) break;
        level++;
    }
    return level;
}

export { screenSize, distanceForScreenSize, lodLevelFor };
