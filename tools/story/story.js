// Story Design: view and edit the three layers of a story.
//
//   Concept    story:Concept    what it is about, who is in it, how it can end
//   Details    story:Details    the beats, the places, how everyone appears
//   Narrative  story:Narrative  what the game runs: scenario, actors, states with triggers and actions
//
// The overview shows them together: each beat with the states that play it. The forms are made from the schemas
// (schemaForm.js), and storyChecks.js says what does not fit together.
//
// #<story:Narrative id> in the address opens that story.

import { loadIndex, docPath, fetchDoc, listDocIds, writeContent } from '../shared/contentClient.js';
import { askConflict, followContent, keepPlace, tellUpdated } from '../shared/liveContent.js';
import { renderForm, element } from './schemaForm.js';
import { LAYERS, checkStory, triggersOf } from './storyChecks.js';

const GAME = '/skrot/html/app.html#story=';
const FOLDERS = { concept: 'concepts', details: 'details', narrative: 'narratives' };
const TABS = [
	['overview', 'Overview', 'The story at a glance: its beats on the left, and the game states that play them on the right. Click a state to edit it.'],
	['concept', '1 Concept', 'What the story is about, in plain words: who is in it, what is at stake and how it can end.'],
	['details', '2 Details', 'The concept worked out into beats and places, still in words: what the player is told and sees, and what moves the story on.'],
	['narrative', '3 Narrative data', 'What the game runs: the scenario, the actors, and states with their objective, markers, actions and triggers.'],
];

// Where the documents a field names are, for the choices.
const REF_FOLDERS = {
	'urn:skrot:game:Scenario': '/game/scenarios/',
	'urn:skrot:game:Piece': '/game/pieces/',
	'urn:skrot:characters:Character': '/characters/',
	'urn:skrot:effects:ParticleEffect': '/effects/particles/',
	'urn:skrot:models:BoxModel': '/models/boxes/',
	'urn:skrot:game:HandWeapon': '/game/hand_weapons/',
};
const REF_NAMES = { 'urn:skrot:characters:Character': /^character_/ };

// Which ids of the story a field names.
const LINKS = {
	concept: {},
	details: { place: 'place', beat: 'beat', outcome: 'outcome' },
	narrative: { player: 'cast', start: 'state', goto: 'state', from: 'state', beat: 'beat', actor: 'actor', speaker: 'actor', place: 'site', checkpoint: 'checkpoint', giver: 'actor', look_at: 'actor', track: 'aircraft', target: 'marker', carry: 'cargo', cargo: 'cargo', targets: 'targets', quest: 'quest', retry: 'state', after: 'checkpoint', unless: 'checkpoint' },
};
// Actors have the ids of the cast, and places in the game those of the details; a marker names either.
const SAME_IDS = { actor: ['cast'], aircraft: ['cast'], site: ['place'], marker: ['cast', 'place', 'cargo', 'targets'] };

const el = (id) => document.getElementById(id);
const state = {
	docs: {},       // layer -> document envelope, as edited
	saved: {},      // layer -> its text as on disk ('' for a new one)
	schemas: {},
	refs: {},       // schema urn -> ids
	tab: 'overview',
	open: { concept: new Set(['cast', 'outcomes']), details: new Set(['beats']), narrative: new Set(['states']) },
};

const dataOf = (layer) => state.docs[layer].data;
const story = () => Object.fromEntries(LAYERS.map((layer) => [layer, dataOf(layer)]));
const isChanged = (layer) => state.docs[layer] && JSON.stringify(state.docs[layer]) !== state.saved[layer];
const isDirty = () => LAYERS.some(isChanged);

function setSaveState(text, isError) {
	el('save-state').textContent = text;
	el('save-state').classList.toggle('error', !!isError);
}

// ---------------------------------------------------------------------------------------------- choices and ids

const named = (list) => (list || []).map(({ id, title, label, name }) => ({ value: id, label: title || label || name ? `${id} (${title || label || name})` : id }));

const CHOICES = {
	cast: () => named(dataOf('concept').cast),
	outcome: () => named(dataOf('concept').outcomes),
	place: () => named(dataOf('details').places),
	beat: () => named(dataOf('details').beats),
	state: () => named(dataOf('narrative').states),
	aircraft: () => named(dataOf('narrative').aircraft),
	actor: () => [...named(dataOf('narrative').characters), ...named(dataOf('narrative').aircraft)],
	site: () => named(dataOf('narrative').places),
	checkpoint: () => named(dataOf('narrative').checkpoints),
	cargo: () => named(dataOf('narrative').cargo),
	targets: () => named(dataOf('narrative').targets),
	quest: () => named(dataOf('narrative').quests),
	marker: () => [...CHOICES.actor(), ...CHOICES.site(), ...CHOICES.cargo(), ...CHOICES.targets(), { value: 'VEHICLES', label: 'VEHICLES (every one the player can get into)' }],
};

/** The kind of id a field holds: one it names, or one it gives itself ({own: true}). */
function kindOf(layer, path) {
	const key = path.filter((part) => typeof part === 'string').pop();
	if (key !== 'id') return LINKS[layer][key] ? { kind: LINKS[layer][key] } : null;
	if (layer === 'concept') return { kind: { cast: 'cast', outcomes: 'outcome' }[path[0]], own: true };
	if (layer === 'details' && path[0] !== 'cast') return { kind: { places: 'place', beats: 'beat' }[path[0]], own: true };
	if (layer === 'narrative' && path[0] === 'states') return { kind: 'state', own: true };
	if (layer === 'narrative' && path[0] === 'checkpoints') return { kind: 'checkpoint', own: true };
	if (layer === 'narrative' && path[0] === 'places') return { kind: 'place' };
	const OWN = { cargo: 'cargo', targets: 'targets', quests: 'quest' };
	if (layer === 'narrative' && OWN[path[0]]) return { kind: OWN[path[0]], own: true };
	return { kind: 'cast' };
}

function choicesFor(layer) {
	return (key, node, path) => {
		if (node.$refSchema) {
			const ids = state.refs[node.$refSchema];
			return ids ? ids.map((value) => ({ value, label: value })) : [];
		}
		const link = kindOf(layer, path);
		return link && !link.own ? CHOICES[link.kind]() : null;
	};
}

/** Everything in the story that names the id follows it. */
function rename(layer, path, from, to) {
	const { kind } = kindOf(layer, path);
	const visit = (inLayer, value, at) => {
		for (const key of Object.keys(value)) {
			const here = [...at, Array.isArray(value) ? Number(key) : key];
			if (value[key] && typeof value[key] === 'object') visit(inLayer, value[key], here);
			else if (value[key] === from) {
				const link = kindOf(inLayer, here);
				if (link && !link.own && (SAME_IDS[link.kind] || [link.kind]).includes(kind)) value[key] = to;
			}
		}
	};
	for (const inLayer of LAYERS) visit(inLayer, dataOf(inLayer), []);
}

// ---------------------------------------------------------------------------------------------- views

function showTabs() {
	for (const tab of el('tabs').children) {
		tab.setAttribute('aria-selected', String(tab.dataset.tab === state.tab));
		tab.classList.toggle('changed', LAYERS.includes(tab.dataset.tab) && isChanged(tab.dataset.tab));
	}
}

function showProblems() {
	const box = el('problems');
	box.replaceChildren();
	const problems = checkStory(story());
	if (!problems.length) element(box, 'div', 'fine small', 'The three layers fit together.');
	for (const { layer, text } of problems) {
		const row = element(box, 'button', 'problem small');
		row.type = 'button';
		element(row, 'b', '', layer + ': ');
		row.append(text);
		row.addEventListener('click', () => selectTab(layer));
	}
}

function changed() {
	setSaveState(isDirty() ? 'Unsaved changes' : '');
	showTabs();
	showProblems();
}

const SECONDS = { TIMER: 'seconds' }, METRES = { NEAR: 'metres', LINED_UP: 'metres', AIRBORNE: 'metres' };

function triggerText(trigger) {
	const unit = SECONDS[trigger.type] || METRES[trigger.type];
	return [trigger.type.toLowerCase().replace(/_/g, ' '), trigger.actor || trigger.place, unit && `${trigger[unit]} ${unit}`].filter(Boolean).join(' ');
}

function showOverview(box) {
	const { concept, details, narrative } = story();
	const head = element(box, 'div', 'story-head');
	element(head, 'h2', '', concept.label);
	element(head, 'p', '', concept.logline);
	for (const beat of details.beats) {
		const row = element(box, 'section', 'beat');
		const left = element(row, 'div');
		element(left, 'h3', '', beat.title);
		element(left, 'p', '', beat.summary);
		const place = details.places.find(({ id }) => id === beat.place);
		if (place) element(left, 'p', 'muted small', place.label);
		const outcome = concept.outcomes.find(({ id }) => id === beat.outcome);
		if (outcome) element(left, 'span', 'outcome small' + (outcome.result === 'FAIL' ? ' fail' : ''), outcome.title);

		const right = element(row, 'div');
		const playing = narrative.states.filter((other) => other.beat === beat.id);
		if (!playing.length) element(right, 'p', 'muted', 'No state plays this beat.');
		for (const play of playing) {
			const card = element(right, 'button', 'state');
			card.type = 'button';
			element(card, 'b', '', play.id);
			const checkpoint = (narrative.checkpoints || []).find(({ id }) => id === play.checkpoint);
			if (checkpoint) element(card, 'span', 'checkpoint', `✓ ${checkpoint.label}`);
			if (play.objective) element(card, 'span', '', play.objective);
			if (play.ending) element(card, 'span', '', `${play.ending.title}: ${play.ending.text}`);
			for (const action of play.enter || []) element(card, 'span', '', `${action.type.toLowerCase().replace(/_/g, ' ')} ${action.text || action.actor || ''}`);
			for (const trigger of triggersOf(narrative, play)) element(card, 'span', 'leads', `${triggerText(trigger)} → ${trigger.goto}`);
			card.addEventListener('click', () => {
				const path = `states/${narrative.states.indexOf(play)}`;
				state.open.narrative.add('states').add(path);
				selectTab('narrative');
				document.querySelector(`[data-path="${path}"]`).scrollIntoView({ block: 'start' });
			});
		}
	}
}

function showContent() {
	const box = el('content');
	box.replaceChildren();
	el('about').textContent = TABS.find(([id]) => id === state.tab)[2];
	if (state.tab === 'overview') return showOverview(box);
	const layer = state.tab;
	renderForm(box, {
		schema: state.schemas[layer],
		data: dataOf(layer),
		options: choicesFor(layer),
		onChange: changed,
		onRename: (path, from, to) => rename(layer, path, from, to),
		open: state.open[layer],
	});
}

function selectTab(tab) {
	state.tab = tab;
	showTabs();
	showContent();
}

function showStory() {
	const id = dataOf('narrative').id;
	el('play').href = GAME + id;
	el('load-state').textContent = dataOf('concept').label;
	history.replaceState(null, '', '#' + id);
	changed();
	showContent();
}

// ---------------------------------------------------------------------------------------------- load and save

async function loadStory(id) {
	const narrative = (await fetchDoc(id)).doc;
	const details = (await fetchDoc(narrative.data.details)).doc;
	const concept = (await fetchDoc(details.data.concept)).doc;
	state.docs = { concept, details, narrative };
	for (const layer of LAYERS) state.saved[layer] = JSON.stringify(state.docs[layer]);
	showStory();
}

function newStory(name) {
	const ids = Object.fromEntries(LAYERS.map((layer) => [layer, `${layer}_${name}`]));
	if (Object.values(ids).some(docPath)) throw new Error(`There is a story "${name}" already.`);
	const docs = structuredClone(state.docs);
	for (const layer of LAYERS) {
		docs[layer].data.id = ids[layer];
		docs[layer].data.label = name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
		docs[layer]._meta.lineage.createdAt = new Date().toISOString();
		state.saved[layer] = '';
	}
	docs.details.data.concept = ids.concept;
	docs.narrative.data.details = ids.details;
	for (const [urn, layer] of [['urn:skrot:story:Concept', 'concept'], ['urn:skrot:story:Details', 'details']]) state.refs[urn].push(ids[layer]);
	state.docs = docs;
	addStoryOption(ids.narrative).selected = true;
	showStory();
}

async function save() {
	const layers = LAYERS.filter(isChanged);
	if (!layers.length) return setSaveState('Nothing to save');
	const writes = layers.map((layer) => {
		const { id } = dataOf(layer);
		return { path: docPath(id) || `data/json/assets/story/${FOLDERS[layer]}/${id}.json`, doc: state.docs[layer] };
	});
	const texts = writes.map(({ doc }) => JSON.stringify(doc)); // what is being written, if it is edited meanwhile
	setSaveState('Saving…');
	try {
		await writeContent({ writes });
		layers.forEach((layer, i) => { state.saved[layer] = texts[i]; });
		changed();
		if (!isDirty()) setSaveState('Saved: ' + layers.join(', '));
	} catch (e) {
		setSaveState(e.message, true);
	}
}

const leaveChanges = () => !isDirty() || window.confirm('Drop the unsaved changes of this story?');

function addStoryOption(id) {
	const option = element(el('story'), 'option', '', id.replace(/^narrative_/, '').replace(/_/g, ' '));
	option.value = id;
	return option;
}

const PARTS_URN = 'urn:skrot:shared:StoryParts';
const schemaText = async (name) => (await fetch(`/data/schemas/${name}.schema.json`, { cache: 'no-store' })).text();

/** The schemas of the layers, and the ids their fields can name. */
async function loadChoices() {
	await loadIndex();
	for (const layer of LAYERS) {
		const name = layer[0].toUpperCase() + layer.slice(1);
		// The form knows the definitions of one schema: those of the shared parts come along.
		const text = await schemaText(`story/${name}`);
		state.schemas[layer] = JSON.parse(text.replaceAll(PARTS_URN, ''));
		if (text.includes(PARTS_URN)) Object.assign(state.schemas[layer].$defs, JSON.parse(await schemaText('_shared/StoryParts')).$defs);
		state.refs['urn:skrot:story:' + name] = await listDocIds((id) => docPath(id).includes(`/story/${FOLDERS[layer]}/`));
	}
	for (const [urn, folder] of Object.entries(REF_FOLDERS)) {
		state.refs[urn] = await listDocIds((id) => docPath(id).includes(folder) && (!REF_NAMES[urn] || REF_NAMES[urn].test(id)));
	}
}

/** A document as it is on disk takes the place of a layer. */
function takeLayer(layer, doc) {
	state.docs[layer] = doc;
	state.saved[layer] = JSON.stringify(doc);
}

const showAgain = () => keepPlace(document.scrollingElement, () => { changed(); showContent(); });

/** The story, its schemas or what it can name changed on disk: shown at once, on the same tab and place. */
async function follow(change) {
	if (!state.docs.narrative) return;
	const { id } = dataOf('narrative');
	const choices = JSON.stringify([state.schemas, state.refs]);
	await loadChoices();
	const known = state.refs['urn:skrot:story:Narrative'];
	el('story').replaceChildren();
	for (const other of new Set([...known, id])) addStoryOption(other); // a new one that is not saved stays
	el('story').value = id;
	const shown = new Set();
	for (const layer of LAYERS) {
		const own = dataOf(layer).id;
		if (!change.ids.has(own)) continue;
		const { doc } = await fetchDoc(own);
		if (JSON.stringify(doc) === state.saved[layer]) continue;
		if (isChanged(layer)) {
			askConflict({ ids: [own], take: () => { takeLayer(layer, doc); showAgain(); }, keep: () => { state.saved[layer] = JSON.stringify(doc); changed(); } });
			continue;
		}
		takeLayer(layer, doc);
		shown.add(own);
	}
	if (!isDirty() && (dataOf('narrative').details !== dataOf('details').id || dataOf('details').concept !== dataOf('concept').id)) await open(id);
	if (shown.size || choices !== JSON.stringify([state.schemas, state.refs])) await showAgain();
	tellUpdated(shown);
}

async function start() {
	for (const [id, label] of TABS) {
		const tab = element(el('tabs'), 'button', '', label);
		tab.type = 'button';
		tab.dataset.tab = id;
		tab.setAttribute('role', 'tab');
		tab.addEventListener('click', () => selectTab(id));
	}
	await loadChoices();
	const ids = state.refs['urn:skrot:story:Narrative'];
	if (!ids.length) throw new Error('There is no story in the content index.');
	ids.forEach(addStoryOption);
	const asked = decodeURIComponent(location.hash.slice(1));
	el('story').value = ids.includes(asked) ? asked : ids[0];

	el('story').addEventListener('change', () => {
		if (leaveChanges()) open(el('story').value);
		else el('story').value = dataOf('narrative').id;
	});
	el('save').addEventListener('click', save);
	el('revert').addEventListener('click', () => {
		if (!leaveChanges()) return;
		const { id } = dataOf('narrative');
		if (state.saved.narrative) return open(id);
		el('story').selectedOptions[0].remove(); // it was never saved
		open(el('story').value);
	});
	el('new-story').addEventListener('submit', (e) => {
		e.preventDefault();
		if (!leaveChanges()) return;
		try {
			newStory(el('new-id').value);
			el('new-id').value = '';
		} catch (error) {
			setSaveState(error.message, true);
		}
	});
	window.addEventListener('beforeunload', (e) => { if (isDirty()) e.preventDefault(); });
	await open(el('story').value);
	followContent({ update: follow });
}

async function open(id) {
	try {
		await loadStory(id);
	} catch (e) {
		el('load-state').textContent = e.message;
	}
}

start().catch((e) => { el('load-state').textContent = e.message; });
