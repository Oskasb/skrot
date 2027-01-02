// The layers of client/js, lowest first (client/js/README.md). A file may import from its own layer and the ones below
// it, never from one above, and no files may import each other in a loop: then any part can be read, changed and tested
// without the parts that use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CLIENT = path.join(ROOT, 'client/js');

const LAYERS = [
	['core', /^application\/(MATH|ENUMS|ENUMS\.generated)\.js$|^application\/event\//],
	['data', /^data_pipeline\/|^application\/(load|setup|utils)\//],
	['engine', /^3d\/|^application\/(physics|debug|audio)\//],
	['ui', /^application\/ui\//],
	['game', /^game\//],
	['startup', /^startup\/|^Client\.js$/],
];
const IMPORT = /\b(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;

const files = fs.readdirSync(CLIENT, { recursive: true }).map((f) => f.split(path.sep).join('/')).filter((f) => f.endsWith('.js'));
const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const layerOf = (file) => LAYERS.findIndex(([, pattern]) => pattern.test(file));
const imports = new Map(files.map((file) => {
	const code = withoutComments(fs.readFileSync(path.join(CLIENT, file), 'utf8'));
	return [file, [...code.matchAll(IMPORT)].map((m) => path.posix.join(path.posix.dirname(file), m[1]))];
}));

test('every client file belongs to a layer', () => {
	assert.ok(files.length > 200);
	assert.deepEqual(files.filter((file) => layerOf(file) === -1), []);
});

test('imports of client files exist, and stay out of the tools', () => {
	const wrong = [];
	for (const [file, targets] of imports) {
		for (const target of targets) {
			const inLibs = target.startsWith('../../libs/');
			if (!(inLibs ? fs.existsSync(path.join(CLIENT, target)) : imports.has(target))) wrong.push(`${file} -> ${target}`);
		}
	}
	assert.deepEqual(wrong, []);
});

test('the scene, camera and renderer are imported, not taken from a global', () => {
	const wrong = files.filter((file) => /\bwindow\.ThreeAPI\b|(?<![\w/])ThreeAPI\./.test(withoutComments(fs.readFileSync(path.join(CLIENT, file), 'utf8')).replace(/["'][^"'\n]*["']/g, '""')));
	assert.deepEqual(wrong, []);
});

test('no client file imports from a higher layer', () => {
	const wrong = [];
	for (const [file, targets] of imports) {
		for (const target of targets) {
			if (layerOf(target) > layerOf(file)) wrong.push(`${file} (${LAYERS[layerOf(file)][0]}) -> ${target} (${LAYERS[layerOf(target)][0]})`);
		}
	}
	assert.deepEqual(wrong, []);
});

test('the reusable audio engine does not import Skrot modules', () => {
	const audioFiles = files.filter((file) => file.startsWith('application/audio/'));
	assert.ok(audioFiles.length > 0);
	const importsOutsideAudio = audioFiles.flatMap((file) => (imports.get(file) ?? [])
		.filter((target) => !target.startsWith('application/audio/'))
		.map((target) => `${file} -> ${target}`));
	assert.deepEqual(importsOutsideAudio, []);
});

test('no client files import each other in a loop', () => {
	const done = new Set();
	const trail = [];
	const loops = [];
	const visit = (file) => {
		const at = trail.indexOf(file);
		if (at !== -1) loops.push([...trail.slice(at), file].join(' -> '));
		if (at !== -1 || done.has(file)) return;
		trail.push(file);
		for (const target of imports.get(file) ?? []) visit(target);
		trail.pop();
		done.add(file);
	};
	files.forEach(visit);
	assert.deepEqual(loops, []);
});
