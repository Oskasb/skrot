#!/usr/bin/env node
// What Claude's sessions in this project cost, per week, from its logs on this computer. Prints totals only, and sends
// and writes nothing.
//
//   npm run health:sessions [-- <folder of the logs>]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { ROOT } from './measure.js';

const folder = process.argv[2] ?? path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects', ROOT.replace(/[^A-Za-z0-9]/g, '-'));
if (!fs.existsSync(folder)) {
	console.error(`No logs in ${folder}`);
	process.exit(1);
}

const weekOf = (time) => {
	const day = new Date(time);
	day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
	return day.toISOString().slice(0, 10);
};
const sizeOf = (content) => (typeof content === 'string' ? content.length : (content ?? []).reduce((sum, part) => sum + (part.text?.length ?? 0), 0));

const weeks = new Map();
async function readSession(file) {
	const seen = new Set(); // a resumed session repeats what was there
	for await (const line of readline.createInterface({ input: fs.createReadStream(file) })) {
		let entry;
		try { entry = JSON.parse(line); } catch { continue; }
		if (!entry.timestamp || entry.isSidechain || seen.has(entry.uuid)) continue;
		seen.add(entry.uuid);
		const key = weekOf(entry.timestamp);
		if (!weeks.has(key)) weeks.set(key, { sessions: new Set(), requests: 0, peak: 0, compactions: 0, read: 0 });
		const week = weeks.get(key);
		if (entry.subtype === 'compact_boundary') week.compactions++;
		const { message } = entry;
		if (!message) continue;
		week.sessions.add(file);
		const { usage } = message;
		if (usage) week.peak = Math.max(week.peak, (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0));
		if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary) continue;
		const parts = Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }];
		const results = parts.filter((part) => part.type === 'tool_result');
		for (const result of results) week.read += sizeOf(result.content);
		if (!results.length && parts.some((part) => part.type === 'text' && part.text && !part.text.startsWith('<') && !part.text.startsWith('[Request interrupted'))) week.requests++;
	}
}
await Promise.all(fs.readdirSync(folder).filter((name) => name.endsWith('.jsonl')).map((name) => readSession(path.join(folder, name))));

console.table(Object.fromEntries([...weeks].sort().map(([week, w]) => [week, {
	sessions: w.sessions.size,
	requests: w.requests,
	'requests per session': Math.round(w.requests / w.sessions.size),
	'tool output per request (kB)': w.requests ? Math.round(w.read / w.requests / 1000) : 0,
	'largest context (k tokens)': Math.round(w.peak / 1000),
	compactions: w.compactions,
}])));
