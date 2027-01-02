// What has to fit together in the three layers of a story (story:Concept, story:Details, story:Narrative), beyond what
// their schemas say. For the Story tool and the content tests.

const LAYERS = ['concept', 'details', 'narrative'];
const WITH_ACTOR = ['TALKED', 'DESTROYED', 'BOMBS_DROPPED'];
const WITH_ACTOR_OR_PLACE = ['NEAR', 'LINED_UP'];

const ids = (list) => (list || []).map(({ id }) => id);

/** The triggers that can fire in a state: its own, and those of several states. */
function triggersOf(narrative, state) {
	if (state.ending) return [];
	return (state.triggers || []).concat((narrative.triggers || []).filter(({ from }) => !from || from.includes(state.id)));
}

/** What can be reached from the first, by next(id) -> ids. */
function reached(first, next) {
	const found = new Set([first]);
	for (const id of found) for (const other of next(id)) found.add(other);
	return found;
}

/**
 * @param {{concept: object, details: object, narrative: object}} story  the data of its documents
 * @returns {Array<{layer: string, text: string}>}  what is wrong; empty when everything fits
 */
function checkStory({ concept, details, narrative }) {
	const problems = [];
	const wrong = (layer, text) => problems.push({ layer, text });
	const known = (layer, id, list, what, where) => {
		if (id !== undefined && !list.includes(id)) wrong(layer, `${where}: there is no ${what} "${id}"`);
	};
	const unique = (layer, list, what) => {
		for (const id of new Set(list)) if (list.filter((other) => other === id).length > 1) wrong(layer, `two ${what} are called "${id}"`);
	};

	// ---- concept
	const cast = ids(concept.cast), outcomes = ids(concept.outcomes);
	unique('concept', cast, 'cast members');
	unique('concept', outcomes, 'outcomes');

	// ---- details: works out everything of the concept
	const beats = ids(details.beats), places = ids(details.places);
	unique('details', beats, 'beats');
	unique('details', places, 'places');
	unique('details', ids(details.cast), 'cast members');
	for (const member of details.cast) known('details', member.id, cast, 'cast member', 'cast');
	for (const id of cast) if (!ids(details.cast).includes(id)) wrong('details', `cast member "${id}" of the concept is not worked out`);
	for (const beat of details.beats) {
		known('details', beat.place, places, 'place', `beat "${beat.id}"`);
		known('details', beat.outcome, outcomes, 'outcome', `beat "${beat.id}"`);
		for (const { beat: next } of beat.next) known('details', next, beats, 'beat', `beat "${beat.id}"`);
		if (!beat.next.length && !beat.outcome) wrong('details', `beat "${beat.id}" leads nowhere and has no outcome`);
	}
	if (details.beats.length) {
		const found = reached(beats[0], (id) => (details.beats.find((beat) => beat.id === id)?.next || []).map(({ beat }) => beat));
		for (const id of beats) if (!found.has(id)) wrong('details', `no beat leads to "${id}"`);
	}
	for (const id of outcomes) if (!details.beats.some(({ outcome }) => outcome === id)) wrong('details', `no beat leads to the outcome "${id}"`);

	// ---- narrative: plays every beat of the details
	const states = ids(narrative.states);
	const actors = ids(narrative.characters).concat(ids(narrative.aircraft));
	const sites = ids(narrative.places), checkpoints = ids(narrative.checkpoints);
	const quests = ids(narrative.quests), cargo = ids(narrative.cargo), targets = ids(narrative.targets);
	const raised = new Set((narrative.states || []).flatMap(({ enter = [] }) => enter).filter(({ type }) => type === 'RAISE').map((action) => action.targets));
	const decks = ids((narrative.places || []).filter(({ ship }) => ship));
	const runways = ids((narrative.places || []).filter(({ runway }) => runway));
	unique('narrative', states, 'states');
	unique('narrative', sites, 'places');
	unique('narrative', checkpoints, 'checkpoints');
	for (const id of sites) known('narrative', id, places, 'place', 'places');
	for (const id of sites) if (actors.includes(id)) wrong('narrative', `"${id}" is both a place and an actor`);
	for (const id of checkpoints) if (!narrative.states.some(({ checkpoint }) => checkpoint === id)) wrong('narrative', `no state reaches the checkpoint "${id}"`);
	unique('narrative', actors, 'actors');
	unique('narrative', quests, 'quests');
	unique('narrative', [...cargo, ...targets, ...sites, ...actors], 'things a marker can name');
	known('narrative', narrative.player, cast, 'cast member', 'player');
	known('narrative', narrative.start, states, 'state', 'start');
	for (const id of actors) known('narrative', id, cast, 'cast member', 'actor');
	for (const id of cast) if (id !== narrative.player && !actors.includes(id)) wrong('narrative', `cast member "${id}" is not in the game`);
	for (const { id, giver } of narrative.quests || []) known('narrative', giver, actors, 'actor', `quest "${id}"`);
	const checkConditions = ({ after = [], unless = [] }, where) => {
		for (const id of [...after, ...unless]) known('narrative', id, checkpoints, 'checkpoint', where);
	};

	const checkTrigger = (trigger, where) => {
		known('narrative', trigger.goto, states, 'state', where);
		known('narrative', trigger.actor, actors, 'actor', where);
		known('narrative', trigger.place, sites, 'place', where);
		known('narrative', trigger.cargo, cargo, 'cargo', where);
		known('narrative', trigger.targets, targets, 'group of targets', where);
		checkConditions(trigger, where);
		if (trigger.type === 'DELIVERED' && !trigger.cargo) wrong('narrative', `${where}: DELIVERED needs a cargo`);
		if (trigger.type === 'HIT' && !trigger.targets) wrong('narrative', `${where}: HIT needs targets`);
		else if (trigger.type === 'HIT' && !raised.has(trigger.targets)) wrong('narrative', `${where}: nothing RAISEs the targets "${trigger.targets}"`);
		for (const id of trigger.from || []) known('narrative', id, states, 'state', where);
		if (WITH_ACTOR.includes(trigger.type) && !trigger.actor) wrong('narrative', `${where}: ${trigger.type} needs an actor`);
		if (WITH_ACTOR_OR_PLACE.includes(trigger.type) && !trigger.actor === !trigger.place) wrong('narrative', `${where}: ${trigger.type} needs an actor or a place`);
		if (trigger.type === 'LANDED' && !runways.includes(trigger.place) && !decks.includes(trigger.place)) wrong('narrative', `${where}: LANDED needs a place with a runway or a ship`);
		if (trigger.type === 'LINED_UP' && trigger.place && !runways.includes(trigger.place)) wrong('narrative', `${where}: LINED_UP needs a place with a runway`);
		if (trigger.type === 'LINED_UP' && trigger.degrees === undefined) wrong('narrative', `${where}: LINED_UP needs degrees`);
		if (trigger.type === 'LANDED' && trigger.speed === undefined) wrong('narrative', `${where}: LANDED needs a speed`);
		if (['NEAR', 'LINED_UP', 'AIRBORNE'].includes(trigger.type) && trigger.metres === undefined) wrong('narrative', `${where}: ${trigger.type} needs metres`);
		if (trigger.type === 'TIMER' && trigger.seconds === undefined) wrong('narrative', `${where}: TIMER needs seconds`);
	};
	for (const trigger of narrative.triggers || []) checkTrigger(trigger, 'triggers of several states');

	for (const state of narrative.states) {
		const where = `state "${state.id}"`;
		known('narrative', state.beat, beats, 'beat', where);
		known('narrative', state.checkpoint, checkpoints, 'checkpoint', where);
		known('narrative', state.track, ids(narrative.aircraft), 'aircraft', where);
		known('narrative', state.carry, cargo, 'cargo', where);
		for (const marker of state.markers || []) {
			if (marker.target !== 'VEHICLES') known('narrative', marker.target, [...actors, ...sites, ...cargo, ...targets], 'actor or place', where);
			checkConditions(marker, where);
		}
		if (state.ending?.retry) known('narrative', state.ending.retry, states, 'state', where);
		for (const trigger of state.triggers || []) checkTrigger(trigger, where);
		for (const action of state.enter || []) {
			known('narrative', action.speaker, actors, 'actor', where);
			if (action.type === 'SPAWN' && !ids(narrative.aircraft).includes(action.actor)) wrong('narrative', `${where}: SPAWN needs an aircraft`);
			if (action.type === 'OPEN_QUEST' && !quests.includes(action.quest)) wrong('narrative', `${where}: there is no quest "${action.quest}"`);
			if (action.type === 'PLACE' && (!ids(narrative.characters).includes(action.actor) || !action.pos === !action.aboard)) wrong('narrative', `${where}: PLACE needs a character, and pos or aboard`);
			if (['RAISE', 'LOWER'].includes(action.type) && !targets.includes(action.targets)) wrong('narrative', `${where}: ${action.type} needs targets`);
			if (action.type === 'MESSAGE' && !action.text) wrong('narrative', `${where}: MESSAGE needs a text`);
			if (action.type === 'CAMERA' && !(action.shots || []).length) wrong('narrative', `${where}: CAMERA needs shots`);
			for (const shot of action.shots || []) {
				known('narrative', shot.look_at, actors, 'actor', where);
				if (!shot.look_at && !shot.point) wrong('narrative', `${where}: a shot looks at nothing`);
				if (!shot.from && !(shot.look_at && shot.offset)) wrong('narrative', `${where}: a shot has no place for the camera`);
			}
		}
		if (!state.ending && !triggersOf(narrative, state).length) wrong('narrative', `${where} never ends`);

		const beat = details.beats.find(({ id }) => id === state.beat);
		if (!beat) continue;
		if (state.ending) {
			const outcome = concept.outcomes.find(({ id }) => id === beat.outcome);
			if (!outcome) wrong('narrative', `${where} is an ending, but its beat "${beat.id}" has no outcome`);
			else if (outcome.result !== state.ending.result) wrong('narrative', `${where} ends with ${state.ending.result}, the outcome "${outcome.id}" is ${outcome.result}`);
		}
		for (const trigger of triggersOf(narrative, state)) {
			const next = narrative.states.find(({ id }) => id === trigger.goto)?.beat;
			if (next && next !== beat.id && !beat.next.some((other) => other.beat === next)) {
				wrong('narrative', `${where} goes on to "${trigger.goto}", but the beat "${beat.id}" does not lead to "${next}"`);
			}
		}
	}
	for (const beat of details.beats) {
		const playing = narrative.states.filter((state) => state.beat === beat.id);
		if (!playing.length) wrong('narrative', `no state plays the beat "${beat.id}"`);
		else if (beat.outcome && !playing.some(({ ending }) => ending)) wrong('narrative', `the beat "${beat.id}" ends the story, but none of its states has an ending`);
	}
	const found = reached(narrative.start, (id) => {
		const state = narrative.states.find((other) => other.id === id);
		return state ? triggersOf(narrative, state).map((trigger) => trigger.goto) : [];
	});
	for (const id of states) if (!found.has(id)) wrong('narrative', `nothing leads to the state "${id}"`);
	return problems;
}

export { LAYERS, checkStory, triggersOf };
