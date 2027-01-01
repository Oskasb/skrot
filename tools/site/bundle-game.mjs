#!/usr/bin/env node
// Bundles the code of the game for the published site: all modules of its page become one file. The tools are for
// local use and keep their single files.
//
//   node tools/site/bundle-game.mjs <site folder>
//
// Works on a copy of the repository (.github/workflows/pages.yml makes _site) and changes the page in it, so never run
// it on the repository itself: there it loads the single files, without a build step.
//
//   app.html with its modules   ->   app.html with app.bundle.js?v=<hash>, and app.bundle.js.map for the debugger
//
// The file name stays the same between versions: a page still in a browser's cache finds the new bundle.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild-wasm'; // the WebAssembly build: no program file to install

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PAGE = 'skrot/html/app.html';
const IMPORT_MAP = /[ \t]*<script type="importmap">([\s\S]*?)<\/script>\r?\n?/;
const MODULE_SCRIPT = /<script type="module"(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g;

/** The page's import map for esbuild. Urls in it are relative to the page. */
function importMapPlugin(imports, pageDir) {
	return {
		name: 'import-map',
		setup(build) {
			build.onResolve({ filter: /^[^./]/ }, ({ path: name }) => {
				if (name in imports) return { path: path.resolve(pageDir, imports[name]) };
				const prefix = Object.keys(imports).find((key) => key.endsWith('/') && name.startsWith(key));
				return prefix ? { path: path.resolve(pageDir, imports[prefix], name.slice(prefix.length)) } : undefined;
			});
		},
	};
}

/** import.meta.url stays the url of the module it is written in, not of the bundle. */
function moduleUrlPlugin(pageDir) {
	return {
		name: 'module-url',
		setup(build) {
			build.onLoad({ filter: /\.js$/ }, (args) => {
				const code = fs.readFileSync(args.path, 'utf8');
				if (!code.includes('import.meta.url')) return undefined;
				const url = path.relative(pageDir, args.path).split(path.sep).join('/');
				return { contents: code.replaceAll('import.meta.url', `new URL(${JSON.stringify(url)}, import.meta.url).href`), loader: 'js' };
			});
		},
	};
}

async function bundlePage(page) {
	const html = fs.readFileSync(page, 'utf8');
	const importMap = html.match(IMPORT_MAP);
	if (!importMap) throw new Error(`${page}: no import map`);
	const scripts = [...html.matchAll(MODULE_SCRIPT)];
	if (scripts.length !== 1) throw new Error(`${page}: ${scripts.length} module scripts, expected one`);
	const [tag, src, inline] = scripts[0];
	const pageDir = path.dirname(page);
	const name = path.basename(page, '.html') + '.bundle.js';

	const result = await esbuild.build({
		...(src ? { entryPoints: [path.resolve(pageDir, src)] } : { stdin: { contents: inline, resolveDir: pageDir, sourcefile: path.basename(page) } }),
		outfile: path.join(pageDir, name),
		bundle: true,
		format: 'esm',
		target: 'es2022',
		minify: true,
		sourcemap: true,
		metafile: true,
		write: false,
		logLevel: 'warning',
		logOverride: { 'impossible-typeof': 'silent' },
		plugins: [importMapPlugin(JSON.parse(importMap[1]).imports, pageDir), moduleUrlPlugin(pageDir)],
	});
	for (const file of result.outputFiles) fs.writeFileSync(file.path, file.contents);

	const code = result.outputFiles.find((file) => file.path.endsWith('.js')).contents;
	const hash = createHash('sha256').update(code).digest('base64url').slice(0, 12);
	fs.writeFileSync(page, html.replace(tag, () => `<script type="module" src="${name}?v=${hash}"></script>`).replace(IMPORT_MAP, ''));
	return { files: Object.keys(result.metafile.inputs).length, bytes: code.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const site = path.resolve(process.argv[2] ?? '');
	if (!process.argv[2] || site === REPO_ROOT) {
		console.error('Usage: node tools/site/bundle-game.mjs <site folder>, a copy of the repository');
		process.exit(1);
	}
	const keepEnv = path.join(REPO_ROOT, 'tools/site/keep-env.cjs').split(path.sep).join('/');
	process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --require "${keepEnv}"`;
	const { files, bytes } = await bundlePage(path.join(site, PAGE));
	console.log(`${PAGE}: ${files} files, ${(bytes / 1e6).toFixed(2)} MB`);
	await esbuild.stop();
}
