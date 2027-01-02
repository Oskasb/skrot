// The keys of the buttons in a row (vehicles:UiElement selections keyAdd): each does one thing in a piece.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/json/assets');
const docs = new Map(fs.readdirSync(ASSETS, { recursive: true }).filter((file) => file.endsWith('.json') && /(^|[\\/])(ui|pieces)[\\/]/.test(file))
	.map((file) => JSON.parse(fs.readFileSync(path.join(ASSETS, file), 'utf8'))).map((doc) => [doc.data.id, doc]));

test('a key of a button row is used once in every piece', () => {
	let rows = 0;
	for (const { _meta, data: piece } of docs.values()) {
		if (_meta.$schema !== 'urn:skrot:game:Piece') continue;
		const widgets = piece.ui.flatMap((id) => docs.get(docs.get(id).data.file).data.items).map((id) => docs.get(id).data);
		const rowKeys = widgets.flatMap((widget) => (widget.selections ?? []).map((entry) => entry.keyAdd)).filter(Boolean);
		const others = widgets.flatMap((widget) => widget.input_targets.flatMap((target) => [target.keyAdd, target.keySub])).filter(Boolean);
		if (rowKeys.length) rows++;
		assert.equal(new Set(rowKeys).size, rowKeys.length, `${piece.id}: two buttons on one key (${rowKeys})`);
		assert.deepEqual(rowKeys.filter((key) => others.includes(key)), [], `${piece.id}: a button and an input on one key`);
	}
	assert.ok(rows > 5);
});
