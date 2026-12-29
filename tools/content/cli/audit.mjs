#!/usr/bin/env node
// Content audit CLI.
//
//   npm run audit:content                         audit everything
//   npm run audit:content -- <path> [<path>...]   only report issues for these files/folders
//   npm run audit:content -- --json report.json   also write the full report as JSON
//   npm run audit:content -- --coverage           list untyped files (no schema yet) per folder
//
// Paths may be given relative to the repo root (data/json/...) or to data/json.
// Exit code: 0 clean, 1 errors in the reported set (schema errors always count), 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { runAudit, DEFAULTS, UNTYPED_URN } from '../audit.js';

const args = process.argv.slice(2);
const filters = [];
let jsonOut = null;
let coverage = false;
for (let i = 0; i < args.length; i++) {
	const a = args[i];
	if (a === '--json') jsonOut = args[++i];
	else if (a === '--coverage') coverage = true;
	else if (a === '-h' || a === '--help') {
		console.log('Usage: npm run audit:content -- [paths...] [--json <out.json>] [--coverage]');
		process.exit(0);
	} else if (a.startsWith('--')) {
		console.error(`Unknown option ${a}`);
		process.exit(2);
	} else filters.push(a);
}
if (args.includes('--json') && !jsonOut) {
	console.error('--json needs an output path');
	process.exit(2);
}

const contentRel = (p) => {
	const rel = path.relative(DEFAULTS.contentRoot, path.resolve(p)).replace(/\\/g, '/');
	return rel.startsWith('..') ? p.replace(/\\/g, '/') : rel;
};
const prefixes = filters.map(contentRel);
const inScope = (i) => i.scope === 'schema' || prefixes.length === 0 || prefixes.some((p) => i.file === p || i.file.startsWith(p.replace(/\/?$/, '/')));

const report = runAudit();
const shown = report.issues.filter(inScope);

const byFile = new Map();
for (const i of shown) {
	if (!byFile.has(i.file)) byFile.set(i.file, []);
	byFile.get(i.file).push(i);
}
for (const [file, list] of byFile) {
	const worst = list.some((i) => i.severity === 'error') ? 'FAIL' : 'WARN';
	console.log(`${worst} ${file}`);
	for (const i of list) console.log(`  ${i.severity === 'error' ? '✖' : '!'} [${i.code}] ${i.message}`);
}

if (coverage) {
	const untypedByDir = new Map();
	for (const f of report.files) {
		if (f.schema !== UNTYPED_URN) continue;
		const dir = path.posix.dirname(f.file);
		untypedByDir.set(dir, (untypedByDir.get(dir) || 0) + 1);
	}
	console.log(`\nFiles on ${UNTYPED_URN} (no schema for their content type yet), by folder:`);
	for (const [dir, n] of [...untypedByDir].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${dir}`);
}

const s = report.summary;
const errors = shown.filter((i) => i.severity === 'error').length;
const warnings = shown.length - errors;
console.log(
	`\n${s.schemas} schemas · ${s.files} files · ${s.typed} typed · ${s.untyped} untyped · ${s.valid} valid · ${s.invalid} invalid · ${s.refsChecked} declared refs · ${s.dependencies} dependencies`,
);
console.log(`${errors} error(s), ${warnings} warning(s)${prefixes.length ? ' in scope' : ''}`);

if (jsonOut) {
	fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2));
	console.log(`Report written to ${jsonOut}`);
}
process.exit(errors > 0 ? 1 : 0);
