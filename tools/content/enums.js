// Enum generation: one master doc (data/json/enums/enums_master.json, urn:skrot:config:Enums) is the source of the
// string enum sets that data names. From it this module builds
//   data/schemas/enums/<Group>.schema.json        one {"enum": [...]} schema per group (urn:skrot:enums:<Group>)
//   client/js/application/ENUMS.generated.js      a static ES module with the groups whose source is "master"
// ENUMS.js imports the generated module synchronously (workers and the server import ENUMS), so it must stay a plain
// static module, never a fetched doc.
//
// Group sources:
//   master    ENUMS.<Group> is built from the generated module as {NAME: 'NAME'}
//   ENUMS.js  ENUMS.<Group> keeps its hand-written numbers (wire, worker-buffer and texture indices); the master only
//             lists the names data may use, which must equal the group's keys in ENUMS.js (checked by test:content)
//
// npm run gen:enums writes the files; npm run gen:enums -- --check (and test:content) report stale ones.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatJson } from './jsonFormat.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const ENUM_PATHS = {
	master: path.join(REPO_ROOT, 'data', 'json', 'enums', 'enums_master.json'),
	schemaDir: path.join(REPO_ROOT, 'data', 'schemas', 'enums'),
	module: path.join(REPO_ROOT, 'client', 'js', 'application', 'ENUMS.generated.js'),
};

const rel = (p) => path.relative(REPO_ROOT, p).replace(/\\/g, '/');
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** The master doc's groups: { <Group>: { description, source, values, mirrors? } }. */
export function readMasterGroups(file = ENUM_PATHS.master) {
	const doc = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
	return doc.data.groups;
}

export function enumSchema(name, group) {
	return {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		title: name,
		description: group.description,
		$comment: `Generated from ${rel(ENUM_PATHS.master)} by tools/content/cli/generate-enums.mjs; do not edit.`,
		type: 'string',
		enum: group.values,
	};
}

export function generatedModule(groups) {
	const names = Object.keys(groups).filter((n) => groups[n].source === 'master');
	const lines = [
		`// Generated from ${rel(ENUM_PATHS.master)} by tools/content/cli/generate-enums.mjs. Do not edit:`,
		'// change the master doc and run `npm run gen:enums`. ENUMS.js copies these groups into ENUMS.',
		'',
	];
	for (const name of names) {
		lines.push(`export const ${name} = Object.freeze({`);
		const values = groups[name].values;
		values.forEach((v, i) => {
			const key = IDENT.test(v) ? v : JSON.stringify(v);
			const str = `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
			lines.push(`    ${key}: ${str}${i < values.length - 1 ? ',' : ''}`);
		});
		lines.push('});', '');
	}
	lines.push(`export const GENERATED_ENUMS = Object.freeze({${names.join(', ')}});`, '');
	return lines.join('\n');
}

/** Every generated file: Map of absolute path -> expected text (LF line endings). */
export function buildEnumOutputs(groups = readMasterGroups()) {
	const out = new Map();
	for (const [name, group] of Object.entries(groups)) {
		out.set(path.join(ENUM_PATHS.schemaDir, `${name}.schema.json`), formatJson(enumSchema(name, group)));
	}
	out.set(ENUM_PATHS.module, generatedModule(groups));
	return out;
}

const normalize = (text) => text.replace(/^﻿/, '').replace(/\r\n/g, '\n');

/** Files that differ from the master doc: [{ file, problem: 'missing' | 'stale' | 'extra' }] (repo-relative paths). */
export function checkEnumOutputs(groups = readMasterGroups()) {
	const expected = buildEnumOutputs(groups);
	const problems = [];
	for (const [file, text] of expected) {
		if (!fs.existsSync(file)) problems.push({ file: rel(file), problem: 'missing' });
		else if (normalize(fs.readFileSync(file, 'utf8')) !== text) problems.push({ file: rel(file), problem: 'stale' });
	}
	if (fs.existsSync(ENUM_PATHS.schemaDir)) {
		for (const name of fs.readdirSync(ENUM_PATHS.schemaDir)) {
			const file = path.join(ENUM_PATHS.schemaDir, name);
			if (!expected.has(file)) problems.push({ file: rel(file), problem: 'extra' });
		}
	}
	return problems;
}

/** Write every generated file and remove enum schemas the master no longer lists. Returns the changed files. */
export function writeEnumOutputs(groups = readMasterGroups()) {
	const changed = [];
	fs.mkdirSync(ENUM_PATHS.schemaDir, { recursive: true });
	for (const { file, problem } of checkEnumOutputs(groups)) {
		const abs = path.join(REPO_ROOT, file);
		if (problem === 'extra') fs.rmSync(abs);
		changed.push(`${problem === 'extra' ? 'removed' : 'wrote'} ${file}`);
	}
	for (const [file, text] of buildEnumOutputs(groups)) {
		if (changed.includes(`wrote ${rel(file)}`)) fs.writeFileSync(file, text);
	}
	return changed;
}
