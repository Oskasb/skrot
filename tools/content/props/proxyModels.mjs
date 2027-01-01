// Makes the low poly models that the simpler versions of buildings (PropLod "lods") are put together from, and their
// batched documents. Run again after changing a source box or the lists below:
//
//   node tools/content/props/proxyModels.mjs
//
//   proxy_box_<material>          12 triangles: each side shows the source box's tile, without its bevels
//   proxy_windows_<material>_<n>  the same with n floors of windows around it: bands of the source's glass
//   proxy_panes_<material>_<n>    the same with separate windows: for nearer by, at about five times the triangles
//
// A model fills a 1 m cube around its origin, like the boxes it stands in for, so their scales mean the same.

import { CAPS, Mesh, SIDES, readGlb, saveModels, tile } from './proxyMesh.mjs';

const BOXES = { metal: 'box_metal', stone: 'box_stone', wood: 'box_wood', wood_borders: 'box_wood_borders' };
const WINDOWS = { metal: 'box_window_metal', grey: 'box_window_grey', wood: 'box_window_wood' };
const FLOORS = [1, 2, 4, 8, 12];
const PANES = { materials: ['metal', 'grey'], floors: [1, 2, 4, 8, 12], x: 3, z: 5, width: 0.8, height: [0.24, 0.76] }; // x, z: windows on the sides that face along it
const GLASS = [0.3, 0.7]; // the part of a floor's height that is glass: less than in the source boxes, whose windows have frames

// ------------------------------------------------------------------------------------------------ proxies

function boxProxy(source) {
	const mesh = new Mesh();
	const face = tile(readGlb(source), () => true);
	for (const side of [...SIDES, ...CAPS]) mesh.quad(side, -0.5, 0.5, face);
	return mesh;
}

function windowProxy(source, floors, panes = null) {
	const mesh = new Mesh();
	const triangles = readGlb(source);
	const wall = tile(triangles, (t) => Math.abs(t.up) > 0.99); // its top: the glass is on the sides
	const glass = tile(triangles, (t) => Math.abs(t.up) < 0.5);
	for (const side of CAPS) mesh.quad(side, -0.5, 0.5, wall);
	for (const side of SIDES) {
		let y = -0.5;
		for (let i = 0; i < floors; i++) {
			const [low, high] = (panes ? panes.height : GLASS).map((g) => -0.5 + (i + g) / floors);
			mesh.quad(side, y, low, wall);
			if (!panes) {
				mesh.quad(side, low, high, glass);
			} else {
				const count = side.n[0] ? panes.x : panes.z, gap = (1 - panes.width) / count / 2;
				let x = -0.5;
				for (let k = 0; k < count; k++) {
					const left = -0.5 + k / count + gap, right = -0.5 + (k + 1) / count - gap;
					mesh.quad(side, low, high, wall, x, left);
					mesh.quad(side, low, high, glass, left, right);
					x = right;
				}
				mesh.quad(side, low, high, wall, x, 0.5);
			}
			y = high;
		}
		mesh.quad(side, y, 0.5, wall);
	}
	return mesh;
}

// ------------------------------------------------------------------------------------------------ documents

const proxies = new Map();
for (const [material, source] of Object.entries(BOXES)) proxies.set(`proxy_box_${material}`, boxProxy(source));
for (const [material, source] of Object.entries(WINDOWS)) {
	for (const floors of FLOORS) proxies.set(`proxy_windows_${material}_${floors}`, windowProxy(source, floors));
}
for (const material of PANES.materials) {
	for (const floors of PANES.floors) proxies.set(`proxy_panes_${material}_${floors}`, windowProxy(WINDOWS[material], floors, PANES));
}

saveModels(proxies);
