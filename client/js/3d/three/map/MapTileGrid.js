// Which tiles of a map image (world:Terrain mapTiles) a map view needs, and where they lie. Pure (no three, no DOM).
// A layer: { origin: [x, z], extent (m), tiles: { size, levels, width, height } }; level 0 has the full resolution.
// A view: { x, z: its centre (m), scale: pixels per metre, width, height: pixels }.

/** The level whose pixels come closest to one per screen pixel. */
function tileLevel(layer, scale) {
    const level = Math.round(Math.log2(layer.tiles.width / Math.max(1, layer.extent * scale)));
    return Math.max(0, Math.min(layer.tiles.levels - 1, level));
}

/** The tiles of a level in view: [{ tx, ty, width, height (texels), rect: [left, top, right, bottom] (view pixels) }]. */
function tilesInView(layer, level, view) {
    const { size, width, height } = layer.tiles;
    const levelW = Math.ceil(width / 2 ** level), levelH = Math.ceil(height / 2 ** level);
    const pxX = layer.extent * view.scale / levelW, pxY = layer.extent * view.scale / levelH; // view pixels per texel
    const left = view.width * 0.5 + (layer.origin[0] - view.x) * view.scale;
    const top = view.height * 0.5 + (layer.origin[1] - view.z) * view.scale;
    // Shared edges come from the same expression, so neighbours meet without a gap.
    const edgeX = (tx) => left + Math.min(levelW, tx * size) * pxX;
    const edgeY = (ty) => top + Math.min(levelH, ty * size) * pxY;
    const first = (start, px) => Math.max(0, Math.floor(-start / (size * px)));
    const last = (start, px, span, texels) => Math.min(Math.ceil(texels / size) - 1, Math.ceil((span - start) / (size * px)) - 1);

    const list = [];
    for (let ty = first(top, pxY); ty <= last(top, pxY, view.height, levelH); ty++) {
        for (let tx = first(left, pxX); tx <= last(left, pxX, view.width, levelW); tx++) {
            list.push({
                tx, ty,
                width: Math.min(size, levelW - tx * size),
                height: Math.min(size, levelH - ty * size),
                rect: [edgeX(tx), edgeY(ty), edgeX(tx + 1), edgeY(ty + 1)]
            });
        }
    }
    return list;
}

/** The world positions of the grid lines between min and max, and the spacing (m) at a zoom: /10 per decade above 10. */
function gridSpacingAt(zoom, spacing) {
    for (let limit = 10; zoom > limit && limit <= 10000; limit *= 10) spacing *= 0.1;
    return spacing;
}

function gridLines(min, max, spacing) {
    const lines = [];
    for (let i = Math.ceil(min / spacing); i * spacing <= max; i++) lines.push(i * spacing);
    return lines;
}

export { tileLevel, tilesInView, gridSpacingAt, gridLines };
