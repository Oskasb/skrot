#!/usr/bin/env node
// Write the content index, as the editor server does while it runs.
//
//   npm run build:index                 data/json/index.json
//   npm run build:index -- --bundle     and data/content_bundle.json (the published site; not committed)

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentIndex } from '../contentIndex.js';

const index = new ContentIndex(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data'));
index.scan();
console.log(`${index.files.size} files, index ${index.writeIndex() ? 'written' : 'unchanged'}`);
if (process.argv.includes('--bundle')) {
	index.writeBundle();
	console.log('bundle written');
}
