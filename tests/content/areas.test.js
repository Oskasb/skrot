// The areas of sites and terrain: the outline rules, which area a position is in, the editor's undo and what it saves,
// and the documents themselves.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crossesItself, hullAround, nearestSide, outlineContains, outlineSize } from '../../client/js/application/utils/AreaShape.js';
import { AreaFinder } from '../../client/js/game/world/areas/AreaFinder.js';
import { AreaEditor, textOf } from '../../tools/terrain/areaEditor.js';
import { suggestOutline } from '../../tools/terrain/areaOutline.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const square = (x, z, side) => [[x, z], [x + side, z], [x + side, z + side], [x, z + side]];

test('outlines: inside, size, crossing sides, nearest side', () => {
	const notch = [[0, 0], [10, 0], [10, 10], [5, 2], [0, 10]];
	assert.ok(outlineContains(notch, 1, 5));
	assert.ok(!outlineContains(notch, 5, 5), 'in the notch is outside');
	assert.equal(outlineSize(square(3, 4, 10)), 100);
	assert.ok(!crossesItself(notch));
	assert.ok(crossesItself([[0, 0], [10, 10], [10, 0], [0, 10]]));
	assert.deepEqual(nearestSide(square(0, 0, 10), 12, 4), { side: 1, distance: 2, point: [10, 4] });
	assert.equal(hullAround([...square(0, 0, 10), [5, 5], [5, 0]]).length, 4);
});

test('the smallest named area around a position counts', () => {
	const finder = new AreaFinder();
	finder.set('a', { id: 'city', label: 'City' }, square(0, 0, 100));
	finder.set('b', { id: 'centre', label: 'Centre' }, square(40, 40, 20));
	finder.set('c', { id: 'nameless' }, square(45, 45, 2));
	finder.set('terrain/0/f', { id: 'wood', label: 'Wood' }, square(0, 0, 10), [1000, 0]);
	assert.equal(finder.at(10, 10).id, 'city');
	assert.equal(finder.at(46, 46).id, 'centre');
	assert.equal(finder.at(1005, 5).id, 'wood', 'moved to the origin of its terrain');
	assert.equal(finder.at(500, 500), null);
	finder.clear('terrain/');
	assert.equal(finder.at(1005, 5), null);
});

function makeEditor() {
	const undo = [];
	const editor = new AreaEditor({
		toScreen: (x, y, z) => ({ x, y: z }), heightAt: () => 7,
		onEdit: (before) => { if (AreaEditor.key(before) !== AreaEditor.key(editor.snapshot())) undo.push(before); },
	});
	const site = { _meta: {}, data: { id: 'site_a', label: 'A', pos: [50, 0, 50], area: square(0, 0, 100), buildings: ['b1'] } };
	editor.load([{ path: 'a.json', doc: site }], { path: 't.json', isNew: true, doc: { _meta: {}, data: { id: 't', areas: [] } } });
	const click = (x, z, keys = {}) => { const drag = editor.down(x, z, { x, y: 7, z }, keys); if (drag) editor.up(); };
	return { editor, undo, click };
}

test('editor: drawing a site, undo and redo, and what there is to save', () => {
	const { editor, undo, click } = makeEditor();
	assert.equal(editor.changed().length, 0);
	editor.addSite('New Village', 'village', 'terrain_a', () => false, (id) => `${id}.json`);
	assert.equal(editor.changed().length, 0, 'nothing to save before it has an outline');
	for (const [x, z] of [[200, 200], [300, 200], [300, 300]]) click(x, z);
	assert.equal(undo.length, 0);
	click(200, 200); // the first corner closes it
	assert.equal(editor.drawing, null);
	assert.deepEqual(editor.data().pos, [250, 7, 250]);
	assert.deepEqual(editor.changed().map((e) => e.path), ['site_new_village.json']);
	assert.equal(undo.length, 1);

	editor.swap(undo[0]);
	assert.equal(editor.sites.has('site_new_village'), false);
	assert.equal(editor.changed().length, 0);
	editor.swap(undo[0]);
	assert.equal(editor.changed().length, 1);
});

test('editor: an area that is abandoned while drawing is gone', () => {
	const { editor, undo, click } = makeEditor();
	editor.addTerrainArea('forest');
	click(200, 200);
	editor.addTerrainArea('cliffs');
	assert.deepEqual(editor.terrainAreas.map((a) => a.id), ['cliffs']);
	editor.select(null);
	assert.equal(editor.terrainAreas.length, 0);
	assert.equal(undo.length, 0);
});

test('editor: corners are moved, added and removed, each one undo step', () => {
	const { editor, undo, click } = makeEditor();
	const saved = textOf(editor.sites.get('site_a').doc);
	click(50, 50);
	assert.deepEqual(editor.selected, { kind: 'site', id: 'site_a' });
	assert.equal(undo.length, 0, 'selecting is not an edit');
	assert.ok(editor.down(100, 100, { x: 100, y: 7, z: 100 }, {}));
	editor.move({ x: 120, y: 7, z: 130 });
	editor.move({ x: 140, y: 7, z: 130 });
	editor.up();
	assert.deepEqual(editor.data().area[2], [140, 130]);
	click(50, 0, { shift: true });
	assert.equal(editor.data().area.length, 5);
	click(50, 0, { alt: true });
	assert.equal(editor.data().area.length, 4);
	assert.equal(undo.length, 3);
	click(50, 50);
	assert.equal(undo.length, 3, 'a click inside does not move the outline');
	while (undo.length) editor.swap(undo.pop());
	assert.equal(textOf(editor.sites.get('site_a').doc), saved);
	assert.equal(editor.changed().length, 0);
});

test('editor: removing and restoring an outline leaves the document as it was', () => {
	const { editor } = makeEditor();
	editor.select({ kind: 'site', id: 'site_a' });
	const before = editor.snapshot();
	editor.remove();
	assert.equal(editor.data().area, undefined);
	assert.equal(editor.changed().length, 1);
	editor.swap(before);
	assert.equal(editor.changed().length, 0);
});

test('a first outline goes round the buildings, a runway near an airport, or a lone place', () => {
	const pad = { cx: 0, cz: 0, hx: 10, hz: 10, angle: 0, y: 0 };
	const runway = { type: 'runway', x0: 20, z0: -100, x1: 29, z1: 99 };
	const site = { category: 'compound', pos: [0, 0, 0] };
	assert.equal(outlineSize(suggestOutline(site, [pad], [runway], 10)), 100 * 100);
	const airport = suggestOutline({ ...site, category: 'airport' }, [pad], [runway], 10);
	assert.ok(outlineContains(airport, 250, 900) && !crossesItself(airport));
	assert.ok(outlineContains(suggestOutline(site, []), 200, 0));
});

test('the outlines in the documents do not cross themselves, and ids of terrain areas are unique', () => {
	const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8')).data;
	const dir = path.join(ROOT, 'data/json/assets/world');
	for (const f of fs.readdirSync(path.join(dir, 'sites')).filter((n) => n.endsWith('.json'))) {
		const site = read(path.join(dir, 'sites', f));
		if (site.area) assert.ok(!crossesItself(site.area), site.id);
	}
	for (const f of fs.readdirSync(path.join(dir, 'terrain')).filter((n) => n.startsWith('terrain_areas_'))) {
		const { areas } = read(path.join(dir, 'terrain', f));
		assert.equal(new Set(areas.map((a) => a.id)).size, areas.length, f);
		for (const a of areas) assert.ok(!crossesItself(a.area), `${f} ${a.id}`);
	}
});
