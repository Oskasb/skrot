// What the physics did to a building: where the shapes it moved are now. The site keeps it while the building comes and
// goes with the camera, so a shape is made again where it was left, until a scenario loads (restoreSites).

class BuildingState {
    constructor() {
        this.doc = null;
        this.poses = new Map(); // 'structure_shape' (indices) -> {position, quaternion, falling}
    }

    /** The document the building is made from: another one (it was edited) has other shapes, standing as built. */
    setDocument(doc) {
        if (this.doc !== null && this.doc !== doc) this.poses.clear();
        this.doc = doc;
    }

    get isDisturbed() {
        return this.poses.size > 0;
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
        for (const key of [...this.poses.keys()]) if (key.startsWith(index + '_')) this.poses.delete(key);
    }

    clear() {
        this.poses.clear();
    }
}

export { BuildingState };
