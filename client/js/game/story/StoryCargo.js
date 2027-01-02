import {Vector3} from "../../../../libs/three/Three.Core.js";
import {addToScene} from "../../3d/three/ThreeContext.js";
import {createBoxModel} from "../../3d/three/assets/BoxModel.js";
import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {findPiece} from "../pieces/ActivePieces.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";

// Things of a story the player carries by hand from one place to another (the "cargo" of a story:Narrative). While the
// state asks for it ("carry"), walking up to the pile takes one and walking up to the other end puts it down: in a
// vehicle, or on the ground.

const corner = new Vector3();

class StoryCargo {
    constructor(config) {
        this.config = config;
        this.label = config.label;
        this.delivered = 0;
        this.carrier = null;    // the character (CharacterInstance) that has one in its hands
        this.pile = [];         // what is left of it
        this.stowed = [];
        this.model = null;
        this.closed = false;
        this.from = new Vector3().fromArray(config.from);
        this.to = new Vector3().fromArray(config.to);
        jsonAsset(config.model, (model) => {
            if (this.closed || this.model) return;
            this.model = model;
            for (let i = 0; i < config.count; i++) {
                const crate = createBoxModel(model);
                this.pile.push(crate);
                addToScene(crate);
            }
        });
    }

    /** Two side by side, then on top of them. */
    stackPile() {
        const ground = this.config.on_floor ? this.from.y : terrainAt(this.from);
        this.pile.forEach((crate, i) => {
            const {min, max} = crate.userData.bounds;
            const side = i % 2 ? 0.52 : -0.52;
            crate.position.set(this.from.x + side * (max.x - min.x), ground - min.y + Math.floor(i / 2) * (max.y - min.y), this.from.z);
        });
    }

    /** Where the player has to go next. */
    getMarkerPos() {
        return corner.copy(this.carrier ? this.to : this.from).setY((this.carrier ? this.to : this.from).y + 1.6);
    }

    get markerLabel() {
        return this.carrier ? this.config.to_label : this.config.from_label;
    }

    /** person: the CharacterInstance of the player while they are on foot, else null. */
    update(person) {
        if (!this.model) return;
        this.stackPile();
        if (!person) return;
        const near = (place) => Math.hypot(person.getObj3d().position.x - place.x, person.getObj3d().position.z - place.z) < this.config.reach;
        if (!this.carrier && this.pile.length && near(this.from)) {
            this.pile.pop().removeFromParent();
            this.carrier = person;
            person.hold(this.model, this.config.speed);
        } else if (this.carrier && near(this.to)) {
            this.letGo();
            this.stow(this.delivered++);
        }
    }

    stow(n) {
        const {vehicle, stow} = this.config;
        const piece = vehicle && findPiece(vehicle);
        if (!piece || !stow || !stow[n]) return;
        const crate = createBoxModel(this.model);
        const scale = piece.getObj3d().scale.x;
        crate.position.fromArray(stow[n]).divideScalar(scale);
        crate.scale.setScalar(1 / scale);
        piece.getObj3d().add(crate);
        this.stowed.push(crate);
    }

    letGo() {
        if (this.carrier) this.carrier.hold(null);
        this.carrier = null;
    }

    close() {
        this.closed = true;
        this.letGo();
        for (const crate of this.pile.concat(this.stowed)) crate.removeFromParent();
    }
}

export {StoryCargo};
