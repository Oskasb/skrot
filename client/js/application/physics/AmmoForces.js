// Forces and impulses on bodies.

import {ACTIVATION_STATE as STATE} from "./AmmoConstants.js";
import {VECTOR_AUX, VECTOR_AUX2} from "./AmmoAux.js";

function forceAtPointToBody(forceVec3, pointVec, body) {

    let dead = body.isStaticObject();

    if (!dead) {

        body.activate();

        VECTOR_AUX.setX(forceVec3.x);
        VECTOR_AUX.setY(forceVec3.y);
        VECTOR_AUX.setZ(forceVec3.z);

        VECTOR_AUX2.setX(pointVec.x );
        VECTOR_AUX2.setY(pointVec.y );
        VECTOR_AUX2.setZ(pointVec.z );

        body.applyImpulse(VECTOR_AUX, VECTOR_AUX2) // , VECTOR_AUX2);
    //    body.applyTorque(VECTOR_AUX2);
    }
}

function forceAndTorqueToBody(forceVec3, torqueVec, body) {

    body.activate();
    body.forceActivationState(STATE.ACTIVE);

    if (forceVec3) {
        VECTOR_AUX.setX(forceVec3.x);
        VECTOR_AUX.setY(forceVec3.y);
        VECTOR_AUX.setZ(forceVec3.z);

        body.applyCentralImpulse(VECTOR_AUX);
    }

    if (torqueVec) {
        VECTOR_AUX.setX(torqueVec.x );
        VECTOR_AUX.setY(torqueVec.y );
        VECTOR_AUX.setZ(torqueVec.z );

        body.applyTorque(VECTOR_AUX);
    }

}

export {forceAtPointToBody, forceAndTorqueToBody}
