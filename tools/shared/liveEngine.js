// liveContent.js for the tools that run the game's own code: the running game follows the changed files as well.
//
// What the game takes over while it runs (LIVE) it loads again: sites and their buildings, sky, clouds, ocean, areas,
// particles. For anything else it has loaded (a vehicle, a model, a texture, the heights) the page starts again with the
// view it had, as the game puts those together only once.
//
//   followGame({ update, owns, restartsFor, unsaved, view, isBusy })
//     update(change)     the tool's own documents and lists, after the game has the new content; returns the ids it shows
//     owns(id)           documents the tool gives to the game itself: the game does not load them again
//     restartsFor(change) ids of the change that need a new start though the game did not load them
//     unsaved()          whether there are edits a new start would lose; view() what the tool keeps over it (keptView)

import { contentStore, indexedFiles } from '../../client/js/data_pipeline/ContentStore.js';
import { parentIdOf } from '../../client/js/data_pipeline/ContentEnvelope.js';
import { getConfigs } from '../../client/js/application/utils/DataUtils.js';
import { jsonAsset, reloadDocuments } from '../../client/js/application/utils/AssetUtils.js';
import { refreshParticleEffectConfig } from '../../client/js/3d/three/fx/NodeParticles.js';
import { loadIndex } from './contentClient.js';
import { followContent, restartPage, setRestart, tellUpdated } from './liveContent.js';

const SITES = /^json\/assets\/world\/sites\//;
const SPAWNERS = /^json\/assets\/effects\/spawners\//;
const LIVE = [
	SITES, SPAWNERS,
	/^json\/assets\/world\/(buildings|environment|sky|ocean)\//,
	/^json\/assets\/world\/terrain\/terrain_areas_/,
	/^json\/config\/physics\//,
];

const paths = new Map(); // id -> path under data/ of what the game knows; kept when the file is gone
const spawners = new Set(); // whose running particles follow their document

const rootOf = (id) => id.split('__')[0];

/** The game's index has the new file, or the new hash. */
function register(id, entry) {
	const { files } = getConfigs();
	const stored = indexedFiles({ [id]: entry });
	for (const [path, hash] of stored) contentStore.setHash(path, hash);
	if (entry.format === 'folder') {
		paths.set(id, stored[0][0].replace(/\/[^/]*$/, ''));
		return;
	}
	paths.set(id, stored[0][0]);
	(files[entry.format] ||= {})[id] = { url: stored[0][0], id };
}

const isIn = (groups, id) => groups.some((group) => group.test(paths.get(rootOf(id)) || paths.get(id) || ''));

async function reloadInGame(ids) {
	for (const id of ids) {
		const root = rootOf(id);
		if (!isIn([SPAWNERS], id) || spawners.has(root)) continue;
		spawners.add(root);
		jsonAsset(root, refreshParticleEffectConfig); // now and on every reload
	}
	await reloadDocuments(ids);
}

function followGame({ update, owns = () => false, restartsFor = () => [], unsaved, view, isBusy }) {
	setRestart({ unsaved, view });

	async function onChange(change) {
		const index = await loadIndex();
		const isNew = (id) => !paths.has(id);
		const newSites = [...change.ids].filter((id) => isNew(id) && !parentIdOf(id));
		for (const id of [...change.ids, ...change.own]) if (index[id]) register(id, index[id]);

		// A document's entry that is gone left its list too: the list's document is in the change.
		const used = [...change.ids, ...[...change.removed].filter((id) => !parentIdOf(id))]
			.filter((id) => paths.has(id) && contentStore.isUsed(paths.get(id)) && !owns(id));
		const live = used.filter((id) => isIn(LIVE, id) && !change.removed.has(id));
		const why = [...used.filter((id) => !live.includes(id)), ...newSites.filter((id) => isIn([SITES], id)), ...restartsFor(change)];
		if (why.length) {
			restartPage({ why, unsaved, view });
			if (!unsaved()) return; // it is on its way, or waits for the page to be looked at
		}
		if (live.length) await reloadInGame(live);
		const shown = update ? await update(change) : [];
		for (const id of change.removed) paths.delete(id);
		tellUpdated(new Set([...live, ...(shown || [])]));
	}

	loadIndex().then((index) => {
		for (const [id, entry] of Object.entries(index)) {
			const stored = indexedFiles({ [id]: entry });
			if (stored.length) paths.set(id, entry.format === 'folder' ? stored[0][0].replace(/\/[^/]*$/, '') : stored[0][0]);
		}
		followContent({ update: onChange, isBusy });
	});
}

export { followGame };
