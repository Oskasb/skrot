import {
    AddEquation, BufferAttribute, CanvasTexture, Color, CustomBlending, DoubleSide, DynamicDrawUsage, InstancedBufferGeometry,
    InstancedInterleavedBuffer, InterleavedBufferAttribute, LinearSRGBColorSpace, Mesh, NoColorSpace, NoToneMapping,
    PerspectiveCamera, Scene, SrcAlphaFactor, Vector2, ZeroFactor
} from "../../../../../libs/three/Three.Core.js";
import {CanvasTarget, NodeMaterial} from "../../../../../libs/three/Three.WebGPU.js";
import {abs, acos, attribute, clamp, dot, float, Fn, If, length, max, mix, smoothstep, texture, uniform, varying, vec2, vec4} from "../../../../../libs/three/Three.TSL.js";
import {acquireMapTiles, releaseMapTiles, TILE_SIZE} from "./MapTiles.js";
import {tileLevel, tilesInView} from "./MapTileGrid.js";
import {getRenderer} from "../ThreeContext.js";

// A map drawn with the game's own WebGPU renderer into a canvas of its own (CanvasTarget): one GPU device, no second
// renderer. Two instanced draws, the image tiles and the marks (lines, arrows, labels), straight to the canvas: no
// tone mapping, no multisampling, no depth; the shapes smooth their own edges. Nothing is drawn while nothing changes.
//
// Positions are canvas pixels from the top left, worked out on the CPU from the 64-bit world positions.

// Marks move in steps too small to see; a frame in which nothing moved a step is not drawn.
const PIXEL_STEPS = 8;          // per pixel
const TURN_STEPS = 720;         // per turn

const FLOATS = 16;              // per instance: four vec4
const MAX_TILES = 128;
const MAX_MARKS = 768;
const KIND = { DOT: 0, LINE: 1, ARROW: 2, CONE: 3, GLYPH: 4 };
const GLYPHS = '0123456789-';
const GLYPH_W = 32, GLYPH_H = 48;

/** Quads drawn as instances: four vec4 each, rect (left, top, right, bottom) first. */
class QuadBatch {
    constructor(capacity, names) {
        this.data = new Float32Array(capacity * FLOATS);
        this.drawn = new Float32Array(capacity * FLOATS);
        this.capacity = capacity;
        this.count = 0;
        this.drawnCount = -1;
        this.buffer = new InstancedInterleavedBuffer(this.drawn, FLOATS, 1);
        this.buffer.setUsage(DynamicDrawUsage);
        this.geometry = new InstancedBufferGeometry();
        this.geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
        this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
        names.forEach((name, i) => this.geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
        this.geometry.instanceCount = 0;
    }

    push(...values) {
        if (this.count === this.capacity) return;
        this.data.set(values, this.count * FLOATS);
        this.count++;
    }

    /** Takes over what was pushed; false when it is what the GPU already has. */
    commit() {
        const length = this.count * FLOATS;
        let changed = this.count !== this.drawnCount;
        for (let i = 0; i < length && !changed; i++) changed = this.data[i] !== this.drawn[i];
        if (!changed) return false;
        this.drawn.set(this.data.subarray(0, length));
        this.drawnCount = this.geometry.instanceCount = this.count;
        this.buffer.clearUpdateRanges();
        this.buffer.addUpdateRange(0, length);
        this.buffer.needsUpdate = true;
        return true;
    }
}

const colors = new Map();
let colorContext = null;

/** [r, g, b, a] (0-1, as written) of a CSS colour. */
function cssColor(css) {
    if (!colors.has(css)) {
        if (!colorContext) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            colorContext = canvas.getContext('2d', { willReadFrequently: true });
        }
        colorContext.clearRect(0, 0, 1, 1);
        colorContext.fillStyle = css;
        colorContext.fillRect(0, 0, 1, 1);
        colors.set(css, [...colorContext.getImageData(0, 0, 1, 1).data].map((v) => v / 255));
    }
    return colors.get(css);
}

/** The digits side by side: red is the digit, green its shadow. */
function glyphTexture(doc, font) {
    const canvas = doc.createElement('canvas');
    canvas.width = GLYPH_W * GLYPHS.length;
    canvas.height = GLYPH_H;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = NoColorSpace;
    texture.flipY = false;
    texture.generateMipmaps = true;

    function paint() {
        const ctx = canvas.getContext('2d');
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.globalCompositeOperation = 'lighter';
        ctx.font = `36px "${font}", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < GLYPHS.length; i++) {
            const x = (i + 0.5) * GLYPH_W, y = GLYPH_H * 0.53;
            ctx.shadowColor = ctx.fillStyle = '#0f0';
            ctx.shadowBlur = 6;
            ctx.fillText(GLYPHS[i], x, y);
            ctx.shadowColor = 'transparent';
            ctx.fillStyle = '#f00';
            ctx.fillText(GLYPHS[i], x, y);
        }
        texture.needsUpdate = true;
    }
    paint();
    return { texture, loaded: doc.fonts.load(`36px "${font}"`).then(paint, () => {}) };
}

function quadMaterial(vertexNode, fragmentNode) {
    const material = new NodeMaterial();
    material.vertexNode = vertexNode;
    material.fragmentNode = fragmentNode;
    material.transparent = true;
    material.depthTest = material.depthWrite = false;
    material.side = DoubleSide;
    return material;
}

/** Whether the game's renderer can draw maps (WebGPU, not its WebGL fallback). */
function canDrawMaps() {
    const renderer = getRenderer();
    return !!renderer && renderer.initialized && renderer.backend.isWebGPUBackend === true;
}

/** A direction rounded to TURN_STEPS. */
function steppedDirection(x, y) {
    const step = Math.PI * 2 / TURN_STEPS, angle = Math.round(Math.atan2(y, x) / step) * step;
    return [Math.cos(angle), Math.sin(angle)];
}

class MapView {
    /**
     * element: the canvas fills it, under its other children.
     * options: round (fade towards the rim of a round map), background (CSS colour), font (of the labels),
     * maxPixelRatio, tileFadeSeconds.
     */
    constructor(element, options) {
        this.element = element;
        this.options = options;
        this.renderer = getRenderer();
        this.tiles = acquireMapTiles(this.renderer);
        this.canvas = element.ownerDocument.createElement('canvas');
        this.canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;border-radius:inherit;';
        element.insertBefore(this.canvas, element.firstChild);
        this.target = new CanvasTarget(this.canvas);
        this.configureCanvas();

        this.pixelRatio = 1;        // canvas pixels per CSS pixel of the element
        this.width = this.height = 0;
        this.measuredAt = -Infinity;
        this.view = { x: 0, z: 0, scale: 1, width: 0, height: 0 };
        this.dirty = true;
        this.drawCount = 0;

        this.camera = new PerspectiveCamera(); // not used by the shaders
        this.scene = new Scene();
        this.scene.matrixWorldAutoUpdate = false;
        this.size = uniform(new Vector2(1, 1));
        this.tileBatch = new QuadBatch(MAX_TILES, ['rect', 'tile']);
        this.markBatch = new QuadBatch(MAX_MARKS, ['rect', 'shape', 'params', 'tint']);
        this.glyphs = glyphTexture(element.ownerDocument, options.font || 'Russo One');
        this.glyphs.loaded.then(() => { this.dirty = true; });
        this.meshes = [new Mesh(this.tileBatch.geometry, this.tileMaterial()), new Mesh(this.markBatch.geometry, this.markMaterial())];
        if (options.round) this.meshes.push(new Mesh(this.fullQuad().geometry, this.rimMaterial()));
        this.meshes.forEach((mesh, i) => {
            mesh.frustumCulled = false;
            mesh.matrixAutoUpdate = false;
            mesh.renderOrder = i;
            this.scene.add(mesh);
        });
        const [r, g, b] = cssColor(options.background);
        this.background = new Color().setRGB(r, g, b);
    }

    /** The renderer makes opaque canvases; a round map fades out, so this one has premultiplied alpha. */
    configureCanvas() {
        const backend = this.renderer.backend;
        const context = this.canvas.getContext('webgpu');
        context.configure({
            device: backend.device,
            format: backend.utils.getPreferredCanvasFormat(),
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
            alphaMode: 'premultiplied'
        });
        backend.get(this.target).context = context;
    }

    fullQuad() {
        const batch = new QuadBatch(1, ['rect']);
        batch.push(0, 0, 1, 1);
        batch.commit();
        return batch;
    }

    clipPosition(pixel) {
        const p = pixel.div(this.size).mul(2).sub(1);
        return vec4(p.x, p.y.negate(), 0.5, 1);
    }

    tileMaterial() {
        const corner = attribute('position', 'vec3').xy;
        const rect = attribute('rect', 'vec4');
        const tile = attribute('tile', 'vec4'); // texels across, texels down, layer, opacity
        const uv = varying(corner.mul(tile.xy));
        const edge = varying(tile.xy.sub(0.5));
        const layer = varying(tile.z), opacity = varying(tile.w);
        const color = texture(this.tiles.texture, clamp(uv, vec2(0.5), edge).div(TILE_SIZE)).depth(layer.add(0.5).toInt()).level(0);
        return quadMaterial(this.clipPosition(mix(rect.xy, rect.zw, corner)), vec4(color.rgb, opacity));
    }

    markMaterial() {
        const corner = attribute('position', 'vec3').xy;
        const rect = attribute('rect', 'vec4');
        const pixel = mix(rect.xy, rect.zw, corner);
        const p = varying(pixel), uv = varying(corner);
        const shape = varying(attribute('shape', 'vec4')), params = varying(attribute('params', 'vec4')), tint = varying(attribute('tint', 'vec4'));
        const glyph = texture(this.glyphs.texture, vec2(uv.x.add(params.x.add(0.5).floor()).div(GLYPHS.length), uv.y));

        const fragment = Fn(() => {
            const kind = params.w;
            const from = p.sub(shape.xy);
            const rgb = tint.rgb.toVar();
            const alpha = float(0).toVar();
            If(kind.lessThan(0.5), () => {
                // dot: params = radius, glow width
                const d = length(from).sub(params.x);
                const glow = clamp(float(1).sub(d.div(max(params.y, 0.001))), 0, 1);
                alpha.assign(max(clamp(float(0.5).sub(d), 0, 1), glow.mul(glow).mul(0.45)));
            }).ElseIf(kind.lessThan(1.5), () => {
                // line from shape.xy to shape.zw: params = half width, opacity at its start and end
                const along = shape.zw.sub(shape.xy);
                const t = clamp(dot(from, along).div(max(dot(along, along), 0.0001)), 0, 1);
                const d = length(from.sub(along.mul(t))).sub(params.x);
                alpha.assign(clamp(float(0.5).sub(d), 0, 1).mul(mix(params.y, params.z, t)));
            }).ElseIf(kind.lessThan(2.5), () => {
                // arrowhead at shape.xy towards shape.zw: params = length, outline width
                const f = dot(from, shape.zw).div(params.x);
                const s = abs(dot(from, vec2(shape.w.negate(), shape.z))).div(params.x);
                const side = f.sub(1).mul(0.7).add(s.mul(1.8)).div(1.931);
                const rear = f.add(0.4).mul(-0.7).sub(s.mul(0.4)).div(0.806);
                const d = max(side, rear).mul(params.x);
                rgb.assign(mix(tint.rgb.mul(0.05), tint.rgb, clamp(float(0.5).sub(d), 0, 1)));
                alpha.assign(clamp(float(0.5).sub(d.sub(params.y)), 0, 1));
            }).ElseIf(kind.lessThan(3.5), () => {
                // view cone at shape.xy towards shape.zw: params = length, half angle, opacity inside / at its edges
                const d = max(length(from), 0.0001);
                const angle = acos(clamp(dot(from, shape.zw).div(d), -1, 1));
                const inside = clamp(params.y.sub(angle).mul(d).add(0.5), 0, 1);
                const edge = smoothstep(params.y.mul(0.8), params.y, angle);
                const fade = float(1).sub(smoothstep(0.35, 1, d.div(params.x)));
                alpha.assign(inside.mul(mix(params.z, float(1), edge)).mul(fade));
            }).Else(() => {
                alpha.assign(max(glyph.r, glyph.g.mul(0.75)));
                rgb.assign(tint.rgb.mul(glyph.r.div(max(alpha, 0.001))));
            });
            return vec4(rgb, alpha.mul(tint.a));
        });
        return quadMaterial(this.clipPosition(pixel), fragment());
    }

    /** Multiplies what is drawn by an opacity that falls towards the rim (the mask of the CSS minimap). */
    rimMaterial() {
        const corner = attribute('position', 'vec3').xy;
        const r = length(varying(corner).sub(0.5)).mul(2);
        const alpha = float(1).sub(smoothstep(0.1, 0.86, r).mul(0.2)).sub(smoothstep(0.86, 0.97, r).mul(0.6));
        const material = quadMaterial(this.clipPosition(corner.mul(this.size)), vec4(0, 0, 0, alpha));
        material.blending = CustomBlending;
        material.blendEquation = material.blendEquationAlpha = AddEquation;
        material.blendSrc = material.blendSrcAlpha = ZeroFactor;
        material.blendDst = material.blendDstAlpha = SrcAlphaFactor;
        return material;
    }

    /** Fits the canvas to the element, twice a second: reading sizes makes the browser lay out. */
    measure() {
        const now = performance.now();
        if (now - this.measuredAt < 500) return;
        this.measuredAt = now;
        const frame = this.element.ownerDocument.defaultView.frameElement;
        const frameScale = frame && frame.offsetWidth ? frame.getBoundingClientRect().width / frame.offsetWidth : 1;
        const ratio = Math.min(this.options.maxPixelRatio, window.devicePixelRatio * Math.max(1, frameScale));
        const width = Math.round(this.element.clientWidth * ratio), height = Math.round(this.element.clientHeight * ratio);
        if (!width || !height || (width === this.width && height === this.height)) return;
        this.pixelRatio = ratio;
        this.width = width;
        this.height = height;
        this.target.setSize(width, height, false);
        this.size.value.set(width, height);
        this.dirty = true;
    }

    /** Starts a frame centred on (x, z), spanning that many metres. False while there is nothing to draw on. */
    begin(x, z, span) {
        this.measure();
        if (!this.width) return false;
        const view = this.view;
        view.width = this.width;
        view.height = this.height;
        view.scale = this.width / span;
        const steps = view.scale * PIXEL_STEPS;
        view.x = Math.round(x * steps) / steps;
        view.z = Math.round(z * steps) / steps;
        this.tileBatch.count = this.markBatch.count = 0;
        return true;
    }

    pixelX(x) { return Math.round((this.view.width * 0.5 + (x - this.view.x) * this.view.scale) * PIXEL_STEPS) / PIXEL_STEPS; }
    pixelY(z) { return Math.round((this.view.height * 0.5 + (z - this.view.z) * this.view.scale) * PIXEL_STEPS) / PIXEL_STEPS; }

    /** layers: [{ origin, extent, tiles, urlOf(level, tx, ty) }] */
    images(layers) {
        this.tiles.nextFrame();
        const now = performance.now();
        const fadeTime = Math.max(1, this.options.tileFadeSeconds * 1000);
        for (const layer of layers) {
            const level = tileLevel(layer, this.view.scale);
            const top = layer.tiles.levels - 1;
            const wanted = tilesInView(layer, level, this.view);
            if (!wanted.length) continue;
            let complete = true;
            const draws = [];
            for (const tile of wanted) {
                const url = layer.urlOf(level, tile.tx, tile.ty);
                const loaded = this.tiles.get(url, true);
                const opacity = loaded ? Math.min(1, (now - loaded.loadedAt) / fadeTime) : 0;
                if (opacity < 1 && !this.tiles.hasFailed(url)) complete = false;
                if (loaded) draws.push([tile, loaded, opacity]);
            }
            // Until the level is there: whatever other levels are, the coarsest first.
            if (!complete || draws.length < wanted.length) {
                for (const other of [...Array(top + 1).keys()].reverse()) {
                    if (other < level - 1 || other === level) continue;
                    for (const tile of tilesInView(layer, other, this.view)) {
                        const loaded = this.tiles.get(layer.urlOf(other, tile.tx, tile.ty), other === top);
                        if (loaded) this.pushTile(tile, loaded, 1);
                    }
                }
            }
            for (const draw of draws) this.pushTile(...draw);
        }
    }

    pushTile(tile, loaded, opacity) {
        this.tileBatch.push(...tile.rect, tile.width, tile.height, loaded.layer, opacity);
    }

    // Marks: positions and sizes in canvas pixels, directions as unit vectors, colours [r, g, b, a].

    dot(x, y, radius, glow, color) {
        const r = radius + glow + 1;
        this.mark(KIND.DOT, x - r, y - r, x + r, y + r, x, y, 0, 0, radius, glow, 0, color);
    }

    line(x0, y0, x1, y1, width, color, startOpacity = 1, endOpacity = 1) {
        const r = width * 0.5 + 1;
        this.mark(KIND.LINE, Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r,
            x0, y0, x1, y1, width * 0.5, startOpacity, endOpacity, color);
    }

    arrow(x, y, dirX, dirY, size, outline, color) {
        const r = size * 1.1 + outline * 2 + 1;
        [dirX, dirY] = steppedDirection(dirX, dirY);
        this.mark(KIND.ARROW, x - r, y - r, x + r, y + r, x, y, dirX, dirY, size, outline, 0, color);
    }

    cone(x, y, dirX, dirY, size, halfAngle, innerOpacity, color) {
        [dirX, dirY] = steppedDirection(dirX, dirY);
        this.mark(KIND.CONE, x - size, y - size, x + size, y + size, x, y, dirX, dirY, size, halfAngle, innerOpacity, color);
    }

    /** A whole number, its top left corner at (x, y). Returns its width. */
    number(x, y, value, height, color) {
        const width = Math.round(height * GLYPH_W / GLYPH_H);
        const step = Math.round(width * 0.78);
        const text = String(Math.round(value));
        x = Math.round(x);
        y = Math.round(y);
        for (let i = 0; i < text.length; i++) {
            const left = x + i * step;
            this.mark(KIND.GLYPH, left, y, left + width, y + height, 0, 0, 0, 0, GLYPHS.indexOf(text[i]), 0, 0, color);
        }
        return text.length * step;
    }

    mark(kind, left, top, right, bottom, a, b, c, d, p0, p1, p2, color) {
        if (right < 0 || bottom < 0 || left > this.width || top > this.height) return;
        this.markBatch.push(left, top, right, bottom, a, b, c, d, p0, p1, p2, kind, ...color);
    }

    /** Draws the frame, if it differs from the one on the canvas. */
    end() {
        const tilesChanged = this.tileBatch.commit();
        const marksChanged = this.markBatch.commit();
        if (!tilesChanged && !marksChanged && !this.dirty) return;
        this.dirty = false;
        this.meshes[0].visible = this.tileBatch.count > 0;
        this.meshes[1].visible = this.markBatch.count > 0;
        this.render();
        this.drawCount++;
    }

    /** One render with the renderer set up for a plain canvas, and set back for the game. */
    render() {
        const renderer = this.renderer;
        const clearColor = renderer.getClearColor(new Color()), clearAlpha = renderer.getClearAlpha();
        const { toneMapping, outputColorSpace, depth, _samples } = renderer;
        const target = renderer.getCanvasTarget();
        try {
            renderer.setCanvasTarget(this.target);
            renderer.toneMapping = NoToneMapping;
            renderer.outputColorSpace = LinearSRGBColorSpace; // values are written as they are
            renderer.depth = false;
            renderer._samples = 0;
            renderer.setClearColor(this.background, 1);
            renderer.render(this.scene, this.camera);
        } finally {
            renderer.setCanvasTarget(target);
            renderer.toneMapping = toneMapping;
            renderer.outputColorSpace = outputColorSpace;
            renderer.depth = depth;
            renderer._samples = _samples;
            renderer.setClearColor(clearColor, clearAlpha);
        }
    }

    close() {
        for (const mesh of this.meshes) {
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
        this.glyphs.texture.dispose();
        this.target.dispose();
        this.canvas.remove();
        releaseMapTiles();
    }
}

export { MapView, canDrawMaps, cssColor };
