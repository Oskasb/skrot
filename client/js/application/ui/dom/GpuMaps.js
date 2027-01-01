import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {MapView, cssColor} from "../../../3d/three/map/MapView.js";
import {gridLines, gridSpacingAt} from "../../../3d/three/map/MapTileGrid.js";
import {getGamePlayer} from "../../utils/GameUtils.js";
import {getWorldMapVersion} from "../../utils/WorldMapLayers.js";
import {getFrame} from "../../utils/DataUtils.js";
import {mapConfig} from "../config/UiConfig.js";
import {MAP_REFERENCE_SIZE, mapTileLayers} from "./MapProjection.js";
import {getCamera} from "../../../3d/three/ThreeContext.js";

// The minimap and the world map drawn with WebGPU (MapView), in place of the CSS images, grid and indicators. Same
// scale as the CSS maps (MapProjection), settings in the Map doc (ui_map: gpu).

const TRAIL_BREAK = 500;        // m between two trail points that are not one flight (a restart, a teleport)
const tempVec = new Vector3();

/** Where a direction of an object points on the map: unit [x, y down], or null when it points straight up or down. */
function mapDirection(quaternion, forward) {
    tempVec.set(0, 0, forward).applyQuaternion(quaternion);
    const length = Math.hypot(tempVec.x, tempVec.z);
    return length < 0.02 ? null : [tempVec.x / length, tempVec.z / length];
}

const isBreak = (point, pos) => Math.hypot(point[0] - pos.x, point[1] - pos.z) > TRAIL_BREAK;

/** Where the player has been: a point every so many seconds while moving. */
class Trail {
    constructor() {
        this.points = [];
        this.time = Infinity;
    }

    update(pos) {
        const cfg = mapConfig().gpu.trail;
        this.time += getFrame().tpf;
        const last = this.points[this.points.length - 1];
        if (this.time < cfg.seconds || (last && Math.hypot(last[0] - pos.x, last[1] - pos.z) < 1)) return;
        this.time = 0;
        if (last && isBreak(last, pos)) this.points.length = 0;
        this.points.push([pos.x, pos.z]);
        while (this.points.length > cfg.points) this.points.shift();
    }
}

const trail = new Trail(); // one player, shared by the two maps

class GpuMap {
    constructor(element, options) {
        const gpu = mapConfig().gpu;
        this.view = new MapView(element, Object.assign({
            background: mapConfig().worldmap.background, maxPixelRatio: gpu.maxPixelRatio, tileFadeSeconds: gpu.tileFadeSeconds
        }, options));
        this.layers = [];
        this.version = -1;
        this.zoom = null;
    }

    /** Starts a frame at the map's zoom, which glides to the one asked for. */
    begin(center, zoom) {
        if (this.version !== getWorldMapVersion()) {
            this.version = getWorldMapVersion();
            this.layers = mapTileLayers();
        }
        const glide = Math.max(0.001, mapConfig().gpu.zoomSeconds);
        const ratio = this.zoom === null ? 1 : zoom / this.zoom;
        this.zoom = Math.abs(Math.log(ratio)) < 0.002 || this.zoom === null ? zoom : this.zoom * ratio ** (1 - Math.exp(-4 * getFrame().tpf / glide));
        if (!this.view.begin(center.x, center.z, MAP_REFERENCE_SIZE / this.zoom)) return false;
        this.view.images(this.layers);
        return true;
    }

    drawTrail(player) {
        const view = this.view, color = cssColor(mapConfig().gpu.trail.color), width = 1.6 * view.pixelRatio;
        const points = trail.points, count = points.length;
        if (count && isBreak(points[count - 1], player)) return;
        for (let i = 0; i < count; i++) {
            const a = points[i], b = points[i + 1] || [player.x, player.z];
            view.line(view.pixelX(a[0]), view.pixelY(a[1]), view.pixelX(b[0]), view.pixelY(b[1]), width, color, i / count, (i + 1) / count);
        }
    }

    drawPlayer(pos, quaternion, size) {
        const dir = mapDirection(quaternion, 1);
        if (dir) this.lastHeading = dir;
        const view = this.view, [dirX, dirY] = this.lastHeading || [0, -1];
        view.arrow(view.pixelX(pos.x), view.pixelY(pos.z), dirX, dirY, size * view.pixelRatio, 1.2 * view.pixelRatio, cssColor(mapConfig().minimap.colors.player));
    }

    /** What the camera sees, as wide as its real field of view. size: length of the cone in canvas pixels. */
    drawCamera(size) {
        const camera = getCamera(), cfg = mapConfig().minimap.camera, view = this.view;
        const dir = mapDirection(camera.quaternion, -1);
        if (!dir) return;
        const edge = cssColor(cfg.edgeColor), inner = cssColor(cfg.centerColor);
        const halfAngle = Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect);
        view.cone(view.pixelX(camera.position.x), view.pixelY(camera.position.z), dir[0], dir[1], size, halfAngle, inner[3] / (edge[3] || 1), edge);
    }

    close() {
        this.view.close();
    }
}

class GpuMinimap extends GpuMap {
    constructor(element) {
        super(element, { round: true });
        this.drawnAt = -Infinity;
    }

    update(center, zoom) {
        const player = getGamePlayer(), pos = player.getPos(), view = this.view;
        trail.update(pos);
        // A few pixels a second: fewer frames than the game's do, but for a zoom.
        const now = performance.now();
        if (this.zoom === zoom && now - this.drawnAt < 1000 / mapConfig().gpu.minimapFps - 2) return;
        this.drawnAt = now;
        if (!this.begin(center, zoom)) return;
        const cfg = mapConfig().minimap, half = view.width * 0.5;
        this.drawCamera(half * Math.min(1.5, Math.max(0.6, this.zoom / cfg.camera.scaleZoom)));
        const tick = cfg.scaleTicks.distance * view.view.scale, ticks = [[0, -1], [0, 1], [-1, 0], [1, 0]];
        for (const [x, y] of ticks.slice(0, cfg.scaleTicks.count)) {
            view.dot(half + x * tick, half + y * tick, 1.1 * view.pixelRatio, 2 * view.pixelRatio, [1, 0.93, 0.96, 0.7]);
        }
        this.drawTrail(pos);
        this.drawPlayer(pos, player.getQuat(), 5.5);
        view.end();
    }
}

class GpuWorldmap extends GpuMap {
    update(center, zoom) {
        const player = getGamePlayer(), pos = player.getPos(), view = this.view;
        trail.update(pos);
        if (!this.begin(center, zoom)) return;
        this.drawGrid();
        this.drawCamera(view.width * 0.12);
        this.drawTrail(pos);
        this.drawPlayer(pos, player.getQuat(), 8);
        view.end();
    }

    drawGrid() {
        const view = this.view, cfg = mapConfig(), { x, z, scale, width, height } = view.view;
        let spacing = gridSpacingAt(this.zoom, cfg.worldmap.gridSpacing);
        if (spacing * scale < 12 * view.pixelRatio) spacing *= 5; // the whole world in view
        const color = cssColor(cfg.gpu.gridColor), textColor = cssColor(cfg.gpu.labelColor);
        const ratio = view.pixelRatio, textHeight = Math.round(11 * ratio), gap = 3 * ratio;
        const lines = [gridLines(x - width * 0.5 / scale, x + width * 0.5 / scale, spacing), gridLines(z - height * 0.5 / scale, z + height * 0.5 / scale, spacing)];
        // Labels only on every so many lines that they keep clear of each other.
        const perLabel = [textHeight * 3.2, textHeight * 1.3].map((room) => [1, 2, 5, 10, 20, 50].find((n) => n * spacing * scale > room) || 100);
        lines.forEach((list, axis) => {
            for (const at of list) {
                const index = Math.round(at / spacing), major = index % 5 === 0;
                const tint = major ? [color[0], color[1], color[2], Math.min(1, color[3] * 1.8)] : color;
                const p = Math.round(axis === 0 ? view.pixelX(at) : view.pixelY(at)) + 0.5;
                if (axis === 0) view.line(p, 0, p, height, ratio, tint);
                else view.line(0, p, width, p, ratio, tint);
                if (index % perLabel[axis] === 0) {
                    if (axis === 0) view.number(p + gap, gap, at, textHeight, textColor);
                    else if (p > textHeight * 1.5) view.number(gap, p + gap * 0.3, at, textHeight, textColor);
                }
            }
        });
    }
}

export { GpuMinimap, GpuWorldmap };
