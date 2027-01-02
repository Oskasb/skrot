// The heights of the world's terrains as the tests read them from disk.

import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL('../../data/' + path, import.meta.url));
const doc = (id) => JSON.parse(read(`json/assets/world/terrain/${id}.json`)).data;
// Every terrain of the world, at its origin.
const terrains = JSON.parse(read('json/assets/world/world_main.json')).data.terrains.map(({ terrain, origin }) => {
	const grid = doc(doc(terrain).heights);
	const bytes = read(`assets/terrain/${grid.heights}.r32`);
	return { ...grid, origin, samples: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)) };
});

/** Height of the ground, or of the sea over it and between the terrains. */
function surfaceAt(x, z) {
	for (const { origin, spacing, width, height, samples } of terrains) {
		const i = Math.round((x - origin[0]) / spacing), j = Math.round((z - origin[1]) / spacing);
		if (i >= 0 && j >= 0 && i < width && j < height) return Math.max(0, samples[j * width + i]);
	}
	return 0;
}

export { surfaceAt };
