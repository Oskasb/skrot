import {Vector3} from "three";
import {getFrame} from "../../application/utils/DataUtils.js";

// Who the optical landing aid of the carrier is for: the pilot of a hook aircraft. The ball stands where the pilot's
// eye in the aircraft sees it, whatever camera is used: on the ship's lamps, in the pilot's widget (DomLandingAid) and on
// the indexer lamps of the cockpit (landingLamp).

const EYE_POINT = 'CREW_VIEW_PILOT';
const HOOK_DYNAMIC = 'DYNAMIC_HOOK';
const DECK_LIFT = 'DECK';    // the deck's part in the hook dynamic (ArrestingGear), beside the pilot's lever
const HOOK_DOWN = 0.5;       // of the lever
const ON_SLOPE = 0.5;        // cells of the ball to each side of the datums; the indexer's middle lamp stays on for twice that
const WAVE_OFF_FLASH = 0.67; // seconds, as the ship's lamps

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

/** The pilot has put the hook down (the deck may push it up again). */
function hookIsDown(piece) {
    const dynamic = piece.assetInstance && piece.assetInstance.getControlDynamic(HOOK_DYNAMIC);
    return !!dynamic && dynamic.call.getContributionWithout(DECK_LIFT) > HOOK_DOWN;
}

/**
 * Level of a cockpit lamp of the landing aid, 0..1: "high", "on" and "low" show where the ball is (two of them together
 * in between), "wave_off" flashes with the ship's. Dark with the hook up and outside the beam.
 */
function landingLamp(piece, lamp, view) {
    if (!view || !hookIsDown(piece)) return 0;
    const {ball, beam, waveOff} = view.state;
    if (waveOff) return lamp === 'wave_off' && getFrame().gameTime % WAVE_OFF_FLASH < WAVE_OFF_FLASH / 2 ? 1 : 0;
    if (beam <= 0) return 0;
    if (lamp === 'high') return ball > ON_SLOPE ? 1 : 0;
    if (lamp === 'low') return ball < -ON_SLOPE ? 1 : 0;
    return lamp === 'on' && Math.abs(ball) < ON_SLOPE * 2 ? 1 : 0;
}

export {DECK_LIFT, hookIsDown, landingLamp, setLandingShip, getLandingShip, landingEye, landingView}
