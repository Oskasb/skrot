import {NoColorSpace, Texture, Vector3} from "../../../../../libs/three/Three.Core.js";
import {StorageArrayTexture} from "../../../../../libs/three/Three.WebGPU.js";

// The map image tiles on the GPU: one array texture, a tile per layer, shared by every map view. Tiles are fetched and
// decoded off the main thread, copied into a free layer a few per frame, and the longest unseen one makes room.

const TILE_SIZE = 512;
const TILE_LAYERS = 48;         // 1 MB each
const MAX_LOADING = 6;
const UPLOADS_PER_FRAME = 2;

class MapTiles {
    constructor(renderer) {
        this.renderer = renderer;
        this.texture = new StorageArrayTexture(TILE_SIZE, TILE_SIZE, TILE_LAYERS);
        this.texture.colorSpace = NoColorSpace; // the image's own values go to the canvas
        this.texture.name = 'map_tiles';
        this.tiles = new Map();     // url -> { layer, loadedAt, usedAt, bitmap, failed }
        this.free = Array.from({ length: TILE_LAYERS }, (_, i) => i);
        this.loading = 0;
        this.tick = 0;
        this.closed = false;
        this.target = new Vector3();
    }

    /** Once per drawn view and frame, before its tiles are asked for. */
    nextFrame() {
        this.tick++;
        let uploads = 0;
        for (const tile of this.tiles.values()) {
            if (uploads === UPLOADS_PER_FRAME) break;
            if (tile.bitmap && this.upload(tile)) uploads++;
        }
    }

    /** The tile of a url if it is on the GPU ({ layer, loadedAt }), else null; request: load it when it is not. */
    get(url, request) {
        let tile = this.tiles.get(url);
        if (!tile && request && this.loading < MAX_LOADING) {
            tile = { layer: -1, loadedAt: 0, usedAt: this.tick, bitmap: null, failed: false };
            this.tiles.set(url, tile);
            this.load(url, tile);
        }
        if (!tile) return null;
        tile.usedAt = this.tick;
        return tile.layer === -1 ? null : tile;
    }

    hasFailed(url) {
        const tile = this.tiles.get(url);
        return !!tile && tile.failed;
    }

    async load(url, tile) {
        this.loading++;
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const options = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
            let bitmap = await createImageBitmap(await response.blob(), options);
            if (bitmap.width > TILE_SIZE || bitmap.height > TILE_SIZE) { // a map image without tiles
                const whole = bitmap;
                bitmap = await createImageBitmap(whole, { ...options, resizeWidth: TILE_SIZE, resizeHeight: TILE_SIZE, resizeQuality: 'high' });
                whole.close();
            }
            if (this.closed) bitmap.close();
            else tile.bitmap = bitmap;
        } catch (error) {
            tile.failed = true;
            console.warn("Map: tile not loaded", url, error);
        }
        this.loading--;
    }

    upload(tile) {
        const layer = this.freeLayer();
        if (layer === -1) return false;
        const source = new Texture(tile.bitmap);
        source.colorSpace = NoColorSpace;
        source.flipY = false;
        source.generateMipmaps = false;
        source.needsUpdate = true;
        this.renderer.copyTextureToTexture(source, this.texture, null, this.target.set(0, 0, layer));
        source.dispose();
        tile.bitmap.close();
        tile.bitmap = null;
        tile.layer = layer;
        tile.loadedAt = performance.now();
        return true;
    }

    /** A free layer, taken from the tile unseen for longest when there is none; -1 when all are in view. */
    freeLayer() {
        if (this.free.length) return this.free.pop();
        let oldestUrl = null, oldest = null;
        for (const [url, tile] of this.tiles) {
            // Two views may share the tiles: one frame of each is "in view".
            if (tile.layer !== -1 && tile.usedAt < this.tick - 2 && (!oldest || tile.usedAt < oldest.usedAt)) {
                oldestUrl = url;
                oldest = tile;
            }
        }
        if (!oldest) return -1;
        this.tiles.delete(oldestUrl);
        return oldest.layer;
    }

    dispose() {
        this.closed = true;
        for (const tile of this.tiles.values()) if (tile.bitmap) tile.bitmap.close();
        this.tiles.clear();
        this.texture.dispose();
    }
}

let shared = null;
let users = 0;

function acquireMapTiles(renderer) {
    users++;
    return shared || (shared = new MapTiles(renderer));
}

function releaseMapTiles() {
    if (--users > 0) return;
    shared.dispose();
    shared = null;
}

export { acquireMapTiles, releaseMapTiles, TILE_SIZE };
