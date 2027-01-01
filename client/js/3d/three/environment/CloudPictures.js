// The texture all clouds are drawn with, made once on the GPU when the game starts:
//   - two rows high, SPRITES pictures of a single puff, for clouds near the camera
//   - below, a row for each cloud shape and height (HEIGHTS) with the whole cloud from each of DIRECTIONS around it
// Nothing in it is lit: a pixel has the surface's normal as its plane has it (red: to the right, green: up), how high in
// the cloud it is (blue) and how dense (alpha). The first three are multiplied by alpha.

import {
    Color, CustomBlending, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh,
    NoBlending, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, PlaneGeometry, RenderTarget, Scene
} from 'three';
import { NodeMaterial } from 'three/webgpu';
import { Fn, attribute, clamp, cos, float, mx_fractal_noise_float, positionGeometry, sin, smoothstep, step, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { SPRITES, cloudShapes } from './CloudShapes.js';

const DIRECTIONS = 8;
const HEIGHTS = [-30, 0, 35]; // degrees the camera is above the cloud
const CELL = 128; // pixels
const FILL = 0.96; // of a cell: the cloud's sphere
const ROWS = 2 + cloudShapes.length * HEIGHTS.length;
const WIDTH = DIRECTIONS * CELL, HEIGHT = ROWS * CELL;

const pictureRow = (shape) => 2 + shape * HEIGHTS.length;

/** quads: [{name: values}] per instance; sizes: the number of values of each name. */
function quadGeometry(quads, sizes) {
    const plane = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    geometry.setAttribute('uv', plane.getAttribute('uv'));
    for (const name in sizes) {
        geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(quads.flatMap((quad) => quad[name])), sizes[name]));
    }
    geometry.instanceCount = quads.length;
    return geometry;
}

function quadMesh(quads, sizes, blended, fragment) {
    const material = new NodeMaterial();
    Object.assign(material, { fog: false, lights: false, depthTest: false, depthWrite: false, transparent: true });
    material.blending = blended ? CustomBlending : NoBlending;
    if (blended) Object.assign(material, { blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor });
    // place: middle x, y and half size in pixels from the top left
    const place = attribute('place', 'vec3');
    const at = place.xy.add(positionGeometry.xy.mul(vec2(1, -1)).mul(place.z));
    material.vertexNode = vec4(at.x.div(WIDTH / 2).sub(1), float(1).sub(at.y.div(HEIGHT / 2)), 0.5, 1);
    material.fragmentNode = Fn(fragment)();
    const mesh = new Mesh(quadGeometry(quads, sizes), material);
    mesh.frustumCulled = false;
    return mesh;
}

const stored = (normal, height, density) => vec4(vec3(normal.mul(0.5).add(0.5), height).mul(density), density);

/** A ball with a ragged edge and lumps. */
function spriteMesh() {
    const quads = [];
    for (let i = 0; i < SPRITES; i++) quads.push({ place: [(i * 2 + 1) * CELL, CELL, CELL], look: [i] });
    return quadMesh(quads, { place: 3, look: 1 }, false, () => {
        const p = uv().mul(2).sub(1);
        const at = vec3(p.mul(1.7), varying(attribute('look', 'float')).mul(17.3).add(4.1));
        const lumps = mx_fractal_noise_float(at, 5, 2.1, 0.55);
        const lean = vec2(mx_fractal_noise_float(at.mul(1.6).add(31), 4, 2.1, 0.55), mx_fractal_noise_float(at.mul(1.6).add(67), 4, 2.1, 0.55));
        const out = p.length();
        const density = smoothstep(0.0, 0.75, out.oneMinus().add(lumps.mul(0.55)).sub(0.08)).mul(smoothstep(1, 0.8, out));
        return stored(clamp(p.mul(0.85).add(lean.mul(0.7)), -1, 1), p.y.mul(0.5).add(0.5), density);
    });
}

/** Every shape from every side: its puffs, furthest first. */
function shapesMesh(sprites) {
    const quads = [];
    cloudShapes.forEach((shape, s) => HEIGHTS.forEach((height, h) => {
        for (let d = 0; d < DIRECTIONS; d++) {
            const around = d / DIRECTIONS * Math.PI * 2, above = height * Math.PI / 180;
            const toCamera = [Math.sin(around) * Math.cos(above), Math.sin(above), Math.cos(around) * Math.cos(above)];
            const right = [Math.cos(around), 0, -Math.sin(around)];
            const up = [-Math.sin(around) * Math.sin(above), Math.cos(above), -Math.cos(around) * Math.sin(above)];
            const along = (axis, v) => axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
            const half = CELL / 2 * FILL;
            const middle = [(d + 0.5) * CELL, (pictureRow(s) + h + 0.5) * CELL];
            const seen = shape.puffs.map((puff) => ({ puff, at: [puff.x, puff.y, puff.z] })).sort((a, b) => along(toCamera, a.at) - along(toCamera, b.at));
            for (const { puff, at } of seen) {
                quads.push({
                    place: [middle[0] + along(right, at) * half, middle[1] - along(up, at) * half, puff.radius * half],
                    look: [puff.sprite, puff.spin, puff.height, puff.radius],
                    lean: [along(right, puff.normal), along(up, puff.normal)],
                });
            }
        }
    }));
    return quadMesh(quads, { place: 3, look: 4, lean: 2 }, true, () => {
        const look = varying(attribute('look', 'vec4'));
        const puff = puffSurface(texture(sprites, puffCoordinate(look)), look, varying(attribute('lean', 'vec2')));
        return stored(puff.lean, puff.height, puff.density);
    });
}

// A puff of a cloud as its plane shows it, the same in the pictures and near the camera.
// look: [sprite, spin, height in the cloud, radius]; lean: the cloud's normal there, to the right and up.

/** Where its sprite is in the texture. */
function puffCoordinate(look) {
    const p = uv().mul(2).sub(1);
    const c = cos(look.y), s = sin(look.y);
    const turned = vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
    const at = turned.mul(vec2(0.5, -0.5)).add(0.5);
    return vec2(look.x.add(at.x).div(SPRITES), at.y.mul(2 / ROWS));
}

/** sprite: the texture's values there. */
function puffSurface(sprite, look, lean) {
    const p = uv().mul(2).sub(1);
    const c = cos(look.y), s = sin(look.y);
    const density = sprite.a;
    const own = sprite.rg.div(density.max(0.004)).mul(2).sub(1);
    const upright = vec2(own.x.mul(c).add(own.y.mul(s)), own.y.mul(c).sub(own.x.mul(s)));
    return {
        lean: clamp(upright.mul(0.55).add(lean.mul(0.6)), -1, 1),
        height: clamp(look.z.add(p.y.mul(look.w).mul(0.8)), 0, 1),
        density: density.mul(0.85).mul(step(p.dot(p), 1)), // turned, the corners reach into the picture next to it
    };
}

/** The texture. It is drawn at once (its pipelines are not in the scene, see BackgroundPipelines.js). */
function makeCloudPictures(renderer) {
    const camera = new OrthographicCamera();
    const targets = [0, 1].map(() => {
        const target = new RenderTarget(WIDTH, HEIGHT, { depthBuffer: false });
        Object.assign(target.texture, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
        return target;
    });
    const before = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new Color()), alpha: renderer.getClearAlpha() };
    renderer.setClearColor(0x000000, 0);
    const draw = (target, meshes) => {
        const scene = new Scene();
        scene.add(...meshes);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
    };
    const sprites = spriteMesh(), shapes = shapesMesh(targets[0].texture);
    draw(targets[0], [sprites]);
    shapes.renderOrder = 1;
    draw(targets[1], [sprites, shapes]);
    renderer.setRenderTarget(before.target);
    renderer.setClearColor(before.color, before.alpha);
    for (const mesh of [sprites, shapes]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    targets[0].dispose();
    return targets[1].texture;
}

export { DIRECTIONS, HEIGHTS, FILL, ROWS, pictureRow, puffCoordinate, puffSurface, makeCloudPictures };
