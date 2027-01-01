import {getGamePlayer} from "../../application/utils/GameUtils.js";
import {ENUMS} from "../../application/ENUMS.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {getSetting} from "../../application/utils/StatusUtils.js";
import {debugDrawControllable} from "../../application/utils/DebugUtils.js";
import {MATH} from "../../application/MATH.js";
import {evt} from "../../application/event/evt.js";
import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {ArrestingGear} from "../pieces/ArrestingGear.js";
import {getLandingShip, landingEye, setLandingShip} from "../pieces/LandingView.js";
import {loadDoc} from "../../application/load/ConfigDocs.js";

// The carrier's thrust: its piece's carrierPropulsion doc (vehicles:Propulsion) applies force as the impulse of every
// physics step at forcePoint (body frame, at the bow below the waterline). These defaults equal propulsion_cvn65.
const CARRIER_THRUST_DEFAULT = {force: 9999999, forcePoint: [0, -4, 140]};

const carrierControls = [];

function getCvnControlById(id) {
    return MATH.getFromArrayByKeyValue(carrierControls, 'cvnId', id);
}

const splashEvt ={
    pos:new Vector3(),
    normal:new Vector3(0, 1, 0),
    velocity: new Vector3(),
    hitDot:1
}

class CarrierControl {
    constructor(cvn) {
        carrierControls.push(this);
        this.piece = cvn;
        const control = this;
        this.cvnId = cvn.getStatus(ENUMS.ControllableStatus.CONTROLLABLE_ID);

        const thrust = {force: CARRIER_THRUST_DEFAULT.force, forcePoint: CARRIER_THRUST_DEFAULT.forcePoint};
        const propulsionId = cvn.json && cvn.json['carrierPropulsion'];
        if (propulsionId) {
            loadDoc(propulsionId, function(propulsion) {
                thrust.force = propulsion.force;
                thrust.forcePoint = propulsion.forcePoint || CARRIER_THRUST_DEFAULT.forcePoint;
            });
        } else {
            console.warn('Carrier piece has no carrierPropulsion: using the default thrust');
        }

        // The landing aid's ball is for the aircraft the player flies.
        setLandingShip(cvn);
        function playerLandingEye() {
            return landingEye(getGamePlayer().call.getPlayerControllable());
        }

        let arrestingGear = null;
        if (cvn.json && cvn.json['arrestingGear']) {
            loadDoc(cvn.json['arrestingGear'], function(config) {
                if (!cvn.closed) arrestingGear = new ArrestingGear(cvn, config);
            });
        }

        function getArrestingGear() {
            return arrestingGear;
        }

        function playerControl(bool) {
            if (bool === true) {
                getGamePlayer().call.setPlayerActiveControllable(cvn);
            }
        }

        function setInstanceStatus(key, value) {
            cvn.assetInstance.status.setStatusKey(key, value);
        }

        function activateCatapultPoint(point, ctrlPiece) {

            function onEnded() {
                ctrlPiece.assetInstance.call.detachFromPoint();
            }

            point.call.transitionPosForward(95, 3.0, onEnded)

        }

        // The lights: groups by id (setGroupLevel), and the optical landing aid (null until the lights have loaded).
        function getLights() {
            return cvn.lights;
        }

        function getLandingAid() {
            return cvn.lights && cvn.lights.landingAid || null;
        }

        // How an approach to this carrier stands for a world position, see LandingAid.solve.
        function solveApproach(position, state) {
            const aid = getLandingAid();
            return aid ? aid.solve(cvn.getObj3d(), position, state) : null;
        }

        function setWaveOff(bool) {
            const aid = getLandingAid();
            if (aid) aid.setWaveOff(bool);
        }

        this.call = {
            getLights:getLights,
            getLandingAid:getLandingAid,
            getArrestingGear:getArrestingGear,
            solveApproach:solveApproach,
            setWaveOff:setWaveOff,
            playerControl:playerControl,
            setInstanceStatus:setInstanceStatus,
            activateCatapultPoint:activateCatapultPoint,
            close:close
        }

        /** Takes the carrier out of the world. */
        function close() {
            AmmoAPI.unregisterPhysicsStepCallback(updatePhys);
            MATH.splice(carrierControls, control);
            if (arrestingGear) arrestingGear.close();
            if (getLandingShip() === cvn) setLandingShip(null);
            cvn.closeControllablePiece();
        }

        function updatePhys() {
            cvn.assetInstance.status.setStatusKey(ENUMS.InstanceStatus.RADAR_SPIN, getFrame().gameTime)
            if (cvn.lights) cvn.lights.getLandingEye = playerLandingEye;
            let obj3d = cvn.getObj3d();
            let body = obj3d.userData.body;
            // The carrier faces +Z like every vehicle: it is pushed forward, at the bow below the waterline.
            ThreeAPI.tempVec3.set(0, 0, thrust.force);
            ThreeAPI.tempVec3.applyQuaternion(obj3d.quaternion);
            ThreeAPI.tempVec3b.set(thrust.forcePoint[0], thrust.forcePoint[1], thrust.forcePoint[2]);
            ThreeAPI.tempVec3b.applyQuaternion(obj3d.quaternion);
            //    ThreeAPI.tempVec3b.add(obj3d.position)
            AmmoAPI.applyForceAtPointToBody(ThreeAPI.tempVec3, ThreeAPI.tempVec3b, body)

            if (Math.random() < 0.2) {
                splashEvt.pos.copy(ThreeAPI.tempVec3b);
                splashEvt.pos.y = 0;
                splashEvt.pos.applyQuaternion(obj3d.quaternion);
                splashEvt.normal.set(0, 10, -100);
                splashEvt.velocity.set(0, 0, 0);
                splashEvt.normal.applyQuaternion(obj3d.quaternion);
                splashEvt.velocity.applyQuaternion(obj3d.quaternion);
                evt.dispatch(ENUMS.Event.SPLASH_OCEAN, splashEvt)
            }

            if (getSetting(ENUMS.Settings.SHOW_PIECE_POINTS) === 1) {
                debugDrawControllable(cvn);
            }
        }

        AmmoAPI.registerPhysicsStepCallback(updatePhys)
    }

}

function getCarrierControl(id) {
    if (!id) {
        return carrierControls[0]
    } else {
        return getCvnControlById(id)
    }
}

export {
    CarrierControl,
    getCarrierControl
}