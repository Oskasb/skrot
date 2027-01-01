// Makes the version of each building for very far away: one model of its outline, a single draw of a few triangles.
// Buildings with the same outline share a model. Run again after changing a building:
//
//   node tools/content/props/farModels.mjs
//
// There a window is smaller than a pixel, so walls with windows have one plain colour: their own mixed with the glass.

import { Matrix4 } from '../../../libs/three/math/Matrix4.js';
import { Vector3 } from '../../../libs/three/math/Vector3.js';
import { generateLod } from '../../props/lodGenerate.js';
import { writeContent } from '../contentWrite.js';
import { CAPS, Mesh, SIDES, readGlb, saveModels, tile } from './proxyMesh.mjs';
import { buildingShapes, data, doc, files, idsOf, turnOf } from './propDocs.mjs';

const SCREEN_SIZE = 0.02;
const AFTER_STRIPES = 0.012; // for a building that has a version as simple as striped boxes until there
const SMALLEST = 0.02;      // a part's largest face against the largest of all: smaller ones are left out
const STEPS = 2;            // m: what ends below this is an entrance, and left out
const THIN = 1.5;           // m: a plate shows only its two large faces

// Plain parts of skrot_atlas near 60 % wall and 40 % glass, in colour, roughness and metalness: [u0, v0, u1, v1]
const MIXED = { metal: [0.112, 0.879, 0.122, 0.870], grey: [0.276, 0.223, 0.286, 0.214] };

const plain = Object.fromEntries(['metal', 'stone', 'wood'].map((m) => [m, tile(readGlb(`box_${m}`), () => true)]));

function tileOf(batched) {
	const glass = batched.match(/_(?:windows|panes)_(\w+)_\d+$/);
	if (glass) return MIXED[glass[1]] || plain.wood;
	return plain[Object.keys(plain).find((m) => batched.includes(m))];
}

/** The faces of a unit box: corners counter-clockwise from outside. */
const BOX = [...SIDES, ...CAPS].map(({ n, right, up = [0, 1, 0] }) => ({
	n, corners: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => n.map((v, k) => v * 0.5 + right[k] * x + up[k] * y)),
}));
/** And of the unit wedge (convex_wedge): its slope falls towards +x. */
const A = [-0.5, -0.5], B = [0.5, -0.5], C = [-0.5, 0.5], h = 0.5;
const WEDGE = [
	{ n: [0, 0, 1], corners: [[...A, h], [...B, h], [...C, h]] },
	{ n: [0, 0, -1], corners: [[...B, -h], [...A, -h], [...C, -h]] },
	{ n: [-1, 0, 0], corners: [[...A, -h], [...A, h], [...C, h], [...C, -h]] },
	{ n: [0, -1, 0], corners: [[...A, -h], [...B, -h], [...B, h], [...A, h]] },
	{ n: [1, 1, 0], corners: [[...B, h], [...B, -h], [...C, -h], [...C, h]] },
];

const largestFace = ([x, y, z]) => Math.max(x * y, y * z, z * x);

/** The faces of a shape that show, in the building. */
function facesOf({ batched, pos, rot, scale }) {
	const turn = turnOf(rot), size = new Vector3(...scale);
	const place = new Matrix4().compose(new Vector3(...pos), turn, size);
	const thinnest = Math.min(...scale), axis = scale.indexOf(thinnest);
	const isWedge = batched.includes('wedge');
	return (isWedge ? WEDGE : BOX).filter(({ n }) => thinnest >= THIN || n[axis] !== 0 && n.every((v, k) => k === axis || v === 0)).map(({ n, corners }) => ({
		normal: new Vector3(...n).divide(size).applyQuaternion(turn).normalize(),
		corners: corners.map((c) => new Vector3(...c).applyMatrix4(place)),
		tile: tileOf(batched),
	}));
}

/** The box around shapes. */
function boxOf(shapes) {
	const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
	for (const { corners } of shapes.flatMap(facesOf)) for (const c of corners) { min.min(c); max.max(c); }
	return { min, max };
}

/** One mesh of a building's parts, in a unit cube as the other shapes are, and where that stands in the building. */
function farModel(id) {
	const all = generateLod(buildingShapes(id).shapes, 'building');
	const largest = Math.max(...all.map((s) => largestFace(s.scale)));
	const isBridge = id.includes('bridge');
	let shapes = all.filter((s) => largestFace(s.scale) >= largest * SMALLEST && (isBridge || boxOf([s]).max.y > STEPS));
	const outer = boxOf(shapes);
	// The wedges inside a roof are covered by those at its ends.
	shapes = shapes.filter((s) => {
		if (!s.batched.includes('wedge')) return true;
		const across = new Vector3(0, 0, 1).applyQuaternion(turnOf(s.rot));
		const along = Math.abs(across.x) > Math.abs(across.z) ? 'x' : 'z';
		return Math.min(s.pos[along === 'x' ? 0 : 2] - outer.min[along], outer.max[along] - s.pos[along === 'x' ? 0 : 2]) < (outer.max[along] - outer.min[along]) * 0.12;
	});
	const { min, max } = boxOf(shapes);
	const size = max.clone().sub(min), centre = max.clone().add(min).multiplyScalar(0.5);
	const mesh = new Mesh();
	for (const { corners, normal, tile: uv } of shapes.flatMap(facesOf)) {
		if (normal.y < -0.9 && !isBridge) continue; // only a bridge is seen from below
		// The batch turns normals by the inverse of the scale it is drawn with.
		mesh.face(corners.map((c) => c.clone().sub(centre).divide(size).toArray()), normal.clone().multiply(size).normalize().toArray(), uv);
	}
	const round = (v) => Math.round(v * 1000) / 1000 || 0;
	return { mesh, pos: centre.toArray().map(round), scale: size.toArray().map(round) };
}

const models = new Map(), byShape = new Map(), writes = [];
for (const id of idsOf('building')) {
	const { mesh, pos, scale } = farModel(id);
	const key = JSON.stringify([mesh.position, mesh.normal, mesh.uv].map((list) => list.map((v) => v.toFixed(3))));
	if (!byShape.has(key)) {
		byShape.set(key, id.replace('building_', 'proxy_far_'));
		models.set(byShape.get(key), mesh);
	}
	const d = data(id);
	const nearer = (d.lods || []).filter((lod) => !lod.shapes.some((s) => s.batched.startsWith('batched_proxy_far_')));
	const screen_size = nearer.some((lod) => lod.screen_size <= SCREEN_SIZE) ? AFTER_STRIPES : SCREEN_SIZE;
	d.lods = [...nearer, { screen_size, shapes: [{ batched: `batched_${byShape.get(key)}`, pos, rot: [0, 0, 0], scale }] }];
	writes.push({ path: files.get(id), doc: doc(id) });
	console.log(id, byShape.get(key), scale.join(' x '));
}
saveModels(models);
console.log(writeContent({ writes }).written.length, 'documents written');
