// Outlines on the ground: [[x, z], ...] in metres, at least three corners, the last joined to the first.

/** Whether (x, z) is in the outline. */
function outlineContains(outline, x, z) {
    let inside = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[j];
        if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
    }
    return inside;
}

/** Its size in square metres. */
function outlineSize(outline) {
    let sum = 0;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
        sum += outline[j][0] * outline[i][1] - outline[i][0] * outline[j][1];
    }
    return Math.abs(sum) / 2;
}

function outlineBounds(outline) {
    const xs = outline.map((p) => p[0]), zs = outline.map((p) => p[1]);
    return {minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs)};
}

/** The middle of its bounds: [x, z]. */
function outlineMiddle(outline) {
    const b = outlineBounds(outline);
    return [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2];
}

/** The side (index of its first corner) nearest to a point: {side, distance, point: [x, z] on it}. */
function nearestSide(outline, x, z) {
    let best = null;
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const dx = bx - ax, dz = bz - az;
        const length2 = dx * dx + dz * dz;
        const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2)) : 0;
        const point = [ax + dx * t, az + dz * t];
        const distance = Math.hypot(x - point[0], z - point[1]);
        if (!best || distance < best.distance) best = {side: i, distance, point};
    }
    return best;
}

const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Whether any two of its sides cross. */
function crossesItself(outline) {
    const n = outline.length;
    for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue; // neighbours
            const a = outline[i], b = outline[i + 1], c = outline[j], d = outline[(j + 1) % n];
            if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) return true;
        }
    }
    return false;
}

/** The smallest outline without inward corners around the points. */
function hullAround(points) {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (list) => {
        const out = [];
        for (const p of list) {
            while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
            out.push(p);
        }
        out.pop();
        return out;
    };
    return [...half(sorted), ...half(sorted.reverse())];
}

export { outlineContains, outlineSize, outlineBounds, outlineMiddle, nearestSide, crossesItself, hullAround };
