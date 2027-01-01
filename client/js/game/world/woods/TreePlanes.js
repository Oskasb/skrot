import {InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, PlaneGeometry, Texture} from "three";
import {MeshStandardNodeMaterial} from "three/webgpu";
import {
    asin, atan, attribute, cameraPosition, cameraViewMatrix, clamp, cross, float, floor, mod, normalize, positionGeometry,
    sqrt, step, texture, uv, varying, vec2, vec3, vec4
} from "three/tsl";
import {jsonAsset, loadAssetTexture} from "../../../application/utils/AssetUtils.js";
import {BufferCapacity} from "../../../3d/three/BufferCapacity.js";
import {addToScene} from "../../../3d/three/ThreeContext.js";
import {addPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

// Distant trees, each drawn as one plane that faces the camera: a draw call for all trees of a world:TreePlanes document.
//
// The plane shows a picture of the tree from the direction the camera looks at it from. Its pictures (tools/props/
// treePlanePictures.js makes them) are the cells of two textures: a row for each tree and height (degrees above the
// horizon), a column for each direction around it. The first has its colours; the second its normals as the plane
// has them (x right, y up, both 0..1) and, in blue, where the tree is.

const MIN_INSTANCES = 256;
const COVERED = 0.4;        // of a pixel: less is not drawn
const PLANE = new PlaneGeometry(1, 1);
const RADIANS = Math.PI / 180;

/** What tells trees with pictures of their own apart: a tree document's id and the components it drew. */
const treeLook = (tree, trunk, branch) => [tree, trunk, branch].join(' ');

/** For each plane: [place: x, y, z, size], [look: turn, first row, middle, radius] and [surface: metalness, roughness]. */
const ATTRIBUTES = {treePlace: 4, treeLook: 4, treeSurface: 2};

function planeMaterial(doc, colors, shapes) {
    const columns = doc.directions, rows = doc.trees.length * doc.heights.length;
    const place = attribute('treePlace', 'vec4');
    const look = attribute('treeLook', 'vec4');

    const middle = place.xyz.add(vec3(0, look.z.mul(place.w), 0));
    const toCamera = normalize(cameraPosition.sub(middle).add(vec3(0.001, 0, 0.001)));
    const right = normalize(vec3(toCamera.z, 0, toCamera.x.negate()));
    const up = cross(toCamera, right);

    let heightRow = float(0);
    const above = asin(clamp(toCamera.y, -1, 1));
    for (let i = 1; i < doc.heights.length; i++) {
        heightRow = heightRow.add(step((doc.heights[i - 1] + doc.heights[i]) / 2 * RADIANS, above));
    }
    const around = atan(toCamera.x, toCamera.z).sub(look.x).div(Math.PI * 2);
    const column = mod(floor(around.mul(columns).add(0.5)), columns);
    const cell = varying(vec2(column, look.y.add(heightRow)));
    const cellUv = vec2(cell.x.add(uv().x).div(columns), cell.y.add(uv().y.oneMinus()).div(rows));

    const material = new MeshStandardNodeMaterial();
    material.positionNode = middle.add(right.mul(positionGeometry.x).add(up.mul(positionGeometry.y)).mul(look.w.mul(place.w).mul(2)));
    const shape = texture(shapes, cellUv);
    material.colorNode = vec4(texture(colors, cellUv).rgb, 1);
    material.opacityNode = shape.b;
    material.alphaTest = COVERED;
    const lean = shape.rg.mul(2).sub(1);
    const facing = sqrt(clamp(lean.dot(lean).oneMinus(), 0, 1));
    const normal = varying(right).mul(lean.x).add(varying(up).mul(lean.y)).add(varying(toCamera).mul(facing));
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
    const surface = varying(attribute('treeSurface', 'vec2'));
    material.metalnessNode = surface.x;
    material.roughnessNode = surface.y;
    return material;
}

function pictureTexture(image) {
    const picture = new Texture(image);
    picture.flipY = false;
    picture.generateMipmaps = true;
    picture.minFilter = LinearMipmapLinearFilter;
    picture.magFilter = LinearFilter;
    picture.needsUpdate = true;
    return picture;
}

class TreePlanes {
    constructor() {
        const planes = []; // {index, values} at their places in the buffers
        const size = new BufferCapacity(MIN_INSTANCES);
        const rows = new Map(); // treeLook -> its entry in the document, and first row
        let pictures = [];
        let mesh = null;
        let setReady = null;
        /** Resolves when it has pictures. */
        this.ready = new Promise((resolve) => { setReady = resolve; });

        function makeGeometry(capacity) {
            const geometry = new InstancedBufferGeometry();
            geometry.index = PLANE.index;
            geometry.setAttribute('position', PLANE.getAttribute('position'));
            geometry.setAttribute('normal', PLANE.getAttribute('normal'));
            geometry.setAttribute('uv', PLANE.getAttribute('uv'));
            for (const name in ATTRIBUTES) {
                geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(capacity * ATTRIBUTES[name]), ATTRIBUTES[name]));
            }
            geometry.instanceCount = planes.length;
            return geometry;
        }

        function write(plane) {
            for (const name in ATTRIBUTES) {
                const buffer = mesh.geometry.getAttribute(name);
                buffer.array.set(plane.values[name], plane.index * ATTRIBUTES[name]);
                buffer.needsUpdate = true;
            }
        }

        function fitTo(needed) {
            const capacity = size.fit(needed, performance.now() / 1000);
            if (capacity === size.capacity) return;
            size.set(capacity);
            const old = mesh.geometry;
            mesh.geometry = makeGeometry(capacity);
            old.dispose();
            planes.forEach(write);
        }

        /** Shows the document's trees with these pictures: when they have loaded, and when the props tool made new ones. */
        function setPictures(doc, colorImage, shapeImage) {
            for (const picture of pictures) picture.dispose();
            pictures = [pictureTexture(colorImage), pictureTexture(shapeImage)];
            rows.clear();
            doc.trees.forEach((tree, i) => rows.set(treeLook(tree.tree, tree.trunk, tree.branch), {tree, row: i * doc.heights.length}));
            const material = planeMaterial(doc, ...pictures);
            if (mesh === null) {
                mesh = new Mesh(makeGeometry(size.capacity), material);
                mesh.frustumCulled = false;
                addToScene(mesh);
                addPrerenderCallback(() => fitTo(planes.length));
            } else {
                mesh.material.dispose();
                mesh.material = material;
            }
            setReady();
        }

        /** How tall and wide a tree of this size is at most (m); 0: there is no picture of it (yet). */
        function extentOf(look, treeSize) {
            const known = rows.get(look);
            return known ? known.tree.radius * 2 * treeSize : 0;
        }

        /** Draws a tree that stands at a position, turned around its trunk (radians). Returns what remove() takes. */
        function add(look, position, turn, treeSize) {
            const {tree, row} = rows.get(look);
            fitTo(planes.length + 1);
            const plane = {
                index: planes.length,
                values: {
                    treePlace: [position.x, position.y, position.z, treeSize],
                    treeLook: [turn, row, tree.middle, tree.radius],
                    treeSurface: [tree.metalness, tree.roughness]
                }
            };
            planes.push(plane);
            write(plane);
            mesh.geometry.instanceCount = planes.length;
            return plane;
        }

        /** The last plane takes the place of the one that goes. */
        function remove(plane) {
            const last = planes.pop();
            if (last !== plane) {
                last.index = plane.index;
                planes[last.index] = last;
                write(last);
            }
            mesh.geometry.instanceCount = planes.length;
        }

        this.call = {
            setPictures:setPictures,
            extentOf:extentOf,
            add:add,
            remove:remove,
            setVisible:(visible) => { if (mesh) mesh.visible = visible; },
            getCount:() => planes.length
        }
    }
}

const loaded = {};

/** The planes of a document: they have no trees until its pictures have loaded. */
function treePlanes(id, load = true) {
    if (loaded[id]) return loaded[id];
    const planes = loaded[id] = new TreePlanes();
    if (load) {
        jsonAsset(id, (doc) => {
            loadAssetTexture(doc['color_texture'], (colors) => {
                loadAssetTexture(doc['shape_texture'], (shapes) => planes.call.setPictures(doc, colors.bitmap, shapes.bitmap));
            });
        });
    }
    return planes;
}

export { treeLook, treePlanes };
