import {AmmoVehicleProcessor} from "./AmmoVehicleProcessor.js";
import {ACTIVATION_STATE} from "./AmmoConstants.js";

let wheelsMat = [
    [-0.1, 0.0, 1], [0.1, 0.0, 1],
    [-1, 0.0, -1], [1, 0.0, -1]
];

// Wheel tuning defaults; a physical doc's tuning block overrides them (front/main per wheel set, the rest for all
// wheels). The doc values of every vehicle equal these where they are written out.
const WHEEL_DEFAULTS = {
    sus_length: 2.6,            // suspension rest length, m (front/main sus_length)
    radius: 0.5,                // wheel radius, m (front/main radius)
    mass: 200000,               // sizes the default max suspension force, used only without max_sus_force
    sus_stiffness: 25,          // main sus_stiffness; every wheel uses main's
    friction_slip: 3,
    damping_relaxation: 6,
    damping_compression: 2.7,
    roll_influence: 0.1,
    travel_per_length: 50,      // max suspension travel cm = main sus_length * this, unless tuning travel_cm
    // Vehicle tuning values that every wheel overwrites (damping_relaxation/compression above): kept as they were.
    suspension_damping: 2.7,
    suspension_compression: 4.4
};

class AmmoVehicle {
    constructor(physicsWorld, body, wheelsCfg, tuningCfg) {

        let Ammo = AmmoAPI.getAmmo();

        let width = 5;
        let height = 1;
        let length = 5;
        let clearance = 2;
        const tuningValue = (key) => typeof tuningCfg[key] === 'number' ? tuningCfg[key] : WHEEL_DEFAULTS[key];

        let mass = tuningValue('mass')

        let wheelMatrix =  wheelsMat;

        let maxSusForce = (mass * 10 / wheelsCfg.length) * 10;
        let susStiffness = WHEEL_DEFAULTS.sus_stiffness; // wheelMatrix.length;

        let frictionSlip = tuningValue('friction_slip');

        let suspensionDamping = WHEEL_DEFAULTS.suspension_damping;
        let dampingRelaxation = tuningValue('damping_relaxation');
        let dampingCompression = tuningValue('damping_compression');

        let rollInfluence = tuningValue('roll_influence');
        let radius = WHEEL_DEFAULTS.radius;

        let wheelY = -height / 2 + radius - clearance;


        body.setActivationState(ACTIVATION_STATE.DISABLE_DEACTIVATION);


        let mainTuning = tuningCfg['main']



        let suspensionCompression = WHEEL_DEFAULTS.suspension_compression;
        let suspensionRestLength = mainTuning['sus_length'] || WHEEL_DEFAULTS.sus_length;


        maxSusForce = mainTuning['max_sus_force'] || maxSusForce
        let suspLength = mainTuning['sus_length'] || WHEEL_DEFAULTS.sus_length;
        susStiffness = mainTuning['sus_stiffness'] || susStiffness
        let suspensionTravelCm = typeof tuningCfg['travel_cm'] === 'number' ? tuningCfg['travel_cm'] : suspLength * WHEEL_DEFAULTS.travel_per_length;
        let wheelTuning = new Ammo.btVehicleTuning();
        wheelTuning.set_m_maxSuspensionTravelCm(suspensionTravelCm);
        wheelTuning.set_m_maxSuspensionForce(maxSusForce);
        wheelTuning.set_m_frictionSlip(frictionSlip);
        wheelTuning.set_m_suspensionDamping(suspensionDamping);
        wheelTuning.set_m_suspensionStiffness(susStiffness);
        wheelTuning.set_m_suspensionCompression(suspensionCompression);

        let rayCaster = new Ammo.btDefaultVehicleRaycaster(physicsWorld);
        console.log("Vehicle Ray Caster: ", rayCaster);
        let vehicle = new Ammo.btRaycastVehicle(wheelTuning, body, rayCaster);

        vehicle.setCoordinateSystem(0, 1, 2);
        physicsWorld.addAction(vehicle);

        // Wheels
        let wheelDirectionCS0 = new Ammo.btVector3(0, -1, 0);

        let wheelAxleCS = new Ammo.btVector3(1, 0, 0);

        let oddEven = 1;


        function addWheel(wheelCfg) {

            oddEven = -oddEven;

            let pos = new Ammo.btVector3(wheelCfg.pos[0], wheelCfg.pos[1], wheelCfg.pos[2]);


            let isFront = wheelCfg['front'] || false;

            suspensionRestLength = mainTuning['sus_length'] || WHEEL_DEFAULTS.sus_length;
            maxSusForce = mainTuning['max_sus_force'] || maxSusForce;

            if (isFront) {
                let frontTuning = tuningCfg['front']
                suspensionRestLength = frontTuning['sus_length'] || WHEEL_DEFAULTS.sus_length;
                maxSusForce = frontTuning['max_sus_force'] || maxSusForce
                radius = frontTuning['radius'] || WHEEL_DEFAULTS.radius;
            } else {
                radius = mainTuning['radius'] || WHEEL_DEFAULTS.radius;
            }


            let wheelInfo = vehicle.addWheel(
                pos,
                wheelDirectionCS0,
                wheelAxleCS,
                suspensionRestLength,
                radius,
                wheelTuning,
                isFront);

            wheelInfo.set_m_maxSuspensionForce(maxSusForce);
            wheelInfo.set_m_suspensionStiffness(susStiffness);
            wheelInfo.set_m_wheelsDampingRelaxation(dampingRelaxation);
            wheelInfo.set_m_wheelsDampingCompression(dampingCompression);
            wheelInfo.set_m_frictionSlip(frictionSlip);
            wheelInfo.set_m_rollInfluence(rollInfluence);
            console.log("wheel info", wheelInfo);
        }

        for (let i = 0; i < wheelsCfg.length; i++) {
            addWheel(wheelsCfg[i]);
        }

        let dynamic = {
            gearIndex: {state: 0},
            clutch: {state: 0},
            rpm: {state: 0},
            brake: {state: 0},
            brakeCommand: {state: 0}
        };

        this.body = body;
        this.vehicle = vehicle;
        this.processor = new AmmoVehicleProcessor(vehicle, wheelMatrix, dynamic);
    }



}

export { AmmoVehicle }








