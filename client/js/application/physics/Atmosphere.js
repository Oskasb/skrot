import {MATH} from "../MATH.js";
import {getAtmosphere} from "./PhysicsConfig.js";

// Atmosphere values from the atmosphere doc (config:physics:Atmosphere; code defaults until it loads).
// The air density curve used by the lift (and the fog) is still MATH.curves.densityByAlt.

const atmosphere = getAtmosphere();

/** Mach number of a speed (m/s) at an altitude (m): the speed of sound falls off with altitude by machByAlt. */
function machAtAltitude(mps, alt) {
    return mps / atmosphere.speedOfSound / MATH.valueFromCurve(alt || 0, atmosphere.machByAlt);
}

export { machAtAltitude }
