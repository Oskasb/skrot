#!/usr/bin/env node
// The project's numbers against their goals, by step of the plan (PLAN.md).
//
//   npm run health                     every number, and which step of the plan is next
//   npm run health -- --details <name> what a number is made of, e.g. longFiles
//   npm run health -- --check          exit 1 when a number is worse than its limit in goals.json
//   npm run health -- --record         move the limits up to what has been reached; never the other way

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { measure } from './measure.js';
import { formatJson } from '../content/jsonFormat.js';
import { compare, openTasks, tighten } from './goals.js';

const FILE = fileURLToPath(new URL('./goals.json', import.meta.url));
const args = process.argv.slice(2);
const known = ['--check', '--record', '--details'];
const goals = JSON.parse(fs.readFileSync(FILE, 'utf8'));

if (args[0] && !known.includes(args[0]) || args[0] === '--details' && !goals.measures[args[1]]) {
	console.error(`Usage: npm run health [-- --check | --record | --details <${Object.keys(goals.measures).join(' | ')}>]`);
	process.exit(2);
}

const measured = measure();
if (args[0] === '--details') {
	console.log(`${args[1]}: ${measured[args[1]].value}\n${measured[args[1]].details.map((line) => `  ${line}`).join('\n')}`);
	process.exit(0);
}

const { rows, steps, next } = compare(goals, measured, openTasks(fs.readFileSync(new URL('./PLAN.md', import.meta.url), 'utf8')));
for (const step of steps) {
	console.log(`\n${step.done ? '✔' : step.id === next?.id ? '→' : ' '} ${step.id} ${step.title}${step.open ? `   (${step.open} open in PLAN.md)` : ''}`);
	for (const row of rows.filter((r) => r.step === step.id)) {
		const mark = row.worse ? '✖' : row.reached ? '✔' : '·';
		console.log(`    ${mark} ${row.name.padEnd(20)} ${String(row.value).padStart(7)}   goal ${row.better === 'less' ? '≤' : '≥'} ${row.goal}${row.worse ? `   WORSE than its limit ${row.limit}` : ''}   ${row.what}`);
	}
}
console.log(next ? `\nNext: ${next.id} ${next.title} (tools/health/PLAN.md)` : '\nEvery goal is reached: set new ones (tools/health/PLAN.md, Maintenance)');

if (args[0] === '--record') {
	const moved = tighten(goals, measured);
	if (moved.length) fs.writeFileSync(FILE, formatJson(goals));
	console.log(moved.length ? `Recorded: ${moved.join(', ')}` : 'Nothing to record');
}
const worse = rows.filter((row) => row.worse);
if (args[0] === '--check' && worse.length) {
	console.error(`\n${worse.map((row) => `${row.name} is ${row.value}, its limit is ${row.limit} (npm run health -- --details ${row.name})`).join('\n')}`);
	process.exit(1);
}
