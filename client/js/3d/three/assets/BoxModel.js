import {Box3, BoxGeometry, BufferAttribute, Color, Euler, Matrix4, Mesh, Quaternion, Vector3} from "../../../../../libs/three/Three.Core.js";
import {MeshStandardMaterial} from "three/webgpu";

// Simple things made of coloured boxes (models:BoxModel): crates, practice targets, guns to hold. One mesh each, its
// geometry shared by all that look the same.

const material = new MeshStandardMaterial({vertexColors: true, roughness: 0.75, metalness: 0.1});
const geometries = new Map(); // the document's data -> {geometry, bounds}

const move = new Matrix4();
const turn = new Quaternion();
const euler = new Euler();
const one = new Vector3(1, 1, 1);
const point = new Vector3();
const size = new Vector3();
const colour = new Color();

/** A geometry of several boxes, each with its colour. */
function build(parts) {
    const box = new BoxGeometry(1, 1, 1);
    const from = {position: box.attributes.position, normal: box.attributes.normal, index: box.index};
    const count = from.position.count;
    const position = new Float32Array(parts.length * count * 3);
    const normal = new Float32Array(position.length);
    const color = new Float32Array(position.length);
    const uv = new Float32Array(parts.length * count * 2);
    const index = new Uint16Array(parts.length * from.index.count);
    parts.forEach((part, n) => {
        move.compose(point.fromArray(part.pos), turn.setFromEuler(euler.fromArray(part.rot || [0, 0, 0])), one);
        size.fromArray(part.size);
        colour.set(part.color);
        const at = n * count * 3;
        for (let i = 0; i < count; i++) {
            point.fromBufferAttribute(from.position, i).multiply(size).applyMatrix4(move).toArray(position, at + i * 3);
            point.fromBufferAttribute(from.normal, i).applyQuaternion(turn).toArray(normal, at + i * 3);
            colour.toArray(color, at + i * 3);
        }
        for (let i = 0; i < from.index.count; i++) index[n * from.index.count + i] = from.index.getX(i) + n * count;
    });
    box.setAttribute('position', new BufferAttribute(position, 3));
    box.setAttribute('normal', new BufferAttribute(normal, 3));
    box.setAttribute('color', new BufferAttribute(color, 3));
    box.setAttribute('uv', new BufferAttribute(uv, 2));
    box.setIndex(new BufferAttribute(index, 1));
    box.clearGroups();
    box.computeBoundingBox();
    box.computeBoundingSphere();
    return {geometry: box, bounds: new Box3().copy(box.boundingBox)};
}

/** @param {object} model  the data of a models:BoxModel */
function createBoxModel(model) {
    if (!geometries.has(model)) geometries.set(model, build(model.parts));
    const {geometry, bounds} = geometries.get(model);
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.bounds = bounds;
    return mesh;
}

export {createBoxModel};
