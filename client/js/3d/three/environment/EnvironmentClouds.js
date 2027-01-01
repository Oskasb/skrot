import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Vector3, Color } from 'three';
import { NodeMaterial } from 'three/webgpu';
import {
    Discard, Fn, If, asin, atan, attribute, cameraPosition, clamp, cross, dot, float, floor, fract, max, mix, mod, normalize,
    positionGeometry, smoothstep, sqrt, step, texture, uniform, uv, varying, vec2, vec3, vec4
} from 'three/tsl';
import { loadDoc } from '../../../application/load/ConfigDocs.js';
import { BufferCapacity } from '../BufferCapacity.js';
import { cloudShapes } from './CloudShapes.js';
import { cloudsAround } from './CloudField.js';
import { DIRECTIONS, FILL, HEIGHTS, ROWS, makeCloudPictures, pictureRow, puffCoordinate, puffSurface } from './CloudPictures.js';
import {getSetup} from "../ThreeContext.js";
import {addCameraCallback} from "../../../application/utils/FrameCallbacks.js";

// The clouds (world:Clouds), all in one draw call however many there are. A cloud is a single plane with a picture of
// it, from the direction it is seen from (CloudPictures.js); near the camera its puffs are drawn one by one instead, and
// the one fades into the other. Both are lit here, by the environment's colours and sun.
//
// The planes are see-through, so they have to be drawn furthest first: they are worked out and sorted again when the
// camera has moved a little. In between, the shader follows the camera by itself.

const DEFAULT_DOC = 'clouds_default';
const MOVED = 50;          // m the camera moves before the clouds are sorted again
const PUFFS_FROM = 1.25;   // x the detail distance: puffs begin to show
const PUFFS_FULL = 1.1;    //                        puffs are all there, and the picture begins to go
const SWITCH_SECONDS = 3;  // from one document's clouds to another's, out and in
const MIN_INSTANCES = 512;
const VALUES = 16; // of a plane
const FIELDS = ['cloudPlace', 'cloudMiddle', 'cloudLook', 'cloudLean']; // 4 values each
const PLANE = new PlaneGeometry(1, 1);

function cloudMaterial(pictures, u, colors) {
    const place = attribute('cloudPlace', 'vec4');   // x, y, z, half size of the plane
    const middle = attribute('cloudMiddle', 'vec4'); // x, y, z, radius of the cloud
    const look = attribute('cloudLook', 'vec4');     // puff: [sprite, spin, height, radius], picture: [row, turn, 0, 0]
    const lean = attribute('cloudLean', 'vec4');     // puff: its normal in the world; opacity (negative: a picture)

    const isPicture = step(lean.w, 0);
    const position = place.xyz.add(u.drift);
    const offset = cameraPosition.sub(position);
    const distance = offset.length();
    const toCamera = normalize(offset.add(vec3(0.001, 0, 0.001)));
    const right = normalize(vec3(toCamera.z, 0, toCamera.x.negate()));
    const up = cross(toCamera, right);

    const away = cameraPosition.sub(middle.xyz.add(u.drift));
    const near = u.detail.mul(middle.w);
    const puffs = smoothstep(near.mul(PUFFS_FROM), near.mul(PUFFS_FULL), away.length()).mul(smoothstep(0.1, 0.9, distance.div(place.w)));
    const picture = smoothstep(near, near.mul(PUFFS_FULL), away.length());
    const inRange = smoothstep(u.range, u.range.mul(0.75), away.xz.length());
    // In the distance a cloud fades into the sky behind it, which has the fog in it already.
    const fogged = distance.mul(u.fog).pow(2).negate().exp().oneMinus();
    const opacity = lean.w.abs().mul(mix(puffs, picture, isPicture)).mul(inRange).mul(u.shown).mul(fogged.mul(0.9).oneMinus()).toVar();

    // The four pictures around the direction it is seen from, and how much of each.
    const around = atan(toCamera.x, toCamera.z).sub(look.y).div(Math.PI * 2).mul(DIRECTIONS);
    const above = asin(clamp(toCamera.y, -1, 1)).mul(180 / Math.PI);
    const higher = step(HEIGHTS[1], above);
    const row = look.x.add(higher);
    const column = mod(floor(around), DIRECTIONS);
    const share = varying(vec2(
        fract(around),
        mix(clamp(above.sub(HEIGHTS[0]).div(HEIGHTS[1] - HEIGHTS[0]), 0, 1), clamp(above.sub(HEIGHTS[1]).div(HEIGHTS[2] - HEIGHTS[1]), 0, 1), higher)
    ));
    const cells = varying(vec4(column, mod(column.add(1), DIRECTIONS), row, row.add(1)));

    const material = new NodeMaterial();
    Object.assign(material, { lights: false, fog: false, transparent: true, depthWrite: false });
    // What cannot be seen is made so small that no pixel of it is drawn.
    const half = place.w.mul(step(0.004, opacity)).mul(2);
    material.positionNode = position.add(right.mul(positionGeometry.x).add(up.mul(positionGeometry.y)).mul(half));

    const fOpacity = varying(opacity), fPicture = varying(isPicture), fLook = varying(look);
    const fLean = varying(vec2(dot(lean.xyz, right), dot(lean.xyz, up)));
    const fFogged = varying(fogged);
    const fRight = varying(right), fUp = varying(up), fToCamera = varying(toCamera);

    material.colorNode = Fn(() => {
        const surface = vec4(0).toVar(); // lean to the right and up, height, density
        const at = vec2(uv().x, uv().y.oneMinus());
        const cellSize = vec2(1 / DIRECTIONS, 1 / ROWS);
        // Slopes cannot be worked out inside the branches, so they are first.
        const inCell = at.mul(cellSize).toVar(), inSprite = puffCoordinate(fLook).toVar();
        const cellX = inCell.dFdx().toVar(), cellY = inCell.dFdy().toVar(), spriteX = inSprite.dFdx().toVar(), spriteY = inSprite.dFdy().toVar();
        If(fPicture.greaterThan(0.5), () => {
            const sample = (cx, cy) => texture(pictures, vec2(cx, cy).mul(cellSize).add(inCell)).grad(cellX, cellY);
            const whole = mix(
                mix(sample(cells.x, cells.z), sample(cells.y, cells.z), share.x),
                mix(sample(cells.x, cells.w), sample(cells.y, cells.w), share.x), share.y
            ).toVar();
            const rgb = whole.rgb.div(whole.a.max(0.004));
            surface.assign(vec4(rgb.rg.mul(2).sub(1), rgb.b, whole.a));
        }).Else(() => {
            const puff = puffSurface(texture(pictures, inSprite).grad(spriteX, spriteY).toVar(), fLook, fLean);
            surface.assign(vec4(puff.lean, puff.height, puff.density));
        });
        const alpha = surface.w.mul(fOpacity);
        Discard(alpha.lessThan(0.004));

        const facing = sqrt(clamp(surface.xy.dot(surface.xy).oneMinus(), 0, 1));
        const normal = fRight.mul(surface.x).add(fUp.mul(surface.y)).add(fToCamera.mul(facing));
        const sun = normalize(colors.sunPosition);
        // Sunlight spreads inside a cloud, so the side away from the sun has some too.
        const lit = clamp(dot(normal, sun).mul(0.5).add(0.5), 0, 1).pow(1.5).mul(0.72).add(0.28).mul(mix(u.shade, 1, surface.z));
        const fromSky = mix(0.6, 1.1, clamp(normal.y.mul(0.5).add(0.5), 0, 1));
        // The thin rim glows when the sun is behind the cloud.
        const through = max(dot(fToCamera.negate(), sun), 0).pow(10).mul(surface.w.oneMinus());
        const light = colors.sun.mul(lit.mul(u.sun).add(through.mul(u.rim)))
            .add(colors.ambient.mul(fromSky).mul(u.sky))
            .add(colors.fog.mul(surface.z.oneMinus().mul(0.6).add(0.4)).mul(u.haze));
        return vec4(mix(light.mul(u.tint), colors.fog, fFogged.mul(0.4)), alpha);
    })();
    return material;
}

class EnvironmentClouds {
    constructor(store) {
        const { renderer, scene } = store;
        const size = new BufferCapacity(MIN_INSTANCES);
        const u = {
            drift: uniform(new Vector3()), fog: uniform(0), detail: uniform(6), range: uniform(30000), shown: uniform(0), tint: uniform(new Color(1, 1, 1)),
            sun: uniform(1), sky: uniform(1), haze: uniform(0.5), rim: uniform(1), shade: uniform(0.5),
        };
        const lastPosition = new Vector3(Infinity, 0, 0);
        const sortedDrift = [0, 0];
        const drift = [0, 0]; // m the wind has moved the clouds
        let params = null;      // the data of the world:Clouds document shown
        let docId = null;       // of the document shown; wantedId: to show next
        let wantedId = null;
        let edited = null;      // id the environment editor holds: its data comes from there
        let mesh = null;
        let visible = true;
        let counts = { clouds: 0, puffs: 0, planes: 0 };
        // The planes as they are found: the values of each (of all FIELDS), how far it is, and their order.
        let found = new Float32Array(MIN_INSTANCES * VALUES);
        let distances = new Float32Array(MIN_INSTANCES);
        let order = new Uint32Array(MIN_INSTANCES);

        function makeGeometry(capacity) {
            const geometry = new InstancedBufferGeometry();
            geometry.index = PLANE.index;
            for (const name of ['position', 'uv']) geometry.setAttribute(name, PLANE.getAttribute(name));
            for (const name of FIELDS) {
                const buffer = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
                buffer.setUsage(DynamicDrawUsage);
                geometry.setAttribute(name, buffer);
            }
            geometry.instanceCount = 0;
            return geometry;
        }

        function build() {
            const env = store.env;
            const material = cloudMaterial(makeCloudPictures(renderer), u, {
                sun: uniform(env.uniforms.sun), fog: uniform(env.uniforms.fog), ambient: uniform(env.uniforms.ambient),
                sunPosition: uniform(env.sun.position),
            });
            mesh = new Mesh(makeGeometry(size.capacity), material);
            mesh.frustumCulled = false;
            mesh.renderOrder = -1; // before other see-through things: effects are nearly always in front of clouds
            mesh.visible = visible;
            scene.add(mesh);
        }

        function makeRoom(count) {
            if (count < distances.length) return;
            const larger = (array) => { const next = new array.constructor(array.length * 2); next.set(array); return next; };
            found = larger(found);
            distances = larger(distances);
            order = larger(order);
        }

        function put(index, distance, px, py, pz, half, x, y, z, radius, a, b, c, d, nx, ny, nz, opacity) {
            makeRoom(index);
            distances[index] = distance;
            const f = found, i = index * VALUES;
            f[i] = px; f[i + 1] = py; f[i + 2] = pz; f[i + 3] = half;
            f[i + 4] = x; f[i + 5] = y; f[i + 6] = z; f[i + 7] = radius;
            f[i + 8] = a; f[i + 9] = b; f[i + 10] = c; f[i + 11] = d;
            f[i + 12] = nx; f[i + 13] = ny; f[i + 14] = nz; f[i + 15] = opacity;
        }

        function sort(camera) {
            lastPosition.copy(camera.position);
            sortedDrift[0] = drift[0];
            sortedDrift[1] = drift[1];
            const eye = camera.position;
            let count = 0, clouds = 0, puffCount = 0;
            params.layers.forEach((layer, l) => {
                cloudsAround(layer, l * 16, eye.x, eye.z, params.range, drift, (x, y, z, radius, turn, shapeIndex, opacity) => {
                    clouds++;
                    const away = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
                    const near = params.detail * radius;
                    if (away > near - MOVED) {
                        put(count++, away, x, y, z, radius / FILL, x, y, z, radius, pictureRow(shapeIndex), turn, 0, 0, 0, 0, 0, -opacity);
                    }
                    if (away < near * PUFFS_FROM + MOVED) {
                        const c = Math.cos(turn), s = Math.sin(turn);
                        for (const puff of cloudShapes[shapeIndex].puffs) {
                            const px = x + (puff.x * c + puff.z * s) * radius, py = y + puff.y * radius, pz = z + (puff.z * c - puff.x * s) * radius;
                            const n = puff.normal;
                            put(count++, Math.hypot(px - eye.x, py - eye.y, pz - eye.z),
                                px, py, pz, puff.radius * radius, x, y, z, radius, puff.sprite, puff.spin, puff.height, puff.radius,
                                n[0] * c + n[2] * s, n[1], n[2] * c - n[0] * s, opacity);
                            puffCount++;
                        }
                    }
                });
            });
            for (let i = 0; i < count; i++) order[i] = i;
            order.subarray(0, count).sort((a, b) => distances[b] - distances[a]);

            const capacity = size.fit(count, performance.now() / 1000);
            if (capacity !== size.capacity) {
                size.set(capacity);
                const old = mesh.geometry;
                mesh.geometry = makeGeometry(capacity);
                old.dispose();
            }
            FIELDS.forEach((name, f) => {
                const buffer = mesh.geometry.getAttribute(name);
                for (let i = 0; i < count; i++) {
                    for (let k = 0; k < 4; k++) buffer.array[i * 4 + k] = found[order[i] * VALUES + f * 4 + k];
                }
                buffer.clearUpdateRanges();
                buffer.addUpdateRange(0, count * 4);
                buffer.needsUpdate = count > 0;
            });
            mesh.geometry.instanceCount = count;
            counts = { clouds, puffs: puffCount, planes: count };
        }

        /** Shows these values (the data of a world:Clouds document) at once. */
        function applyParams(data) {
            params = data;
            u.detail.value = data.detail;
            u.range.value = data.range;
            u.tint.value.set(data.tint);
            for (const key of ['sun', 'sky', 'haze', 'rim', 'shade']) u[key].value = data.light[key];
            lastPosition.x = Infinity;
        }

        /** Changes to the clouds of a document: the ones there fade out first. */
        function show(id) {
            wantedId = id || DEFAULT_DOC;
        }

        const docs = {}; // id -> data, null while it loads
        function dataOf(id) {
            if (!(id in docs)) {
                docs[id] = null;
                loadDoc(id, (data) => {
                    docs[id] = data;
                    if (id === docId && id !== edited) applyParams(data);
                });
            }
            return docs[id];
        }

        let last = performance.now();
        function update(camera) {
            const now = performance.now();
            const seconds = Math.min((now - last) / 1000, 0.1);
            last = now;
            const wanted = dataOf(wantedId);
            if (docId !== wantedId && wanted) {
                u.shown.value = params ? Math.max(0, u.shown.value - seconds * 2 / SWITCH_SECONDS) : 0;
                if (u.shown.value === 0) {
                    docId = wantedId;
                    applyParams(wanted);
                }
            } else if (params) {
                u.shown.value = Math.min(1, u.shown.value + seconds * 2 / SWITCH_SECONDS);
            }
            if (!params) return;
            if (mesh === null) {
                if (!getSetup().rendererReady) return;
                build();
            }
            const wind = params.wind;
            const towards = wind.direction * Math.PI / 180;
            drift[0] += Math.sin(towards) * wind.speed * seconds;
            drift[1] += Math.cos(towards) * wind.speed * seconds;
            if (!visible) return;
            const blown = Math.hypot(drift[0] - sortedDrift[0], drift[1] - sortedDrift[1]);
            if (camera.position.distanceTo(lastPosition) + blown > MOVED) sort(camera);
            u.fog.value = scene.fog ? scene.fog.density : 0;
            u.drift.value.set(drift[0] - sortedDrift[0], 0, drift[1] - sortedDrift[1]);
        }

        show(null);
        addCameraCallback(update);

        this.call = {
            show: show,
            applyParams: applyParams,
            /** The editor's hold on a document: what is saved or reloaded meanwhile does not replace what it shows. */
            setEdited: (id, data) => { edited = id; if (id) docs[id] = data; },
            setVisible: (on) => { if (on === visible) return; visible = on; if (mesh) mesh.visible = on; lastPosition.x = Infinity; },
            getDocId: () => docId,
            getCounts: () => counts,
        };
    }
}

export { EnvironmentClouds, DEFAULT_DOC };
