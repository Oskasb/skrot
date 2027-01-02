// How the project's numbers are taken and compared (tools/health). The numbers themselves: npm run health -- --check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { constantNumbers, measureSchemas, missingNames, unreached } from '../../tools/health/measure.js';
import { compare, openTasks, tighten } from '../../tools/health/goals.js';

const read = (name) => fs.readFileSync(new URL(`../../tools/health/${name}`, import.meta.url), 'utf8');

test('described and limited fields are counted, at every depth', () => {
	const schema = { properties: { data: { properties: {
		id: {},
		mass: { type: 'number', minimum: 0, description: 'kg' },
		parts: { type: 'array', items: { properties: { size: { type: 'number' } } } },
	} } } };
	assert.deepEqual(measureSchemas([schema]), { described: 33.3, limited: 50 });
});

test('a document is reached by name from code, or through one that is', () => {
	const doc = (id, ...uses) => ({ id, dependsOn: uses.map((use) => ({ id: use })) });
	const reports = [doc('piece_a', 'model_a'), doc('model_a'), doc('site_harbour'), doc('old_a', 'old_b'), doc('old_b')];
	assert.deepEqual(unreached(reports, "load('piece_a')").map(({ id }) => id), ['old_a', 'old_b']);
	assert.deepEqual(unreached(reports, "ids.filter((id) => id.startsWith('old_'))").map(({ id }) => id), ['piece_a', 'model_a'], 'editors list by the start of a name');
});

test('numbers in top-level constants are counted, not those in names, texts, comments or functions', () => {
	assert.equal(constantNumbers("const SPEED = {most: 110, least: -4.5}; // 3 m\nconst NAME = 'mk 7';\nconst AXIS2 = new Vector3();\n\tconst LOCAL = 5;\nlet x = 2;"), 2);
});

test('names of files that are gone are found in documentation', () => {
	assert.deepEqual(missingNames('`a/here.js`, `gone.js`, `<id>.json` and `npm run x`', new Set(['here.js'])), ['gone.js']);
});

test('limits only move for the better, and a step needs its numbers and its boxes', () => {
	const goals = { steps: [{ id: 'M1' }, { id: 'M2' }], measures: {
		few: { step: 'M1', better: 'less', limit: 10, goal: 5 },
		many: { step: 'M2', better: 'more', limit: 10, goal: 20 },
		room: { step: 'M1', better: 'less', limit: 100, goal: 100, budget: true },
	} };
	const measured = { few: { value: 5 }, many: { value: 8 }, room: { value: 60 } };
	assert.equal(compare(goals, measured).next.id, 'M2');
	assert.equal(compare(goals, measured, { M1: 1 }).next.id, 'M1');
	assert.deepEqual(compare(goals, measured).rows.map(({ worse }) => worse), [false, true, false]);
	assert.deepEqual(tighten(goals, measured), ['few 10 -> 5']);
	assert.equal(goals.measures.many.limit, 10);
});

test('the plan and the goals have the same steps', () => {
	const { steps, measures } = JSON.parse(read('goals.json'));
	const headings = [...read('PLAN.md').matchAll(/^## (M\d+) (.+)$/gm)].map(([, id, title]) => ({ id, title: title.trim() }));
	assert.deepEqual(headings, steps);
	for (const { step } of Object.values(measures)) assert.ok(steps.some(({ id }) => id === step));
	assert.deepEqual(openTasks('## A\n- [ ] x\n- [x] y\n## B\n- [ ] z\n- [ ] w'), { A: 1, B: 2 });
});
