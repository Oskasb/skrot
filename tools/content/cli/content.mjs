#!/usr/bin/env node
// Look things up in the content without opening its many small files.

import path from 'node:path';
import { ContentQuery } from '../contentQuery.js';
import { formatJson } from '../jsonFormat.js';

const USAGE = `Usage: node tools/content/cli/content.mjs <command> [options]

  show <id>... [--follow <n>]   documents with their entries in place, as the game gets them; with --follow also the
                                documents they declare they use, up to n steps away
  uses <id>                     what a document and its entries name
  used-by <id>                  who names it
  find <text> [--entries]       ids with this text in them
  schema <name | id> [--depth <n>]   the fields of a schema, or of the schema of a document

An entry shown in place is a file of its own: <folder of the document>/<its id>/<its id>__<list>_<entry id>.json
(find <id> --entries lists them). <id> may also be the path of a document.`;

const args = process.argv.slice(2);
const words = [];
const options = { follow: 0, depth: 6, entries: false };
try {
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--entries') options.entries = true;
		else if (args[i] === '--follow' || args[i] === '--depth') {
			const value = Number(args[++i]);
			if (!Number.isInteger(value) || value < 0) throw new Error(`${args[i - 1]} needs a number`);
			options[args[i - 1].slice(2)] = value;
		} else if (args[i].startsWith('-') && !/^(-h|--help)$/.test(args[i])) throw new Error(`unknown option ${args[i]}`);
		else words.push(args[i]);
	}
	run(words);
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}

function run([command, ...names]) {
	const commands = ['show', 'uses', 'used-by', 'find', 'schema'];
	if (!commands.includes(command) || !names.length) {
		console.log(USAGE);
		if (command && !/^(-h|--help)$/.test(command)) process.exitCode = 2;
		return;
	}
	const query = new ContentQuery();
	const fileOf = (file) => path.relative(process.cwd(), file).replace(/\\/g, '/');
	const list = (rows) => {
		for (const { id, kind, schema, at } of rows) console.log(`${id}  (${schema})  ${kind}  ${at}`);
		console.log(`${rows.length} document(s)`);
	};
	if (command === 'show') {
		const shown = new Set(names.flatMap((name) => query.follow(query.idOf(name), options.follow)));
		for (const id of shown) {
			const { schema, file, payload } = query.show(id);
			console.log(`// ${id}  ${schema}  ${fileOf(file)}\n${formatJson(payload)}`);
		}
	} else if (command === 'uses') list(query.uses(query.idOf(names[0])));
	else if (command === 'used-by') list(query.usedBy(query.idOf(names[0])));
	else if (command === 'find') {
		const ids = query.find(names[0], options);
		for (const id of ids) console.log(`${id}  ${fileOf(query.files.get(id))}`);
		console.log(`${ids.length} document(s)`);
	} else {
		const { urn, file, description, lines } = query.schema(names[0], options);
		console.log(`// ${urn}  ${fileOf(file)}${description ? `\n// ${description}` : ''}\n${lines.join('\n')}`);
	}
}
