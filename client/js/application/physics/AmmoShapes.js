import {MATH} from "../MATH.js";

// Ammo collision shapes: primitives, compounds, convex hulls and triangle meshes from model buffers, and terrain
// heightfields. AmmoAPI hands the Ammo module over with setShapesAmmo once it is loaded.

let Ammo;

function setShapesAmmo(ammo) {
    Ammo = ammo;
}

function ammoBoxShape(w, h, l) {
    return new Ammo.btBoxShape(new Ammo.btVector3(w * 0.5, h * 0.5, l * 0.5));
}

function ammoCylinderShape(w, h, l) {
    return new Ammo.btCylinderShape(new Ammo.btVector3(w * 0.5, l * 0.5, h * 1));
}

/** A capsule or cylinder along y; length: of the whole shape, a capsule's round ends included. */
function ammoTrunkShape(shape, radius, length) {
    if (shape === 'capsule') return new Ammo.btCapsuleShape(radius, length - 2 * radius);
    return new Ammo.btCylinderShape(new Ammo.btVector3(radius, length * 0.5, radius));
}

/** Primitives of a tree as one shape: the first at its origin, the others at their position and quaternion. */
function ammoTrunkShapes(primitives) {
    const parts = primitives.map(({shape, radius, length}) => ammoTrunkShape(shape, radius, length));
    if (parts.length === 1) return parts[0];
    const compound = new Ammo.btCompoundShape();
    const transform = new Ammo.btTransform();
    const origin = new Ammo.btVector3(0, 0, 0), rotation = new Ammo.btQuaternion(0, 0, 0, 1);
    primitives.forEach(({position, quaternion}, i) => {
        transform.setIdentity();
        if (i > 0) {
            origin.setValue(position.x, position.y, position.z);
            rotation.setValue(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
            transform.setOrigin(origin);
            transform.setRotation(rotation);
        }
        compound.addChildShape(transform, parts[i]);
    });
    for (const made of [transform, origin, rotation]) Ammo.destroy(made);
    compound.parts = parts;
    return compound;
}

function ammoSphereShape(r) {
    return new Ammo.btSphereShape(r);
}

/** A primitive from a physical shape entry: sphere (size), cylinder or box (scale [x, y, z]), compound (children). */
function createPrimitiveShape(bodyParams) {
    const scale = bodyParams.scale;
    switch (bodyParams.shape) {
        case 'sphere': return ammoSphereShape(bodyParams.size);
        case 'cylinder': return ammoCylinderShape(scale[0], scale[1], scale[2]);
        case 'box': return ammoBoxShape(scale[0], scale[1], scale[2]);
        case 'compound': return ammoCompoundShape(bodyParams.children);
    }
    return undefined;
}

const zeroPos = [0, 0, 0];
const zeroQuat = [0, 0, 0, 1];

/** A compound of child entries (pos, rot); convex children are added when their model buffer arrives. */
function ammoCompoundShape(children) {
    return addCompoundChildren(new Ammo.btCompoundShape(), children);
}

function addCompoundChildren(compoundShape, children) {
    for (let i = 0; i < children.length; i++) {
        const offset = children[i].pos || zeroPos;
        const quat = MATH.quatFromRotArray(children[i].rot || zeroQuat);
        const rotation = new Ammo.btQuaternion(quat.x, quat.y, quat.z, quat.w);
        const position = new Ammo.btVector3(offset[0], offset[1], offset[2]);
        if (children[i].shape === 'convex') {
            AmmoAPI.getGeoBuffer(children[i].asset, function(buffer) {
                compoundShape.addChildShape(new Ammo.btTransform(rotation, position), createConvexHullFromBuffer(buffer));
            });
        } else {
            compoundShape.addChildShape(new Ammo.btTransform(rotation, position), createPrimitiveShape(children[i]));
        }
    }
    return compoundShape;
}

/** cb(a, b, c) for each triangle of a flat position buffer (9 floats per triangle), with reused btVector3s. */
function forEachTriangle(buffer, cb) {
    const a = new Ammo.btVector3(0, 0, 0), b = new Ammo.btVector3(0, 0, 0), c = new Ammo.btVector3(0, 0, 0);
    for (let i = 0; i < buffer.length; i += 9) {
        a.setX(buffer[i]); a.setY(buffer[i + 1]); a.setZ(buffer[i + 2]);
        b.setX(buffer[i + 3]); b.setY(buffer[i + 4]); b.setZ(buffer[i + 5]);
        c.setX(buffer[i + 6]); c.setY(buffer[i + 7]); c.setZ(buffer[i + 8]);
        cb(a, b, c);
    }
}

function createConvexHullFromBuffer(buffer) {
    const hull = new Ammo.btConvexHullShape();
    forEachTriangle(buffer, function(a, b, c) {
        hull.addPoint(a, true);
        hull.addPoint(b, true);
        hull.addPoint(c, true);
    });
    hull.setMargin(0.000001);
    return hull;
}

function createTriMeshFromBuffer(buffer) {
    const mesh = new Ammo.btTriangleMesh();
    forEachTriangle(buffer, function(a, b, c) {
        mesh.addTriangle(a, b, c, true);
    });
    return new Ammo.btBvhTriangleMeshShape(mesh, true, true);
}

// Heightfield shapes by key: { shape, data (Ammo heap pointer) }. A key's shape and its height data are made once;
// later calls with the key rewrite its heights.
const heightFieldShapes = {};
// Height data blocks of released shapes, by byte size, for the next shape of that size: the Ammo build has _malloc
// but no _free, so blocks are reused instead of freed (terrain chunks are all one size).
const freeHeightData = new Map();

function allocHeightData(bytes) {
    const pool = freeHeightData.get(bytes);
    return pool && pool.length ? pool.pop() : Ammo._malloc(bytes);
}

/** A heightfield (square grid of heights, row-major) of side sideSize metres, for the key's dataset. */
function createTerrainShape(data, sideSize, terrainMaxHeight, terrainMinHeight, margin, shapeKey = 'default') {
    const cached = heightFieldShapes[shapeKey];
    let ammoHeightData = cached ? cached.data : null;
    let heightFieldShape = cached ? cached.shape : null;
    const terrainWidth = Math.sqrt(data.length);

    if (!ammoHeightData) {
        ammoHeightData = allocHeightData(4 * terrainWidth * terrainWidth);
        const upAxis = 1;            // Y up
        const hdt = "PHY_FLOAT";     // height data type
        const flipQuadEdges = false;
        const scale = sideSize / (terrainWidth - 1);
        heightFieldShape = new Ammo.btHeightfieldTerrainShape(
            terrainWidth, terrainWidth, ammoHeightData, 1,
            terrainMinHeight - margin, terrainMaxHeight - margin,
            upAxis, hdt, flipQuadEdges
        );
        heightFieldShape.setLocalScaling(new Ammo.btVector3(scale, 1, scale));
        heightFieldShape.setMargin(margin);
    }

    // Copy the heights into the Ammo heap (32-bit floats).
    for (let i = 0; i < data.length; i++) {
        Ammo.HEAPF32[(ammoHeightData + i * 4) >> 2] = data[i];
    }

    heightFieldShapes[shapeKey] = { shape: heightFieldShape, data: ammoHeightData, bytes: 4 * terrainWidth * terrainWidth };
    return heightFieldShape;
}

/**
 * Release a heightfield shape made by createTerrainShape: the shape is destroyed and its height data block kept for
 * the next shape of its size. Returns the shape (destroyed), or null.
 */
function releaseTerrainShape(shapeKey) {
    const cached = heightFieldShapes[shapeKey];
    if (!cached) return null;
    delete heightFieldShapes[shapeKey];
    Ammo.destroy(cached.shape);
    if (typeof Ammo._free === 'function') {
        Ammo._free(cached.data);
    } else {
        if (!freeHeightData.has(cached.bytes)) freeHeightData.set(cached.bytes, []);
        freeHeightData.get(cached.bytes).push(cached.data);
    }
    return cached.shape;
}

export {
    setShapesAmmo,
    addCompoundChildren,
    ammoBoxShape,
    ammoCompoundShape,
    ammoTrunkShapes,
    createPrimitiveShape,
    createConvexHullFromBuffer,
    createTriMeshFromBuffer,
    createTerrainShape,
    releaseTerrainShape
};
