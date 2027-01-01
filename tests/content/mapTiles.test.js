import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photographedTiles } from '../../tools/content/terrainChunks.js';

const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1').toString('base64');
const pyramid = () => ({
	width: 1024, height: 1024, levels: 2,
	tiles: Object.fromEntries(['0_0_0', '0_1_0', '0_0_1', '0_1_1', '1_0_0'].map((name) => [`${name}.webp`, webp])),
});

test('a photographed map has every tile of every level', () => {
	assert.equal(photographedTiles(pyramid()).size, 5);
});

test('a photographed map with a missing, extra or foreign tile is refused', () => {
	const missing = pyramid();
	delete missing.tiles['0_1_1.webp'];
	assert.throws(() => photographedTiles(missing), /0_1_1\.webp is missing/);
	const extra = pyramid();
	extra.tiles['../evil.webp'] = webp;
	assert.throws(() => photographedTiles(extra), /do not match/);
	const png = pyramid();
	png.tiles['1_0_0.webp'] = Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1').toString('base64');
	assert.throws(() => photographedTiles(png), /not WebP/);
});
