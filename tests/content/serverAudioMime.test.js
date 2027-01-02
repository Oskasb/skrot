import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function unusedPort() {
	const probe = createServer();
	await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
	const { port } = probe.address();
	await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
	return port;
}

async function waitForResponse(url, child) {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (child.exitCode !== null) throw new Error(`Local server exited with ${child.exitCode}`);
		try {
			return await fetch(url);
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}
	throw new Error('Local server did not start in time');
}

test('local static responses serve MP3 and OGG with their audio MIME types', async () => {
	const fixtureDir = path.join(ROOT, 'tests', `.audio-mime-${process.pid}-${Date.now()}`);
	await fs.mkdir(fixtureDir);
	await Promise.all([
		fs.writeFile(path.join(fixtureDir, 'sample.mp3'), 'mp3 fixture'),
		fs.writeFile(path.join(fixtureDir, 'sample.ogg'), 'ogg fixture'),
	]);
	const port = await unusedPort();
	const child = spawn(process.execPath, ['server.js'], {
		cwd: ROOT,
		env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
		stdio: 'ignore',
	});
	try {
		for (const [file, contentType] of [['sample.mp3', 'audio/mpeg'], ['sample.ogg', 'audio/ogg']]) {
			const url = `http://127.0.0.1:${port}/tests/${path.basename(fixtureDir)}/${file}`;
			const response = await waitForResponse(url, child);
			assert.equal(response.status, 200);
			assert.equal(response.headers.get('content-type'), contentType);
			assert.match(await response.text(), /fixture/);
		}
		for (const [asset, contentType] of [
			['jet/jetbase_loop.ogg', 'audio/ogg'],
			['jet/jetbase_loop.mp3', 'audio/mpeg'],
			['ambience/hangar_amb.ogg', 'audio/ogg'],
			['ambience/hangar_amb.mp3', 'audio/mpeg'],
			['ui/HudPing.ogg', 'audio/ogg'],
			['ui/HudPing.mp3', 'audio/mpeg'],
		]) {
			const response = await waitForResponse(`http://127.0.0.1:${port}/data/assets/audio/${asset}`, child);
			assert.equal(response.status, 200, asset);
			assert.equal(response.headers.get('content-type'), contentType, asset);
			assert.ok((await response.arrayBuffer()).byteLength > 0, asset);
		}
	} finally {
		child.kill();
		if (child.exitCode === null) await new Promise((resolve) => child.once('exit', resolve));
		await fs.rm(fixtureDir, { recursive: true, force: true });
	}
});