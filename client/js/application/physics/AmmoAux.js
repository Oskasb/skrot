// The Ammo library once it has loaded, and its objects that the physics files reuse for passing values.

let Ammo;
let TRANSFORM_AUX;
let QUAT_AUX;
let VECTOR_AUX;
let VECTOR_AUX2;

/** Before anything else of the physics. */
function setAmmo(ammo) {
    Ammo = ammo;
    TRANSFORM_AUX = new Ammo.btTransform();
    VECTOR_AUX = new Ammo.btVector3();
    VECTOR_AUX2 = new Ammo.btVector3();
    QUAT_AUX = new Ammo.btQuaternion();
}

/** Set an Ammo transform's origin from a position {x, y, z}. */
function setBtOrigin(trx, p) {
    const origin = trx.getOrigin();
    origin.setX(p.x);
    origin.setY(p.y);
    origin.setZ(p.z);
}

/** QUAT_AUX = a quaternion {x, y, z, w} (for transform.setRotation). */
function setQuatAux(q) {
    QUAT_AUX.setX(q.x);
    QUAT_AUX.setY(q.y);
    QUAT_AUX.setZ(q.z);
    QUAT_AUX.setW(q.w);
}

export {Ammo, TRANSFORM_AUX, QUAT_AUX, VECTOR_AUX, VECTOR_AUX2, setAmmo, setBtOrigin, setQuatAux}
