import {Quaternion, Vector3} from "../../../../libs/three/Three.Core.js";
import {ENUMS} from "../../application/ENUMS.js";
import {getGameWorld} from "../../application/utils/GameUtils.js";
import {isPressed} from "../../application/ui/input/KeyboardState.js";
import {DomWorldButtonLayer} from "../../application/ui/dom/DomWorldButtonLayer.js";
import {activePieces} from "../pieces/ActivePieces.js";
import {getCamera, getCameraCursor} from "../../3d/three/ThreeContext.js";
import {addPrerenderCallback} from "../../application/utils/FrameCallbacks.js";
import {jsonAsset} from "../../application/utils/AssetUtils.js";

// Getting in and out of vehicles. A vehicle can be boarded when it has a SEAT_PILOT point (vehicles:Point; where the
// driver's hips are, facing the point's +Z).
//
//   - A vehicle the player controls has a driver (a character piece) in its seat; one without gets a new pilot.
//   - INPUT_EXIT of the vehicle puts the driver on the ground next to it and gives the player the character. Only on
//     its wheels and about standing still over the ground or deck; STATUS_CAN_EXIT tells the exit button.
//   - A vehicle nobody sits in is parked: gear down, brake on. Its parking brake stays on until the next driver opens
//     the throttle (an F-14's idling engines would move it).
//   - A character near such a vehicle, with its hands free, gets an "Enter" button at the seat (or presses ENTER_KEY).
//
// Distances and speeds: boarding.json (game:Boarding).

const SEAT_POINT = 'SEAT_PILOT';
const DRIVER_PIECE = 'piece_pilot';
const ENTER_KEY = 'x';          // the exit button's key too (ui_exit)
const CHECK_FRAMES = 10;        // how often that is looked for
const RELEASED_FRAMES = 3;      // the exit control has to be let go this long after getting in: it follows the key late

// What a parked vehicle has its controls at. When it is left the others go to 0; trims and wing sweep stay, and so do inputs
// that hold their position ("rate" targets of the UI: a tank's turret and gun).
const PARKED_CONTROLS = {INPUT_BRAKE:1, INPUT_GEAR:1};
const KEPT_CONTROLS = /TRIM|SWEEP/;

const side = new Vector3();
const forward = new Vector3();
const seatPos = new Vector3();
const tempVec = new Vector3();
const seatQuat = new Quaternion();

function seatOf(piece) {
    return piece.json && !piece.json['character'] ? piece.getDynamicPoint(SEAT_POINT) : null;
}

function isCharacter(piece) {
    return !!(piece && piece.json && piece.json['character']);
}

class VehicleBoarding {
    constructor(player) {
        const exitSpot = {found:false, position:new Vector3(), velocity:new Vector3()};
        const enterButtons = [];    // {piece, getPos, getLabel}: the elements of the button layer
        let current = null;         // the player's piece last frame
        let frame = 0;
        let released = 0;           // frames the exit control has been let go since the player got in
        let keyDown = false;
        let rules = null;           // boarding.json
        jsonAsset('boarding', (json) => { rules = json; });

        const buttonLayer = new DomWorldButtonLayer();
        buttonLayer.initWorldButtonLayer(enterButtons, 'Enter', (e) => {
            const button = e.target.value;
            if (button && enterButtons.includes(button)) enter(button.piece);
        });

        // ------------------------------------------------------------------------------ driver

        function seat(driver, vehicle) {
            driver.vehicle = vehicle;
            vehicle.driver = driver;
            driver.assetInstance.sit(vehicle.assetInstance, seatOf(vehicle));
        }

        function bringDriver(vehicle) {
            vehicle.driverLoading = true;
            getGameWorld().call.loadGamePiece(DRIVER_PIECE, (driver) => {
                vehicle.driverLoading = false;
                if (!vehicle.driver && activePieces.includes(vehicle)) seat(driver, vehicle);
                else driver.closeControllablePiece();
            }, vehicle.getPos().toArray(), [0, 0, 0]);
        }

        // ------------------------------------------------------------------------------ out

        function onWheels(vehicle) {
            return vehicle.getObj3d().userData.attachedToPoint === null // not on a catapult
                && vehicle.getAssetInstanceStatus(ENUMS.InstanceStatus.WEIGHT_ON_WHEELS) === 1;
        }

        /** A place to stand beside the seat, left side first, that moves along with the vehicle. */
        function findExit(vehicle) {
            exitSpot.found = false;
            if (!vehicle.driver || !onWheels(vehicle)) return;
            const point = seatOf(vehicle);
            point.updateDynamicPoint();
            seatPos.copy(point.getPos());
            side.set(1, 0, 0).applyQuaternion(vehicle.getObj3d().quaternion).setY(0).normalize();
            const body = vehicle.getAmmoBody();
            const characterBody = vehicle.driver.assetInstance.body;
            for (const sign of [1, -1]) {
                for (let d = rules.exit.from; d <= rules.exit.to; d += rules.exit.step) {
                    tempVec.copy(seatPos).addScaledVector(side, sign * d);
                    if (!characterBody.findStand(tempVec, rules.exit.look_down, body, exitSpot.position, exitSpot.velocity)) continue;
                    exitSpot.found = vehicle.assetInstance.getAssetBodyVelocity().distanceTo(exitSpot.velocity) < rules.still_speed;
                    return;
                }
            }
        }

        function holdsPosition(vehicle, id) {
            return Object.values(vehicle.ui).some((ui) => (ui.config['input_targets'] || []).some((t) => t.target === id && typeof t.rate === 'number'));
        }

        function leaveControls(vehicle) {
            for (const id in vehicle.inputs) {
                if (!KEPT_CONTROLS.test(id) && !holdsPosition(vehicle, id)) vehicle.restInput(id, PARKED_CONTROLS[id] || 0);
            }
        }

        function exit(vehicle) {
            const driver = vehicle.driver;
            findExit(vehicle);
            if (!exitSpot.found) return;
            forward.set(0, 0, 1).applyQuaternion(vehicle.getObj3d().quaternion);
            leaveControls(vehicle);
            vehicle.driver = null;
            driver.vehicle = null;
            driver.assetInstance.stand(exitSpot.position, Math.atan2(forward.x, forward.z), exitSpot.velocity);
            player.call.switchControllable(driver);
        }

        // ------------------------------------------------------------------------------ in

        function canEnter(character, vehicle) {
            const point = seatOf(vehicle);
            if (!point || character.assetInstance.held || vehicle.driver || vehicle.driverLoading || !vehicle.getAmmoBody() || !onWheels(vehicle)) return false;
            point.updateDynamicPoint();
            const feet = character.getObj3d().position, to = point.getPos();
            return Math.hypot(to.x - feet.x, to.z - feet.z) < rules.enter.distance
                && Math.abs(to.y - feet.y) < rules.enter.height
                && vehicle.assetInstance.getAssetBodyVelocity().distanceTo(character.assetInstance.body.ground.velocity) < rules.still_speed;
        }

        function enter(vehicle) {
            const driver = player.call.getPlayerControllable();
            if (!isCharacter(driver) || !canEnter(driver, vehicle)) return;
            enterButtons.length = 0;
            seat(driver, vehicle);
            // The F-14's throttle starts fully open, for the catapult.
            for (const id of ['INPUT_BRAKE', 'INPUT_POWER']) {
                if (vehicle.inputs[id]) vehicle.restInput(id, 0);
            }
            player.call.switchControllable(vehicle);
        }

        function updateEnterButtons(character) {
            for (let i = enterButtons.length - 1; i >= 0; i--) {
                if (!character || !activePieces.includes(enterButtons[i].piece) || !canEnter(character, enterButtons[i].piece)) enterButtons.splice(i, 1);
            }
            if (!character) return;
            for (const piece of activePieces) {
                if (enterButtons.some((b) => b.piece === piece) || !canEnter(character, piece)) continue;
                enterButtons.push({piece, getPos:() => seatOf(piece).getPos(), getLabel:() => 'Enter'});
            }
        }

        function nearest(character) {
            const distance = (b) => b.getPos().distanceToSquared(character.getObj3d().position);
            return enterButtons.reduce((best, b) => best === null || distance(b) < distance(best) ? b : best, null);
        }

        // ------------------------------------------------------------------------------ frame

        /** Vehicles are watched from far away: bring the camera to the character. */
        function approachCamera() {
            const camera = getCamera(), target = getCameraCursor().getPos();
            tempVec.subVectors(camera.position, target);
            if (tempVec.length() > rules.walk_camera) camera.position.copy(target).add(tempVec.setLength(rules.walk_camera));
        }

        /** Parks a vehicle that came into the world without a driver, once its controls have loaded. */
        function parkControls(vehicle) {
            const ids = Object.keys(PARKED_CONTROLS).filter((id) => vehicle.inputs[id]);
            if (!ids.every((id) => vehicle.controlStates[id])) return;
            for (const id of ids) vehicle.restInput(id, PARKED_CONTROLS[id]);
            vehicle.controlsParked = true;
        }

        /** Of its lever, or of its engine where the stick moves that too (a car). */
        function openThrottle(vehicle) {
            const engine = vehicle.assetInstance.status.getStatus(ENUMS.InstanceStatus.STATUS_THROTTLE) || 0;
            return Math.max(Math.abs(vehicle.getInputState('INPUT_POWER')), Object.keys(vehicle.propulsion).length ? 0 : Math.abs(engine));
        }

        function updateParked(playerPiece) {
            for (const vehicle of activePieces) {
                if (!vehicle.assetInstance || !seatOf(vehicle)) continue;
                if (vehicle !== playerPiece && !vehicle.driver) {
                    vehicle.parked = true;
                    if (!vehicle.controlsParked) parkControls(vehicle);
                } else if (!vehicle.inputs['INPUT_POWER'] || openThrottle(vehicle) > rules.open_throttle) vehicle.parked = false;
                vehicle.assetInstance.status.setStatusKey(ENUMS.InstanceStatus.PARKING_BRAKE, vehicle.parked ? 1 : 0);
            }
        }

        function update() {
            if (!rules) return; // not loaded yet
            frame++;
            const piece = player.call.getPlayerControllable();
            updateParked(piece);
            const key = isPressed(ENTER_KEY) === true;
            const keyPressed = key && !keyDown;
            keyDown = key;
            if (!piece || !piece.assetInstance) {
                updateEnterButtons(null);
                current = piece;
                return;
            }
            if (piece !== current) {
                current = piece;
                released = 0;
                if (isCharacter(piece)) approachCamera();
            }

            if (isCharacter(piece)) {
                updateEnterButtons(piece);
                if (keyPressed && enterButtons.length) enter(nearest(piece).piece);
                return;
            }
            updateEnterButtons(null);
            if (!seatOf(piece) || !piece.getAmmoBody()) return;
            if (!piece.driver && !piece.driverLoading) bringDriver(piece);
            if (!piece.inputs['INPUT_EXIT']) return;
            if (frame % CHECK_FRAMES === 0) {
                findExit(piece);
                piece.setStatusKey(ENUMS.ControllableStatus.STATUS_CAN_EXIT, exitSpot.found ? 1 : 0);
            }
            // The target: the value itself is eased and would still rise after a short press.
            const pressed = piece.inputs['INPUT_EXIT'].state.targetValue > 0.5;
            if (released < RELEASED_FRAMES) {
                released = pressed || key ? 0 : released + 1;
            } else if (pressed) {
                released = 0;
                exit(piece);
            }
        }

        addPrerenderCallback(update);

        this.call = {enter, exit, getEnterButtons:() => enterButtons};
    }
}

export {VehicleBoarding}
