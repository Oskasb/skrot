// The ids of the buildings that stand in the city: those its sites place.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITES = new URL('../../../data/json/assets/world/', import.meta.url);

function cityBuildings() {
	const ids = new Set();
	for (const file of fs.readdirSync(fileURLToPath(SITES), { recursive: true })) {
		if (!/(^|[\\/])site_city_[^\\/]*__buildings_[^\\/]*\.json$/.test(file)) continue;
		ids.add(JSON.parse(fs.readFileSync(new URL(file.replace(/\\/g, '/'), SITES), 'utf8')).data.entry_id);
	}
	return [...ids].sort();
}

export { cityBuildings };
