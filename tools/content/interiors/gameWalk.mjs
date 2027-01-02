// Walks the pilot through every room of the carrier and back in the game itself, with the ship under way, and takes
// pictures. Needs the server (npm start) and takes about a minute.
//
//   node tools/content/interiors/gameWalk.mjs <folder for the pictures> [--url http://localhost:5006]
//
// The route comes from interiorCheck.mjs. It starts one headless Chrome of its own (CHROME: its path) and closes it again.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { routeBetween, walkRooms } from './interiorCheck.mjs';

const folder = process.argv[2];
if (!folder) throw new Error('A folder for the pictures');
fs.mkdirSync(folder, { recursive: true });
const given = process.argv.indexOf('--url'), site = given < 0 ? 'http://localhost:5006' : process.argv[given + 1];
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SCENARIO = 'scenario_walk_carrier', STUCK = 5000; // ms to the next point of the route
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

const walked = walkRooms('vehicle_enterprise');
if (walked.missing.length) throw new Error(`Not reached, see interiorCheck.mjs: ${walked.missing}`);
const ids = walked.rooms.map((r) => r.entry_id), stops = [...ids, ...ids.slice(0, -1).reverse()];

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'skrot-walk-'));
// Without this feature switch a fresh profile tries an empty Windows password, which can lock the account.
const chrome = spawn(CHROME, ['--headless=new', '--disable-features=AutofillAiWalletPrivatePasses', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--enable-unsafe-webgpu', '--no-first-run', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
let socket = null;
try {
	const portFile = path.join(profile, 'DevToolsActivePort');
	for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
	const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
	const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(({ type }) => type === 'page');
	socket = new WebSocket(page.webSocketDebuggerUrl);
	await new Promise((done, failed) => { socket.on('open', done); socket.on('error', failed); });
	const waiting = new Map();
	let count = 0;
	socket.on('message', (data) => { const message = JSON.parse(data); waiting.get(message.id)?.(message); waiting.delete(message.id); });
	const send = (method, params = {}) => new Promise((done) => { waiting.set(++count, done); socket.send(JSON.stringify({ id: count, method, params })); });
	const run = async (expression) => {
		const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
		if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
		return result.result.value;
	};
	const until = async (what, expression, ms = 30000) => {
		for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await run(expression).catch(() => false)) return;
		throw new Error(`${what}: not after ${ms / 1000} s`);
	};
	const picture = async (name) => { const { result } = await send('Page.captureScreenshot', { format: 'png' }); const file = path.join(folder, `${name}.png`); fs.writeFileSync(file, Buffer.from(result.data, 'base64')); console.log(file); };

	await send('Page.navigate', { url: `${site}/skrot/html/app.html` });
	await until('The main menu', "document.body.innerText.includes('Carrier Ops')");
	await run(`(async () => {
		const { getGameWorld, getGamePlayer } = await import('/client/js/application/utils/GameUtils.js');
		const { getCarrierControl } = await import('/client/js/game/player/CarrierControl.js');
		const { getCamera } = await import('/client/js/3d/three/ThreeContext.js');
		const { Vector3 } = await import('/libs/three/Three.Core.js');
		getGameWorld().call.loadScenario('${SCENARIO}');
		const walk = window.walk = { goal: null, air: 0, pilot: () => getGamePlayer().call.getPlayerControllable()?.assetInstance };
		const ship = () => getCarrierControl().piece.getObj3d(), ahead = new Vector3(), way = new Vector3();
		walk.at = () => walk.pilot().getObj3d().position.clone().sub(ship().position).applyQuaternion(ship().quaternion.clone().invert()).toArray();
		walk.start = () => {
			walk.pilot().inputValue = (id) => {
				if (!walk.goal || id === 'INPUT_JUMP') return 0;
				const at = walk.at();
				walk.air = Math.max(walk.air, walk.pilot().body.airTime);
				way.set(walk.goal[0] - at[0], 0, walk.goal[2] - at[2]);
				if (way.length() < 0.1) return 0;
				way.applyQuaternion(ship().quaternion).setY(0).normalize();
				getCamera().getWorldDirection(ahead).setY(0).normalize();
				return id === 'INPUT_MOVE_X' ? way.z * ahead.x - way.x * ahead.z : -way.dot(ahead);
			};
		};
	})()`);
	await until('The pilot aboard', '!!(walk.pilot()?.body?.ground.contact)');
	await run('walk.start()');
	await sleep(1000);
	await picture(`0_${stops[0].toLowerCase()}`);
	for (let n = 1; n < stops.length; n++) {
		const started = Date.now();
		for (const goal of routeBetween(walked, stops[n - 1], stops[n])) {
			await run(`walk.goal = ${JSON.stringify(goal)}`);
			for (const since = Date.now(); ; await sleep(40)) {
				const at = await run('walk.at()');
				if (Math.hypot(at[0] - goal[0], at[2] - goal[2]) < 0.35 && Math.abs(at[1] - goal[1]) < 0.4) break;
				if (Date.now() - since > STUCK) { await picture('stuck'); throw new Error(`Stuck at ${at.map((v) => v.toFixed(2))} on the way to ${goal.map((v) => v.toFixed(2))}`); }
			}
		}
		await run('walk.goal = null');
		console.log(`${stops[n - 1]} -> ${stops[n]}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
		await sleep(500);
		await picture(`${n}_${stops[n].toLowerCase()}`);
	}
	console.log(`Longest off the ground: ${(await run('walk.air')).toFixed(2)} s`);
} finally {
	socket?.close();
	chrome.kill();
	await new Promise((done) => { chrome.exitCode === null && !chrome.killed ? chrome.on('exit', done) : setTimeout(done, 800); });
	try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* still in use: the system's temp folder */ }
}
