// What stands on a ship's bridge, in metres, made like the furniture of towerModels.mjs: each on y 0 around x 0, z 0. Who
// works at it looks towards +x.

import { Kit, octagon } from '../props/modelKit.mjs';

const models = {};
const add = (name, kit) => { models[name] = kit.build(); };
const ring = (radius) => octagon(radius);

{	// The helm: a console with the rudder angle and heading, and the wheel towards the helmsman
	const k = new Kit();
	k.box([0.1, 0.5, 0], [0.55, 1, 1.3], { all: 'indoorSteel', ny: null });
	k.at([0.1, 1.06, 0], [0, 0, 0.3]).box([0, 0, 0], [0.6, 0.06, 1.34], { all: 'dark', py: 'buttons' }, { py: [1, 2] }).at();
	k.box([0.32, 1.3, 0], [0.14, 0.36, 1.1], 'dark').box([0.245, 1.3, -0.28], [0.01, 0.28, 0.42], { all: 'dark', nx: 'weather' }).box([0.245, 1.3, 0.28], [0.01, 0.28, 0.42], { all: 'dark', nx: 'radar' });
	k.at([-0.27, 0.98, 0], [0, 0, Math.PI / 2]).pole([0, 0], 0.07, -0.1, 0.12, 'dark', 8);
	const r = 0.34, n = 14;
	for (let i = 0; i < n; i++) {
		const a = i / n * 2 * Math.PI;
		k.at([-0.35, 0.98 + r * Math.sin(a), r * Math.cos(a)], [-a, 0, 0]).box([0, 0, 0], [0.045, 2 * r * Math.tan(Math.PI / n) + 0.02, 0.05], 'wood');
	}
	for (let i = 0; i < 3; i++) k.at([-0.35, 0.98, 0], [i * Math.PI / 3, 0, 0]).box([0, 0, 0], [0.03, 2 * r, 0.035], 'indoorSteel');
	add('ship_helm', k);
}
{	// The engine telegraph: one handle for the shafts to port, one for those to starboard
	const k = new Kit().pole([0, 0], 0.2, 0, 0.06, 'dark', 8).pole([0, 0], 0.11, 0, 0.9, 'indoorSteel', 8);
	k.prism(ring(0.24).map(([a, b]) => [a, b + 1.08]), -0.14, 0.14, { side: 'indoorWhite', cap: 'dark', axis: 'z' });
	for (const [side, lean] of [[-1, 0.35], [1, 0.35]]) k.at([0, 1.08, side * 0.17], [0, 0, -lean]).box([0, 0.17, 0], [0.04, 0.42, 0.03], 'indoorSteel').box([0, 0.4, 0], [0.07, 0.1, 0.07], 'red');
	add('ship_telegraph', k);
}
{	// The captain's chair: high, to see over the consoles
	const k = new Kit().pole([0, 0], 0.3, 0, 0.05, 'dark', 8).pole([0, 0], 0.07, 0.05, 0.8, 'indoorSteel', 8);
	k.box([0, 0.86, 0], [0.56, 0.14, 0.58], 'leather').at([-0.3, 1.3, 0], [0, 0, 0.14]).box([0, 0, 0], [0.12, 0.84, 0.56], 'leather').box([0.04, 0.34, 0], [0.1, 0.18, 0.36], 'leather').at();
	for (const z of [-0.33, 0.33]) k.box([0, 1.12, z], [0.5, 0.06, 0.1], 'leather').box([-0.05, 0.99, z], [0.06, 0.22, 0.05], 'indoorSteel');
	k.box([0.42, 0.34, 0], [0.24, 0.04, 0.5], 'dark').box([0.2, 0.34, 0], [0.3, 0.04, 0.06], 'indoorSteel');
	add('ship_captains_chair', k);
}
{	// A compass to take bearings over
	const k = new Kit().pole([0, 0], 0.2, 0, 0.06, 'dark', 8).pole([0, 0], 0.1, 0.06, 1, 'indoorGrey', 8);
	k.prism(ring(0.19), 0.96, 1.12, { side: 'indoorSteel', top: 'indoorWhite', bottom: null }).box([0, 1.15, 0], [0.34, 0.03, 0.02], 'dark').box([0.15, 1.18, 0], [0.02, 0.09, 0.03], 'red');
	add('ship_compass', k);
}
{	// Signal flags, rolled up in their holes
	const k = new Kit().box([0, 0.95, 0], [0.3, 1.9, 1.5], { all: 'indoorSteel', ny: null }), colours = ['red', 'blue', 'indoorWhite', 'green', 'red', 'indoorWhite', 'blue'];
	k.box([0.155, 1, 0], [0.01, 1.7, 1.4], 'dark');
	for (let row = 0; row < 7; row++) for (let n = 0; n < 6; n++) k.box([0.17, 0.27 + row * 0.24, (n - 2.5) * 0.23], [0.04, 0.13, 0.15], colours[(row * 3 + n * 2) % 7]);
	add('ship_flag_locker', k);
}
{	// Screens under the ceiling, over the windows. Hangs: its foot is the lower edge.
	const k = new Kit().box([0.06, 0.23, 0], [0.16, 0.46, 2.3], { all: 'dark' });
	['weather', 'radar', 'data', 'runway'].forEach((tile, i) => k.box([-0.025, 0.23, (i - 1.5) * 0.56], [0.01, 0.38, 0.5], { all: 'dark', nx: tile }));
	add('ship_overhead', k);
}

export { models };
