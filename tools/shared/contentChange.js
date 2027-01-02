// What changed under data/, for the tools that follow it (liveContent.js). Pure: the tests run it in node.

const contentOf = (entry) => entry.hash || JSON.stringify(entry.files);

/** The ids that are new or have other content in a newer index, and those that are gone. */
function indexDiff(index, newer) {
	return {
		changed: Object.keys(newer).filter((id) => !index[id] || contentOf(index[id]) !== contentOf(newer[id])),
		removed: Object.keys(index).filter((id) => !newer[id]),
	};
}

/** The id in the index of a file by its path under data/: a streamed file goes with its folder. */
function indexIdOf(rel) {
	const parts = rel.split('/');
	const folder = parts[parts.length - 2] || '';
	return /\.(chunks|tiles)$/.test(folder) ? folder : parts[parts.length - 1].split('.')[0];
}

/**
 * The change as a tool gets it. What only this page wrote is in own, not in ids and removed.
 * writers: id -> Set of who wrote it (page ids; null for an editor or git), from the server's messages.
 */
function changeFor({ changed, removed }, writers, page) {
	const isOwn = (id) => writers.has(id) && [...writers.get(id)].every((by) => by === page);
	const change = {
		ids: new Set(changed.filter((id) => !isOwn(id))),
		removed: new Set(removed.filter((id) => !isOwn(id))),
		own: new Set([...changed, ...removed].filter(isOwn)),
		has: (id) => change.ids.has(id) || change.removed.has(id),
		any: (test) => [...change.ids, ...change.removed].some(test),
	};
	return change;
}

export { indexDiff, indexIdOf, changeFor };
