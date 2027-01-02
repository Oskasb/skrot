import {Vector3} from "../../../../libs/three/Three.Core.js";
import {alongRunway, nearerEnd} from "../../application/utils/LandingRunway.js";
import {findPiece} from "../pieces/ActivePieces.js";
import {terrainAt} from "../../3d/three/terrain/TerrainData.js";

// A place of a story (the "places" of a story:Narrative): a point, a runway, or the deck of a ship that sails. What a
// marker points at is, for a runway, the threshold the player would land over.

const DECK = {length: 340, height: 8}; // m: of the ship, and over the sea that counts as on its deck
const RUNWAY_MARGIN = 300;  // m past its ends that still count as on it: the paved overrun

class StoryPlace {
    constructor(config) {
        this.config = config;
        this.label = config.label;
        this.position = new Vector3();
        if (config.pos) this.position.fromArray(config.pos);
    }

    /** @param {Vector3} from  where the player is */
    getMarkerPos(from) {
        const {runway, ship} = this.config;
        const piece = ship && findPiece(ship);
        if (piece) this.position.copy(piece.getPos()).setY(piece.getPos().y + DECK.height);
        if (runway) {
            const [x, z] = runway.ends[nearerEnd(runway, from.x, from.z)];
            this.position.set(x, 0, z);
            this.position.y = terrainAt(this.position);
        }
        return this.position;
    }

    /** Whether someone at a position with a course (unit vector) is on the final approach: within metres and degrees. */
    isLinedUp(position, course, metres, degrees) {
        const {runway} = this.config;
        const way = alongRunway(runway, nearerEnd(runway, position.x, position.z), position.x, position.z);
        const limit = Math.tan(degrees / 180 * Math.PI);
        const ahead = course.x * way.dir[0] + course.z * way.dir[1];
        const aside = Math.abs(course.x * way.dir[1] - course.z * way.dir[0]);
        return way.before > 0 && way.before < metres
            && Math.abs(way.aside) < runway.width / 2 + way.before * limit
            && ahead > 0 && aside < ahead * limit;
    }

    /** How fast the place itself goes: a ship. */
    getVelocity(out) {
        const piece = this.config.ship && findPiece(this.config.ship);
        return piece ? out.copy(piece.assetInstance.getAssetBodyVelocity()) : out.set(0, 0, 0);
    }

    isOn(position) {
        const {runway, ship} = this.config;
        if (ship) {
            const piece = findPiece(ship);
            return !!piece && Math.hypot(position.x - piece.getPos().x, position.z - piece.getPos().z) < DECK.length / 2
                && position.y > DECK.height;
        }
        const way = alongRunway(runway, 0, position.x, position.z);
        return Math.abs(way.aside) < runway.width / 2
            && -way.before > -RUNWAY_MARGIN && -way.before < way.length + RUNWAY_MARGIN;
    }
}

export {StoryPlace};
