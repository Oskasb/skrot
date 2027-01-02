// What was done to a building: where the shapes that the physics moved are now, which ones are broken, and what the others
// have lost of their hitpoints. The site keeps it while the building comes and
// goes with the camera, so a shape is made again where it was left, until a scenario loads (restoreSites).

class BuildingState {
    constructor() {
        this.doc = null;
        this.poses = new Map(); // 'structure_shape' (indices) -> {position, quaternion, falling}
        this.lost = new Map();  // key -> hitpoints
        this.broken = new Set(); // keys of the shapes that are gone
        this.isCollapsed = false; // what is left of it lies on the ground
    }

    /** The document the building is made from: another one (it was edited) has other shapes, standing as built. */
    setDocument(doc) {
        if (this.doc !== null && this.doc !== doc) this.clear();
        this.doc = doc;
    }

    get isDisturbed() {
        return this.poses.size > 0 || this.broken.size > 0;
    }

    /** Not as built, though it may look so. */
    get isTouched() {
        return this.isDisturbed || this.lost.size > 0;
    }

    isBroken(key) {
        return this.broken.has(key);
    }

    /** It is gone for good. */
    breakShape(key) {
        this.poses.delete(key);
        this.lost.delete(key);
        this.broken.add(key);
    }

    /** Takes hitpoints from a shape; returns all it has lost. */
    damage(key, hitpoints) {
        const lost = (this.lost.get(key) || 0) + hitpoints;
        this.lost.set(key, lost);
        return lost;
    }

    poseOf(key) {
        return this.poses.get(key) || null;
    }

    /** falling: it had not come to rest, and goes on when it has a body again. */
    store(key, {position, quaternion}, falling) {
        let pose = this.poses.get(key);
        if (!pose) {
            pose = {position: position.clone(), quaternion: quaternion.clone(), falling};
            this.poses.set(key, pose);
        }
        pose.position.copy(position);
        pose.quaternion.copy(quaternion);
        pose.falling = falling;
    }

    forget(key) {
        this.poses.delete(key);
    }

    /** A structure's document was edited: its shapes stand as built. */
    forgetStructure(index) {
        for (const kept of [this.poses, this.lost, this.broken]) {
            for (const key of [...kept.keys()]) if (key.startsWith(index + '_')) kept.delete(key);
        }
    }

    clear() {
        this.poses.clear();
        this.lost.clear();
        this.broken.clear();
        this.isCollapsed = false;
    }
}

export { BuildingState };
