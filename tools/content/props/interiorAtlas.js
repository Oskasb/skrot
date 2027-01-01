// The texture sheet of furniture, rooms and instruments (texture_interior_atlas and texture_interior_atlas_emit), drawn
// with a canvas. TILES says where things are on it, for the models that show them (towerModels.mjs).
//
// To draw it again, in the console of any page of the editor server, then save the two images as
// data/assets/images/textures/interior_atlas.png and interior_atlas_emit.png:
//
//   const {drawAtlas} = await import('/tools/content/props/interiorAtlas.js'); drawAtlas() // {color, emit}: canvases
//
// The game draws it without mipmaps: no fine patterns, and every tile goes on for PAD px past its edge.

const SIZE = 2048;
const PAD = 6;

const TILES = { // x, y, width, height in px, without the padding
	concrete: [8, 8, 496, 496], terrazzo: [520, 8, 496, 496], plaster: [1032, 8, 240, 240], ceiling: [1288, 8, 240, 240],
	carpet: [1544, 8, 240, 240], wood: [1800, 8, 240, 240], blue: [1032, 264, 240, 240], leather: [1288, 264, 240, 240],
	dark: [1544, 264, 112, 112], steel: [1672, 264, 112, 112], white: [1800, 264, 112, 112], grey: [1928, 264, 112, 112],
	red: [1544, 392, 112, 112], green: [1672, 392, 112, 112], leaf: [1800, 392, 112, 112], soil: [1928, 392, 112, 112],
	flights: [8, 520, 1008, 496], map: [1032, 520, 496, 496], radar: [1544, 520, 496, 496],
	elevator: [8, 1032, 496, 496], vending: [520, 1032, 240, 496], locker: [776, 1032, 112, 240], door: [904, 1032, 112, 240],
	data: [1032, 1032, 240, 240], weather: [1288, 1032, 240, 240], runway: [1544, 1032, 240, 240], buttons: [1800, 1032, 240, 240],
	rack: [776, 1288, 112, 240], books: [904, 1288, 112, 240], lamp: [1032, 1288, 240, 112], keyboard: [1032, 1416, 240, 112],
	whiteboard: [1288, 1288, 496, 240], clock: [1800, 1288, 112, 112], exit: [1928, 1288, 112, 112], poster: [1800, 1416, 240, 112],
	sign: [8, 1544, 1008, 112], briefing: [1032, 1544, 496, 112], lounge: [1544, 1544, 496, 112], stairs: [8, 1672, 496, 112],
	...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`level${n}`, [520 + 128 * n, 1672, 112, 112]])),
	blinkred: [1800, 1672, 112, 112],
	// The same as above, lit by lamps
	indoorConcrete: [8, 1800, 240, 240], indoorWhite: [264, 1800, 112, 112], indoorGrey: [392, 1800, 112, 112], indoorSteel: [520, 1800, 112, 112],
};

const LAMPLIGHT = [1, 0.86, 0.66];
const INDOORS = {
	plaster: 0.5, ceiling: 0.7, terrazzo: 0.22, carpet: 0.5, wood: 0.4, blue: 0.5, leather: 0.5, dark: 0.3, soil: 0.4, leaf: 0.4, map: 0.5, elevator: 0.4,
	vending: 0.4, locker: 0.45, door: 0.45, rack: 0.3, books: 0.5, whiteboard: 0.5, clock: 0.5, poster: 0.5, keyboard: 0.4, buttons: 0.3,
	indoorConcrete: 0.5, indoorWhite: 0.5, indoorGrey: 0.5, indoorSteel: 0.5,
};

/** What a tile shows on a model: [u0, v0, u1, v1], v0 at the bottom; part: of it, [x0, y0, x1, y1] from the top left. */
function tileUv(name, [x0, y0, x1, y1] = [0, 0, 1, 1]) {
	const [x, y, w, h] = TILES[name];
	return [x + w * x0, y + h * y1, x + w * x1, y + h * y0].map((v) => v / SIZE);
}

function drawAtlas() {
	const canvas = () => Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
	const color = canvas(), emit = canvas();
	const c = color.getContext('2d'), e = emit.getContext('2d');
	e.fillRect(0, 0, SIZE, SIZE);
	let seed = 7;
	const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

	/** Draws a tile on the colour sheet and, glowing, on the other one. draw(ctx, w, h) has its origin in the tile. */
	function tile(name, draw, glow = null) {
		const [x, y, w, h] = TILES[name];
		for (const [ctx, paint] of [[c, draw], [e, glow]]) {
			if (!paint) continue;
			ctx.save();
			ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
			ctx.translate(x, y);
			ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
			paint(ctx, w, h);
			ctx.restore();
			const from = ctx.canvas; // the edges, repeated outwards
			ctx.drawImage(from, x, y, w, 1, x, y - PAD, w, PAD);
			ctx.drawImage(from, x, y + h - 1, w, 1, x, y + h, w, PAD);
			ctx.drawImage(from, x, y - PAD, 1, h + 2 * PAD, x - PAD, y - PAD, PAD, h + 2 * PAD);
			ctx.drawImage(from, x + w - 1, y - PAD, 1, h + 2 * PAD, x + w, y - PAD, PAD, h + 2 * PAD);
		}
	}
	const fill = (style) => (ctx, w, h) => { ctx.fillStyle = style; ctx.fillRect(0, 0, w, h); };
	const box = (ctx, style, ...r) => { ctx.fillStyle = style; ctx.fillRect(...r); };
	const text = (ctx, style, size, string, x, y, align = 'center', font = 'Arial') => {
		ctx.fillStyle = style; ctx.font = `bold ${size}px ${font}`; ctx.textAlign = align; ctx.fillText(string, x, y);
	};
	const blotches = (ctx, w, h, count, size, styles) => {
		for (let i = 0; i < count; i++) {
			const x = random() * w, y = random() * h, r = size * (0.5 + random());
			const g = ctx.createRadialGradient(x, y, 0, x, y, r);
			g.addColorStop(0, styles[i % styles.length]); g.addColorStop(1, 'rgba(0,0,0,0)');
			ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
		}
	};
	const both = (name, draw) => tile(name, draw, draw);

	// ---- surfaces
	const concrete = (x, w, h) => {
		fill('#bab9b3')(x, w, h);
		blotches(x, w, h, 60, 110, ['rgba(255,255,250,.07)', 'rgba(60,58,52,.07)']);
		const g = x.createLinearGradient(0, 0, 0, h);
		g.addColorStop(0, 'rgba(50,48,44,.18)'); g.addColorStop(0.25, 'rgba(50,48,44,0)'); x.fillStyle = g; x.fillRect(0, 0, w, h);
		for (const px of [0.25, 0.75]) for (const py of [0.2, 0.8]) { x.fillStyle = '#77756f'; x.beginPath(); x.arc(w * px, h * py, 7, 0, 7); x.fill(); }
		x.strokeStyle = '#6e6c67'; x.lineWidth = 10; x.strokeRect(0, 0, w, h);
		box(x, '#8a8883', 0, h / 2 - 3, w, 6);
	};
	tile('concrete', concrete);
	tile('indoorConcrete', concrete);
	tile('terrazzo', (x, w, h) => {
		fill('#bdb9ae')(x, w, h);
		for (let i = 0; i < 4; i++) box(x, ['#c3bfb4', '#b6b2a7', '#b9b5aa', '#c1bdb1'][i], (i % 2) * w / 2, (i >> 1) * h / 2, w / 2, h / 2);
		for (let i = 0; i < 700; i++) { x.fillStyle = ['#a29c8e', '#d2cec4', '#8f8b82'][i % 3]; x.beginPath(); x.arc(random() * w, random() * h, 2 + random() * 3, 0, 7); x.fill(); }
		x.strokeStyle = '#8c887e'; x.lineWidth = 5; x.strokeRect(0, 0, w / 2, h / 2); x.strokeRect(w / 2, h / 2, w / 2, h / 2); x.strokeRect(0, 0, w, h);
	});
	tile('plaster', (x, w, h) => { fill('#d9d6cc')(x, w, h); blotches(x, w, h, 14, 90, ['rgba(255,255,255,.12)', 'rgba(120,110,90,.05)']); });
	tile('ceiling', (x, w, h) => {
		fill('#d5d6d3')(x, w, h);
		for (let i = 0; i < 130; i++) { x.fillStyle = '#c3c4c0'; x.beginPath(); x.arc(random() * w, random() * h, 2.5, 0, 7); x.fill(); }
		x.strokeStyle = '#a9aba8'; x.lineWidth = 8; x.strokeRect(0, 0, w, h);
	});
	tile('carpet', (x, w, h) => { fill('#3a4a5c')(x, w, h); blotches(x, w, h, 90, 22, ['rgba(120,145,170,.14)', 'rgba(10,15,25,.16)']); });
	tile('wood', (x, w, h) => {
		for (let i = 0; i < 4; i++) {
			box(x, ['#8d6540', '#99704a', '#86603c', '#946b45'][i], 0, i * h / 4, w, h / 4);
			for (let k = 0; k < 5; k++) box(x, 'rgba(60,35,15,.16)', 0, (i + random()) * h / 4, w, 2 + random() * 3);
			box(x, '#5c3f26', 0, i * h / 4, w, 3);
		}
	});
	tile('blue', (x, w, h) => { fill('#2c4a73')(x, w, h); blotches(x, w, h, 20, 60, ['rgba(140,170,210,.12)', 'rgba(0,0,20,.12)']); x.strokeStyle = '#1f3657'; x.lineWidth = 8; x.strokeRect(0, 0, w, h); });
	tile('leather', (x, w, h) => { fill('#6b4630')(x, w, h); blotches(x, w, h, 20, 60, ['rgba(200,150,110,.14)', 'rgba(20,8,0,.15)']); x.strokeStyle = '#4b2f1e'; x.lineWidth = 8; x.strokeRect(0, 0, w, h); });
	for (const [name, style] of Object.entries({ dark: '#26282b', steel: '#8f969c', white: '#e4e5e3', grey: '#6a6f74', indoorWhite: '#e4e5e3', indoorGrey: '#6a6f74', indoorSteel: '#9aa1a7', red: '#b3261e', green: '#2f6b46', soil: '#3b2a1e' })) tile(name, fill(style));
	tile('leaf', (x, w, h) => { fill('#3c6b2e')(x, w, h); for (let i = 0; i < 16; i++) box(x, i % 2 ? '#4f8540' : '#2e5524', random() * w, 0, 8, h); });

	// ---- lit screens and signs
	tile('dark', fill('#26282b'));
	both('flights', (x, w, h) => {
		fill('#07101c')(x, w, h);
		box(x, '#123a66', 0, 0, w, 74);
		text(x, '#ffffff', 46, 'DEPARTURES', 30, 40, 'left'); text(x, '#ffd34d', 46, '14:25', w - 30, 40, 'right');
		const rows = [['14:30', 'J-29', 'CITY', '04', 'TAXI'], ['14:45', 'J-35', 'EAST FIELD', '22', 'BOARDING'], ['15:00', 'F-14', 'CARRIER', '22', 'ON TIME'],
			['15:20', 'B-52', 'SOUTH', '04', 'DELAYED'], ['15:40', 'J-35', 'PEAK WEST', '22', 'ON TIME'], ['16:05', 'F-14', 'ISLAND', '04', 'ON TIME']];
		['TIME', 'TYPE', 'TO', 'RWY', 'STATUS'].forEach((s, i) => text(x, '#7fa6cf', 26, s, [30, 180, 340, 640, 760][i], 100, 'left'));
		rows.forEach((row, r) => {
			box(x, r % 2 ? '#0a1a2e' : '#0e223b', 0, 122 + r * 62, w, 58);
			row.forEach((s, i) => text(x, i === 4 ? { DELAYED: '#ff6a4d', BOARDING: '#5dff8b', TAXI: '#5dff8b' }[s] || '#ffffff' : i ? '#ffffff' : '#ffd34d', 36, s, [30, 180, 340, 640, 760][i], 152 + r * 62, 'left'));
		});
	});
	both('radar', (x, w, h) => {
		fill('#020a06')(x, w, h);
		x.translate(w / 2, h / 2);
		const sweep = x.createConicGradient(-0.9, 0, 0);
		sweep.addColorStop(0, 'rgba(40,255,120,0)'); sweep.addColorStop(0.86, 'rgba(40,255,120,0)'); sweep.addColorStop(1, 'rgba(40,255,120,.55)');
		x.fillStyle = sweep; x.beginPath(); x.arc(0, 0, 225, 0, 7); x.fill();
		x.strokeStyle = '#1c8f4b'; x.lineWidth = 3;
		for (const r of [75, 150, 225]) { x.beginPath(); x.arc(0, 0, r, 0, 7); x.stroke(); }
		for (let a = 0; a < 6; a++) { x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(a * Math.PI / 3) * 225, Math.sin(a * Math.PI / 3) * 225); x.stroke(); }
		[[80, -60, 'J35'], [-120, -95, 'F14'], [-60, 120, 'B52'], [150, 70, 'J29']].forEach(([a, b, s]) => { box(x, '#9dffbf', a - 6, b - 6, 12, 12); text(x, '#7dffa9', 24, s, a + 14, b - 14, 'left'); });
	});
	both('data', (x, w, h) => {
		fill('#06121c')(x, w, h);
		box(x, '#15486b', 0, 0, w, 30); text(x, '#cfeaff', 20, 'TOWER FREQ 118.10', w / 2, 16);
		for (let i = 0; i < 8; i++) { box(x, '#0d2a3e', 10, 42 + i * 24, w - 20, 19); box(x, ['#5fe08a', '#5fc8ff', '#ffcf5a'][i % 3], 14, 46 + i * 24, 30 + random() * 150, 11); }
	});
	both('weather', (x, w, h) => {
		fill('#0a2038')(x, w, h);
		blotches(x, w, h, 14, 50, ['rgba(70,220,110,.75)', 'rgba(255,220,70,.6)', 'rgba(60,140,255,.6)']);
		x.strokeStyle = '#d7e6f2'; x.lineWidth = 4; x.beginPath(); x.moveTo(20, 190); x.bezierCurveTo(70, 90, 120, 210, 220, 60); x.stroke();
		box(x, '#0a2038', 0, 0, w, 28); text(x, '#ffffff', 20, 'WIND 220 / 08', w / 2, 15);
	});
	both('runway', (x, w, h) => {
		fill('#0d1a14')(x, w, h);
		x.translate(w / 2, h / 2); x.rotate(-0.5);
		box(x, '#56616a', -18, -110, 36, 220); box(x, '#3c464e', 18, -30, 60, 14); box(x, '#3c464e', -80, 40, 62, 14);
		for (let i = -5; i < 6; i++) box(x, '#ffffff', -2, i * 20 - 6, 4, 12);
		for (let i = -5; i < 6; i++) { box(x, '#ffe066', -24, i * 20, 5, 5); box(x, '#ffe066', 19, i * 20, 5, 5); }
	});
	const buttons = (glow) => (x, w, h) => {
		if (!glow) { fill('#3a3e43')(x, w, h); x.strokeStyle = '#25282b'; x.lineWidth = 6; x.strokeRect(0, 0, w, h); }
		const styles = ['#ffb13d', '#5dff8b', '#ff5a47', '#e8e8e8', '#5fc8ff'];
		for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
			const lit = (i * 7 + j * 11) % 4 === 0;
			if (glow && !lit) continue;
			box(x, lit ? styles[(i + j) % 5] : '#17191b', 16 + i * 36, 16 + j * 36, 26, 24);
		}
	};
	tile('buttons', buttons(false), buttons(true));
	const lamp = (x, w, h) => { fill('#fff6e2')(x, w, h); x.strokeStyle = '#c9c4b6'; x.lineWidth = 6; x.strokeRect(0, 0, w, h); };
	both('lamp', lamp);
	tile('exit', (x, w, h) => { fill('#0d7a3c')(x, w, h); text(x, '#ffffff', 42, 'EXIT', w / 2, h / 2); }, (x, w, h) => { fill('#0a6a33')(x, w, h); text(x, '#ffffff', 42, 'EXIT', w / 2, h / 2); });
	both('blinkred', fill('#ff2a1a'));
	const plate = (name, string, back, front, size) => both(name, (x, w, h) => { fill(back)(x, w, h); text(x, front, size, string, w / 2, h / 2 + 4); });
	plate('sign', 'AIRPORT ALPHA', '#14263c', '#ffffff', 92);
	plate('briefing', 'BRIEFING', '#14263c', '#ffffff', 74);
	plate('lounge', 'PILOT LOUNGE', '#14263c', '#ffffff', 62);
	plate('stairs', 'TOWER', '#14263c', '#ffd34d', 74);
	for (let n = 0; n < 10; n++) tile(`level${n}`, (x, w, h) => { fill('#14263c')(x, w, h); text(x, '#ffd34d', 88, String(n), w / 2, h / 2 + 5); });

	// ---- things with a face
	tile('map', (x, w, h) => {
		fill('#8fb7cf')(x, w, h);
		x.fillStyle = '#b9c48c'; x.beginPath(); x.moveTo(60, 120);
		for (const [a, b] of [[180, 40], [330, 80], [450, 60], [470, 230], [400, 330], [440, 450], [260, 420], [120, 460], [40, 300]]) x.lineTo(a, b);
		x.closePath(); x.fill(); x.strokeStyle = '#6b7a49'; x.lineWidth = 5; x.stroke();
		blotches(x, w, h, 12, 60, ['rgba(140,110,60,.4)']);
		x.strokeStyle = '#b3261e'; x.lineWidth = 4; x.setLineDash([14, 10]); x.beginPath(); x.moveTo(140, 180); x.lineTo(360, 140); x.lineTo(380, 380); x.stroke(); x.setLineDash([]);
		for (const [a, b] of [[140, 180], [360, 140], [380, 380], [200, 350]]) { x.fillStyle = '#14263c'; x.beginPath(); x.arc(a, b, 11, 0, 7); x.fill(); }
		x.strokeStyle = 'rgba(20,38,60,.35)'; x.lineWidth = 2; for (let i = 1; i < 6; i++) { x.strokeRect(-9, i * h / 6, w + 18, 0.1); x.strokeRect(i * w / 6, -9, 0.1, h + 18); }
		x.strokeStyle = '#3b3f43'; x.lineWidth = 16; x.strokeRect(0, 0, w, h);
	});
	tile('elevator', (x, w, h) => {
		fill('#8f8d87')(x, w, h);
		box(x, '#5c6166', 90, 60, w - 180, h - 60);
		for (const side of [0, 1]) {
			const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0.2, '#a5acb2'); g.addColorStop(0.5, '#cfd5da'); g.addColorStop(0.8, '#9aa1a7');
			x.fillStyle = g; x.fillRect(side ? w / 2 + 2 : 106, 76, w / 2 - 108, h - 76);
		}
		box(x, '#2b2e31', w - 62, 260, 30, 60); box(x, '#ffb13d', w - 54, 270, 14, 14);
		box(x, '#26282b', w / 2 - 96, 14, 192, 36); text(x, '#ff8b3d', 28, 'OUT OF USE', w / 2, 33);
	});
	const vending = (glow) => (x, w, h) => {
		if (!glow) { fill('#a8231c')(x, w, h); box(x, '#1b1d1f', 176, 60, 50, 380); box(x, '#101214', 20, 400, 145, 60); }
		box(x, glow ? '#39434d' : '#dfe8ee', 20, 60, 145, 320);
		for (let r = 0; r < 5; r++) for (let i = 0; i < 4; i++) box(x, ['#e2b53a', '#2f79c4', '#3e9a57', '#d8572f'][(r + i) % 4], 30 + i * 33, 72 + r * 62, 22, 44);
		text(x, '#ffffff', 34, 'SNACKS', w / 2, 30); box(x, '#5dff8b', 186, 90, 30, 18);
	};
	tile('vending', vending(false), vending(true));
	tile('locker', (x, w, h) => { fill('#5f7d8c')(x, w, h); x.strokeStyle = '#35474f'; x.lineWidth = 8; x.strokeRect(0, 0, w, h); for (let i = 0; i < 4; i++) box(x, '#35474f', 30, 26 + i * 14, w - 60, 6); box(x, '#d5dade', w - 30, 120, 9, 26); });
	tile('door', (x, w, h) => { fill('#4d6273')(x, w, h); x.strokeStyle = '#2f3d48'; x.lineWidth = 8; x.strokeRect(0, 0, w, h); box(x, '#a8c4d4', 34, 34, 44, 62); box(x, '#d5dade', w - 30, 128, 16, 8); });
	const rack = (glow) => (x, w, h) => {
		if (!glow) { fill('#1d1f22')(x, w, h); for (let i = 0; i < 9; i++) box(x, '#34383d', 8, 8 + i * 26, w - 16, 20); }
		for (let i = 0; i < 9; i++) for (let k = 0; k < 4; k++) if ((i * 5 + k * 3) % 4 !== 1) box(x, ['#5dff8b', '#ffb13d', '#5fc8ff'][(i + k) % 3], 16 + k * 14, 14 + i * 26, 8, 8);
	};
	tile('rack', rack(false), rack(true));
	tile('books', (x, w, h) => {
		fill('#5a3d26')(x, w, h);
		for (let r = 0; r < 4; r++) { box(x, '#2e1f13', 8, 8 + r * 58, w - 16, 50); for (let i = 0, at = 10; at < w - 20; i++) { const bw = 8 + random() * 9; box(x, ['#8c2f28', '#2f5a86', '#c9b27a', '#35694a', '#d8d4c6'][i * 7 % 5], at, 14 + r * 58 + random() * 10, bw - 1, 44); at += bw; } }
	});
	tile('keyboard', (x, w, h) => { fill('#2c2f33')(x, w, h); for (let r = 0; r < 4; r++) for (let i = 0; i < 12; i++) box(x, '#8d949b', 8 + i * 19, 10 + r * 25, 15, 19); });
	tile('whiteboard', (x, w, h) => {
		fill('#f1f3f2')(x, w, h);
		text(x, '#1d4fa0', 38, 'TODAY', 24, 34, 'left', 'Comic Sans MS'); ['08  circuits', '10  carrier', '14  low level'].forEach((s, i) => text(x, '#22262a', 30, s, 24, 88 + i * 46, 'left', 'Comic Sans MS'));
		x.strokeStyle = '#b3261e'; x.lineWidth = 6; x.beginPath(); x.moveTo(290, 190); x.bezierCurveTo(340, 40, 420, 60, 460, 130); x.stroke(); text(x, '#b3261e', 46, 'x', 290, 190);
		x.strokeStyle = '#8f969c'; x.lineWidth = 12; x.strokeRect(0, 0, w, h);
	});
	tile('clock', (x, w, h) => {
		fill('#d9d6cc')(x, w, h); x.fillStyle = '#26282b'; x.beginPath(); x.arc(56, 56, 54, 0, 7); x.fill(); x.fillStyle = '#ffffff'; x.beginPath(); x.arc(56, 56, 46, 0, 7); x.fill();
		for (let i = 0; i < 12; i++) { x.save(); x.translate(56, 56); x.rotate(i * Math.PI / 6); box(x, '#26282b', -2, -44, 4, 9); x.restore(); }
		x.strokeStyle = '#26282b'; x.lineWidth = 5; x.beginPath(); x.moveTo(76, 36); x.lineTo(56, 56); x.lineTo(40, 26); x.stroke();
	});
	tile('poster', (x, w, h) => {
		const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#e8823a'); g.addColorStop(1, '#f5d28a'); x.fillStyle = g; x.fillRect(0, 0, w, h);
		x.fillStyle = '#26364a'; x.beginPath(); x.moveTo(40, 66); x.lineTo(190, 40); x.lineTo(206, 46); x.lineTo(150, 60); x.lineTo(90, 96); x.lineTo(84, 74); x.closePath(); x.fill();
		x.strokeStyle = '#26282b'; x.lineWidth = 8; x.strokeRect(0, 0, w, h);
	});
	finish(c, e);
	return { color, emit };
}

/**
 * The game takes the values of a texture as linear light, and lights rooms by the blue sky alone. So: both sheets in
 * linear values, and what is only found indoors glows a little, warm, as if its lamps lit it.
 */
function finish(c, e) {
	const color = c.getImageData(0, 0, SIZE, SIZE), emit = e.getImageData(0, 0, SIZE, SIZE);
	const linear = Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255) ** 2.2));
	for (const sheet of [color, emit]) for (let i = 0; i < sheet.data.length; i++) if (i % 4 !== 3) sheet.data[i] = linear[sheet.data[i]];
	for (const [name, glow] of Object.entries(INDOORS)) {
		const [x, y, w, h] = TILES[name];
		for (let v = y - PAD; v < y + h + PAD; v++) for (let u = x - PAD; u < x + w + PAD; u++) for (let k = 0; k < 3; k++) {
			const i = (v * SIZE + u) * 4 + k;
			emit.data[i] = Math.max(emit.data[i], color.data[i] * glow * LAMPLIGHT[k]);
		}
	}
	c.putImageData(color, 0, 0);
	e.putImageData(emit, 0, 0);
}

export { TILES, drawAtlas, tileUv };
