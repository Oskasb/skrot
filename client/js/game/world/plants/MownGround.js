// Ground that is kept free of plants: the rectangles of the sites ("mown" of a world:Site), in world metres.

const rectangles = new Map(); // site id -> [[x0, z0, x1, z1]]

/** rects: in the frame of the terrain with that origin; none: the site keeps no ground. */
function setMownGround(siteId, rects, origin) {
    if (!rects) rectangles.delete(siteId);
    else rectangles.set(siteId, rects.map(([x0, z0, x1, z1]) => [x0 + origin[0], z0 + origin[1], x1 + origin[0], z1 + origin[1]]));
}

function isMown(x, z) {
    for (const rects of rectangles.values()) {
        for (const [x0, z0, x1, z1] of rects) if (x > x0 && x < x1 && z > z0 && z < z1) return true;
    }
    return false;
}

export {setMownGround, isMown};
