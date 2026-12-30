#!/usr/bin/env node
// Enum generator CLI (see tools/content/enums.js).
//
//   npm run gen:enums                 write data/schemas/enums/*.schema.json and ENUMS.generated.js from the master doc
//   npm run gen:enums -- --check      only report stale files; exit 1 if any

import { checkEnumOutputs, writeEnumOutputs } from '../enums.js';

const check = process.argv.includes('--check');
if (check) {
	const problems = checkEnumOutputs();
	for (const p of problems) console.log(`${p.problem.padEnd(7)} ${p.file}`);
	console.log(problems.length ? `${problems.length} generated enum file(s) out of date: run npm run gen:enums` : 'generated enum files are up to date');
	process.exit(problems.length ? 1 : 0);
}
const changed = writeEnumOutputs();
for (const c of changed) console.log(c);
console.log(changed.length ? `${changed.length} file(s) changed` : 'generated enum files are up to date');
