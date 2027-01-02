// When Claude is about to finish and content or schemas differ from the last commit, the content audit runs. Errors go
// back to Claude, once. At the end and not after each edit: a list and its new entry are two files, and between the two
// edits the content is wrong.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MOST = 6000; // characters

let input = '';
for await (const part of process.stdin) input += part;
let again = false;
try { again = JSON.parse(input).stop_hook_active === true; } catch { /* started by hand */ }

const run = (command, args) => spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' });
if (!again && run('git', ['status', '--porcelain', '--', 'data/json', 'data/schemas']).stdout?.trim()) {
	const audit = run(process.execPath, ['tools/content/cli/audit.mjs']);
	if (audit.status === 1) {
		const failed = audit.stdout.split(/\n(?=FAIL |WARN |\n)/).filter((block) => block.startsWith('FAIL')).join('\n');
		console.error(`The content audit has errors. Put right what comes from your changes. If some come from edits that are not yours, leave those files and tell the user.\n\n${(failed || audit.stderr || audit.stdout).slice(0, MOST)}`);
		process.exitCode = 2;
	}
}
