import {Vector3} from "three";

// Who the optical landing aid of the carrier is for: the pilot of a hook aircraft. The ball stands where the pilot's
// eye in the aircraft sees it, whatever camera is used, on the ship's lamps and in the pilot's widget (DomLandingAid).

const EYE_POINT = 'CREW_VIEW_PILOT';
const HOOK_DYNAMIC = 'DYNAMIC_HOOK';

const eye = new Vector3();
let ship = null;

/** The carrier to land on (null: none). */
function setLandingShip(piece) {
    ship = piece;
}

function getLandingShip() {
    return ship;
}

/** The pilot's eye of a piece in the world, or null when it is no aircraft with a hook. Shared vector. */
function landingEye(piece) {
    if (!piece || piece.closed || !piece.assetInstance || !piece.assetInstance.getControlDynamic(HOOK_DYNAMIC)) return null;
    const obj3d = piece.getObj3d();
    const point = piece.getDynamicPoint(EYE_POINT);
    if (!point) return eye.copy(obj3d.position);
    return eye.fromArray(point.json.pos).applyQuaternion(obj3d.quaternion).add(obj3d.position); // points are in metres
}

/**
 * The ball as the piece's pilot sees it, or null without a carrier.
 * @param {object|null} out  what the last call returned, to save garbage
 * @returns {{state, cells, centre}}  state: LandingAid.solve; cells of the ball, and the one level with the datums
 */
function landingView(piece, out) {
    const aid = ship && !ship.closed && ship.lights && ship.lights.landingAid;
    const from = aid && landingEye(piece);
    if (!from) return null;
    const view = out || {state: aid.createState()};
    aid.solve(ship.getObj3d(), from, view.state);
    view.cells = aid.cells.length;
    view.centre = aid.centre;
    return view;
}

export {setLandingShip, getLandingShip, landingEye, landingView}
