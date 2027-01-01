// Which named area a position is in. Areas overlap (a district in a city, a city in the fields): the smallest one
// around the position counts.

import {outlineBounds, outlineContains, outlineSize} from "../../../application/utils/AreaShape.js";

class AreaFinder {
    constructor() {
        this.areas = new Map(); // key -> {area, outline, bounds, size}, origin added
    }

    /** area: {id, label, kind, type}. outline in the frame that has its zero at origin [x, z]. */
    set(key, area, outline, origin = [0, 0]) {
        if (!area.label || !outline || outline.length < 3) {
            this.areas.delete(key);
            return;
        }
        const placed = outline.map(([x, z]) => [x + origin[0], z + origin[1]]);
        this.areas.set(key, {area, outline: placed, bounds: outlineBounds(placed), size: outlineSize(placed)});
    }

    /** Forgets the areas whose key starts with prefix. */
    clear(prefix) {
        for (const key of this.areas.keys()) if (key.startsWith(prefix)) this.areas.delete(key);
    }

    /** The area at (x, z), or null. */
    at(x, z) {
        let found = null;
        for (const entry of this.areas.values()) {
            const b = entry.bounds;
            if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
            if (found && found.size <= entry.size) continue;
            if (outlineContains(entry.outline, x, z)) found = entry;
        }
        return found ? found.area : null;
    }
}

export { AreaFinder };
