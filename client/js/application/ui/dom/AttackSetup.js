// The choices for a ground attack (game:AttackSetup) in a form of the main menu (DomSetupForm): targets, aircraft and how
// far out the run-in starts. Pure: the tests run it in node.

const byLabel = (list, label) => list.find((entry) => entry.label === label) || list[0];
const targetOf = (setup, choice) => byLabel(setup.targets, choice.target);
const planeOf = (setup, choice) => byLabel(setup.planes, choice.plane);

/** The choice with everything set to something the setup offers. */
function validChoice(setup, choice) {
    return {
        target: targetOf(setup, choice).label,
        plane: planeOf(setup, choice).label,
        distance: setup.distances.includes(choice.distance) ? choice.distance : setup.distances[0]
    };
}

/** What a valid choice puts in the scenario: the player's aircraft on the run-in, the targets, and the mission. */
function attackScenario(setup, choice) {
    const target = targetOf(setup, choice);
    const plane = planeOf(setup, choice);
    const armour = {strength: target.strength, max_hit: target.max_hit};
    const player = {
        id: plane.piece,
        auto_launch: true,
        approach: {
            level: {at: target.at, bearing: target.bearing, height: setup.height},
            distance: choice.distance,
            speedKnots: plane.speedKnots,
            holdSpeed: true,
            inputs: plane.inputs,
            camera: plane.camera
        }
    };
    const targets = target.pieces.map(({piece, pos, heading}) => ({id: piece, pos, rot: [0, heading / 180 * Math.PI, 0], auto_launch: false, armour}));
    return {
        controllables: [player, ...targets],
        attack: {objective: target.objective, done: target.done, targets: targets.length, inputs: plane.ready || {}}
    };
}

function rows(setup) {
    return [
        {key: 'target', title: 'Target', options: setup.targets.map(({label, text}) => ({value: label, label, text})), wide: true},
        {key: 'plane', title: 'Aircraft', options: setup.planes.map(({label, text}) => ({value: label, label, text})), wide: true},
        {key: 'distance', title: 'Distance', options: setup.distances.map((m) => ({value: m, label: m / 1000 + ' km'}))}
    ];
}

function summary(setup, choice) {
    return `${targetOf(setup, choice).place} You start in the air, ${setup.height} m above the target, flying towards it at ${planeOf(setup, choice).speedKnots} kt.`;
}

const attackForm = {
    storageKey: 'skrot_attack_setup',
    startLabel: 'Start attack',
    validChoice,
    rows,
    summary,
    chosen: attackScenario
};

export {attackForm, validChoice, attackScenario}
