// What the project is like, in numbers: how well the schemas explain the content, what nothing uses, where design
// values still sit in code, and what Claude has to read. goals.json has the goal of each number, PLAN.md the work.
// Every number comes from the files in the repository, so the same files always give the same numbers.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { runAudit } from '../content/audit.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LONG_FILE = 500; // lines
const LIMITS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'enum', 'const'];

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n'); // the same numbers on every computer
const percent = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 100);

/** Files of the repository, new ones too, without the ignored and the deleted ones. */
function projectFiles() {
	const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
	return [...new Set(out.split('\0'))].filter((file) => file && fs.existsSync(path.join(ROOT, file)));
}

// What a player meets, and so should have its intent written down (data/json/design).
const DESIGNED = /^urn:skrot:(game:(Piece|Weapon|Turrets|FlightSchedule|Instruments|Scenario|MainMenu|AttackSetup|LandingSetup|FlightAssist|Boarding)|world:(World|Terrain|Site|Building|StructureGroup|Forest|Vegetation|Tree|Plant|Ocean|Sky|Clouds|Environments)|characters:(Character|CharacterMovement)|effects:ParticleEffect|visuals:LightTexture|vehicles:ArrestingGear|config:(render:Camera|physics:(World|Atmosphere)|ui:(Map|Units)))$/;

export function measureSchemas(schemas) {
	let fields = 0, described = 0, numbers = 0, limited = 0;
	const visit = (node) => {
		if (!node || typeof node !== 'object') return;
		if (!Array.isArray(node) && node.properties && typeof node.properties === 'object') {
			for (const [name, field] of Object.entries(node.properties)) {
				if (['_meta', 'data', 'id', 'entry_id'].includes(name)) continue;
				fields++;
				if (field.description || field.$ref) described++; // what it refers to says what it is
				if (field.type !== 'number' && field.type !== 'integer') continue;
				numbers++;
				if (LIMITS.some((key) => key in field)) limited++;
			}
		}
		Object.values(node).forEach(visit);
	};
	schemas.forEach(visit);
	return { described: percent(described, fields), limited: percent(limited, numbers) };
}

/** Documents that no code, page or tool names, nor any document that one of those leads to. */
export function unreached(reports, code) {
	const names = new Set(code.match(/[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*/g));
	const byId = new Map(reports.map((report) => [report.id, report]));
	// Lists by the start of a name: sites in the game (SiteSystem.js), and what the editors offer to choose from.
	const starts = ['site_', ...[...code.matchAll(/\.startsWith\('([a-z0-9]+_(?:[a-z0-9]+_)*)'\)/g)].map((match) => match[1])];
	const queue = [...byId.keys()].filter((id) => names.has(id) || !id.includes('__') && starts.some((start) => id.startsWith(start)));
	const seen = new Set();
	while (queue.length) {
		const id = queue.pop();
		if (seen.has(id) || !byId.has(id)) continue;
		seen.add(id);
		for (const ref of byId.get(id).dependsOn) queue.push(ref.id);
	}
	return reports.filter((report) => !seen.has(report.id));
}

/** Numbers in constants at the top of a file, such as: const CLOSING = {most: 110, least: -40}; */
export function constantNumbers(code) {
	return (code.match(/^(?:export )?const [A-Z][A-Z0-9_]+ *=.*$/gm) ?? [])
		.reduce((sum, line) => sum + (line.replace(/\/\/.*$/, '').replace(/(['"]).*?\1/g, '').match(/(?<![\w.])\d+(?:\.\d+)?/g) ?? []).length, 0);
}

/** Names of files in the project's documentation that are not there: what it says about them is out of date. */
export function missingNames(text, basenames) {
	const names = [...text.matchAll(/`([^`\s]+\.(?:js|mjs|md|json|html))`/g)].map((match) => match[1]);
	return names.filter((name) => !/[<>*{…]/.test(name) && !basenames.has(path.posix.basename(name)));
}

export function measure() {
	const files = projectFiles();
	const ours = files.filter((file) => /^(client|tools|tests|Server|skrot)\/|^server\.js$/.test(file) && !file.includes('/worker/lib/'));
	const scripts = ours.filter((file) => /\.m?js$/.test(file) && !file.endsWith('.generated.js'));
	const schemaFiles = files.filter((file) => /^data\/schemas\/.*\.schema\.json$/.test(file));
	const schemaTexts = schemaFiles.map(read);
	const schemas = schemaTexts.map((text) => JSON.parse(text));
	const audit = runAudit();

	const code = files.filter((file) => /^(client|tools|skrot|html)\/.*\.(m?js|html)$|^[^/]+\.(html|js)$/.test(file)
		&& !file.startsWith('tools/content/migrate/') && !file.startsWith('tools/health/')).map(read).join('\n');
	const loose = unreached(audit.files, code).filter(({ schema }) => !/^urn:skrot:design:/.test(schema)); // designs are for people

	const subjects = audit.files.filter(({ schema, id }) => DESIGNED.test(schema) && !id.includes('__'));
	const covered = new Set(audit.files.filter(({ schema }) => /^urn:skrot:design:/.test(schema)).flatMap(({ dependsOn }) => dependsOn).filter((ref) => ref.path.startsWith('/data/covers/')).map(({ id }) => id));
	const withoutDesign = subjects.filter(({ id }) => !covered.has(id));

	const basenames = new Set([...files.map((file) => path.posix.basename(file)), 'index.json', 'content_bundle.json', 'settings.local.json']);
	const docs = files.filter((file) => file.endsWith('.md') && !file.startsWith('libs/') && file !== 'tools/health/PLAN.md');
	const missing = docs.flatMap((file) => missingNames(read(file), basenames).map((name) => `${file}: ${name}`));

	const long = scripts.map((file) => [file, read(file).split('\n').length]).filter(([, lines]) => lines > LONG_FILE).sort((a, b) => b[1] - a[1]);
	const sizes = schemaFiles.map((file, i) => [file, schemaTexts[i].length]).sort((a, b) => b[1] - a[1]);
	const { described, limited } = measureSchemas(schemas);
	const pilot = files.filter((file) => /^client\/js\/game\/player\/.*\.js$/.test(file) && !file.endsWith('.generated.js'));
	const constants = pilot.map((file) => [file, constantNumbers(read(file))]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
	const claude = files.includes('CLAUDE.md') ? read('CLAUDE.md').split('\n').length : 0;

	const folders = {};
	for (const { file } of loose) {
		const folder = file.split('/').slice(0, 2).join('/').replace(/\.json$/, '');
		folders[folder] = (folders[folder] ?? 0) + 1;
	}
	const rows = (list) => list.map(([file, n]) => `${n}  ${file}`);
	return {
		auditErrors: { value: audit.summary.errors, details: [] },
		auditWarnings: { value: audit.summary.warnings, details: audit.issues.filter((i) => i.severity === 'warning').map((i) => `${i.file}: ${i.message}`) },
		missingDocNames: { value: missing.length, details: missing },
		unreachedDocuments: { value: loose.length, details: rows(Object.entries(folders).sort((a, b) => b[1] - a[1])) },
		describedFields: { value: described, details: [] },
		limitedNumbers: { value: limited, details: [] },
		inferredSchemas: { value: schemas.filter((schema) => /^Generated from \d+ document/.test(schema.$comment ?? '')).length, details: [] },
		largestSchema: { value: sizes[0][1], details: rows(sizes.slice(0, 5)) },
		playerConstants: { value: constants.reduce((sum, [, n]) => sum + n, 0), details: rows(constants) },
		designedContent: { value: percent(subjects.length - withoutDesign.length, subjects.length), details: withoutDesign.map(({ id, schema }) => `${id}  ${schema}`) },
		designSchemas: { value: schemaFiles.filter((file) => file.startsWith('data/schemas/design/')).length, details: [] },
		longFiles: { value: long.length, details: rows(long) },
		longestFile: { value: long[0]?.[1] ?? 0, details: rows(long.slice(0, 1)) },
		claudeMdLines: { value: claude, details: [] },
		projectSkills: { value: files.filter((file) => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(file)).length, details: [] },
	};
}
