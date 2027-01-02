import {glideHeight, runwayApproach} from "../../utils/LandingRunway.js";

// The choices for a landing on a runway (game:LandingSetup) in a form of the main menu (DomSetupForm): runway, direction,
// aircraft, distance, glideslope and speed. Pure: the tests run it in node.

const byLabel = (list, label) => list.find((entry) => entry.label === label) || list[0];
const runwayOf = (setup, choice) => byLabel(setup.runways, choice.runway);
const planeOf = (setup, choice) => byLabel(setup.planes, choice.plane);
const speedOf = (setup, choice) => setup.speeds.find((entry) => entry.label === choice.speed) || setup.speeds.find((entry) => entry.factor === 1) || setup.speeds[0];
const numberOf = (list, value) => list.includes(value) ? value : list[0];
const named = (list) => list.map(({label}) => ({value: label, label}));

/** The choice with everything set to something the setup offers. */
function validChoice(setup, choice) {
    const runway = runwayOf(setup, choice);
    return {
        runway: runway.label,
        over: numberOf(runway.over, choice.over),
        plane: planeOf(setup, choice).label,
        distance: numberOf(setup.distances, choice.distance),
        glideslope: numberOf(setup.glideslopes, choice.glideslope),
        speed: speedOf(setup, choice).label
    };
}

/** The controllable of a valid choice. */
function landingControllable(setup, choice) {
    const plane = planeOf(setup, choice);
    return {
        id: plane.piece,
        auto_launch: true,
        approach: {
            runway: {ends: runwayOf(setup, choice).ends, over: choice.over, touchdown: setup.touchdown, glideslope: choice.glideslope},
            distance: choice.distance,
            speedKnots: Math.round(plane.speedKnots * speedOf(setup, choice).factor),
            holdSpeed: true,
            inputs: plane.inputs,
            camera: plane.camera
        }
    };
}

function rows(setup, choice) {
    const runway = runwayOf(setup, choice);
    const directions = runway.over.map((over) => {
        const {bearing, compass} = runwayApproach(runway, over, setup.touchdown);
        return {value: over, label: String(bearing).padStart(3, '0') + '° ' + compass};
    });
    return [
        {key: 'runway', title: 'Runway', options: named(setup.runways), wide: true},
        {key: 'plane', title: 'Aircraft', options: named(setup.planes)},
        {key: 'over', title: 'Landing towards', options: directions},
        {key: 'distance', title: 'Distance', options: setup.distances.map((m) => ({value: m, label: m / 1000 + ' km'}))},
        {key: 'glideslope', title: 'Glide slope', options: setup.glideslopes.map((degrees) => ({value: degrees, label: degrees + '°'}))},
        {key: 'speed', title: 'Speed', options: named(setup.speeds)}
    ];
}

function summary(setup, choice) {
    const {approach} = landingControllable(setup, choice);
    const {length} = runwayApproach(runwayOf(setup, choice), choice.over, setup.touchdown);
    return `Starts ${Math.round(glideHeight(choice.distance, choice.glideslope))} m above the runway at ${approach.speedKnots} kt, gear down. The runway is ${(length / 1000).toFixed(1)} km long.`;
}

const landingForm = {
    storageKey: 'skrot_landing_setup',
    startLabel: 'Start landing',
    validChoice,
    rows,
    summary,
    chosen: (setup, choice) => ({controllables: [landingControllable(setup, choice)]})
};

export {landingForm, validChoice, landingControllable}
