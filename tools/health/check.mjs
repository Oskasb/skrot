#!/usr/bin/env node
// npm run check: everything that should be right before a commit, at the same time. Shows the output of what failed.
// With names (audit enums tests health) only those.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CHECKS = {
	audit: ['tools/content/cli/audit.mjs'],
	enums: ['tools/content/cli/generate-enums.mjs', '--check'],
	tests: ['--test', '--test-reporter=spec', 'tests/content/**/*.test.js'],
	health: ['tools/health/health.mjs', '--check'],
};

const names = process.argv.slice(2);
const unknown = names.filter((name) => !(name in CHECKS));
if (unknown.length) {
	console.error(`Unknown check ${unknown.join(', ')}; there are ${Object.keys(CHECKS).join(', ')}`);
	process.exit(2);
}

const results = await Promise.all(Object.entries(CHECKS).filter(([name]) => !names.length || names.includes(name)).map(([name, args]) => new Promise((resolve) => {
	const started = Date.now();
	const child = spawn(process.execPath, args, { cwd: fileURLToPath(new URL('../..', import.meta.url)) });
	let output = '';
	child.stdout.on('data', (data) => { output += data; });
	child.stderr.on('data', (data) => { output += data; });
	child.on('error', (error) => { output += error.message; });
	child.on('close', (code) => resolve({ name, ok: code === 0, output, seconds: (Date.now() - started) / 1000 }));
})));

for (const { ok, name, output } of results) if (!ok) console.log(`---- ${name}\n${name === 'tests' ? output.slice(Math.max(0, output.indexOf('failing tests'))) : output}`);
for (const { ok, name, seconds } of results) console.log(`${ok ? '✔' : '✖'} ${name}  ${seconds.toFixed(1)} s`);
process.exitCode = results.every(({ ok }) => ok) ? 0 : 1;
