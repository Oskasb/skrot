// Makes the pictures of distant trees (client/js/game/world/woods/TreePlanes.js): every tree document
// of a batch with each trunk and branch it can have, seen from each direction and height. They are drawn with the trees'
// own models and textures.

import { Color, Mesh, OrthographicCamera, RenderTarget, Scene, Vector3 } from 'three';
import { NodeMaterial } from 'three/webgpu';
import { Discard, Fn, normalView, texture, uv, vec4 } from 'three/tsl';
import { loadAssetMaterial, loadModelGeometry } from '../../client/js/application/utils/AssetUtils.js';
import { fetchDoc, writeContent } from '../shared/contentClient.js';
import { treePlanes } from '../../client/js/game/world/woods/TreePlanes.js';
import { placeSmallBranch, smallBranches } from '../../client/js/game/world/woods/SmallBranches.js';
import { listProps } from './propModel.js';
import { componentPlaces, placeComponent } from '../../client/js/game/world/woods/ComponentPlaces.js';

const DIRECTIONS = 8;
const HEIGHTS = [5, 35, 65]; // degrees above the horizon
const CELL = 128; // pixels
const SAMPLES = 4; // per pixel, across and down
const MARGIN = 1.06; // around the tree in its picture
const SPREAD = 6; // pixels that colours reach past the tree, so that smaller mip levels do not darken

const RENDERED = CELL * SAMPLES;

function pictureMaterial(maps, output) {
	const material = new NodeMaterial();
	material.fog = false;
	material.lights = false;
	material.fragmentNode = Fn(() => {
		const color = texture(maps.map, uv());
		Discard(color.a.lessThan(maps.alphaTest));
		return output(color);
	})();
	return material;
}

/** What the game's material of the batch has: what it lacks is taken as even. */
function pictureMaterials(material) {
	return {
		color: pictureMaterial(material, (color) => vec4(color.rgb, 1)),
		shape: pictureMaterial(material, () => vec4(normalView.xy.mul(0.5).add(0.5), 0, 1)),
		surface: pictureMaterial(material, () => vec4(
			material.metalnessMap ? texture(material.metalnessMap, uv()).b.mul(material.metalness) : material.metalness,
			material.roughnessMap ? texture(material.roughnessMap, uv()).g.mul(material.roughness) : material.roughness, 0, 1)),
	};
}

const loadMaterial = (name) => new Promise((resolve) => loadAssetMaterial(name, (settings) => resolve(settings.material)));
const loadGeometry = (name) => new Promise((resolve) => loadModelGeometry(name, (geo) => resolve(geo.call.getGeometry())));

/** The middle height and radius of the sphere around a tree of size 1, from its trunk's axis. */
function measure(meshes) {
	const points = [];
	for (const mesh of meshes) {
		mesh.updateMatrix();
		const p = mesh.geometry.getAttribute('position');
		for (let i = 0; i < p.count; i++) points.push(new Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrix));
	}
	const heights = points.map((p) => p.y);
	const middle = (heights.reduce((a, b) => Math.min(a, b)) + heights.reduce((a, b) => Math.max(a, b))) / 2;
	const radius = Math.sqrt(points.reduce((r, p) => Math.max(r, p.x * p.x + p.z * p.z + (p.y - middle) ** 2), 0));
	return { middle, radius: radius * MARGIN };
}

/** The samples of a picture averaged to its pixels: {values: [r, g, b] 0..255 of the covered part, covered: 0..1}. */
function shrink(samples) {
	const out = [];
	for (let y = 0; y < CELL; y++) {
		for (let x = 0; x < CELL; x++) {
			const sum = [0, 0, 0];
			let count = 0;
			for (let j = 0; j < SAMPLES; j++) {
				for (let i = 0; i < SAMPLES; i++) {
					const at = ((y * SAMPLES + j) * RENDERED + x * SAMPLES + i) * 4;
					if (samples[at + 3] === 0) continue;
					count++;
					for (let c = 0; c < 3; c++) sum[c] += samples[at + c];
				}
			}
			out.push({ values: count ? sum.map((v) => v / count) : null, covered: count / SAMPLES ** 2 });
		}
	}
	return out;
}

/** Gives the pixels around the tree its colours, and those further out its average. */
function spread(pixels, average) {
	for (let pass = 0; pass < SPREAD; pass++) {
		const found = [];
		pixels.forEach((pixel, i) => {
			if (pixel.values) return;
			const x = i % CELL, near = [x > 0 && i - 1, x < CELL - 1 && i + 1, i - CELL, i + CELL].map((n) => n !== false && pixels[n] && pixels[n].values).filter(Boolean);
			if (near.length) found.push([pixel, [0, 1, 2].map((c) => near.reduce((s, v) => s + v[c], 0) / near.length)]);
		});
		for (const [pixel, values] of found) pixel.values = values;
	}
	for (const pixel of pixels) pixel.values ||= average;
}

function averageOf(pixels) {
	const sum = [0, 0, 0];
	let weight = 0;
	for (const { values, covered } of pixels) {
		if (!values) continue;
		weight += covered;
		for (let c = 0; c < 3; c++) sum[c] += values[c] * covered;
	}
	return weight ? sum.map((v) => v / weight) : [0, 0, 0];
}

/**
 * batch: the data of the trees' ModelBatch; combinations: [[tree data, trunk, branch]] the last two model names.
 * Returns {data: what the TreePlanes document says of the pictures, colors, shapes: canvases}.
 */
async function makeTreePictures(renderer, batch, combinations) {
	const materials = pictureMaterials(await loadMaterial(batch.material));
	const target = new RenderTarget(RENDERED, RENDERED);
	const camera = new OrthographicCamera();
	const scene = new Scene();
	const canvases = [0, 1].map(() => {
		const canvas = document.createElement('canvas');
		canvas.width = DIRECTIONS * CELL;
		canvas.height = combinations.length * HEIGHTS.length * CELL;
		return canvas;
	});
	const contexts = canvases.map((canvas) => canvas.getContext('2d'));

	/** A picture with one of the materials, top row first. */
	async function take(meshes, material) {
		for (const mesh of meshes) mesh.material = material;
		const before = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new Color()), alpha: renderer.getClearAlpha() };
		renderer.setRenderTarget(target);
		renderer.setClearColor(0x000000, 0);
		renderer.render(scene, camera);
		renderer.setRenderTarget(before.target);
		renderer.setClearColor(before.color, before.alpha);
		return shrink(await renderer.readRenderTargetPixelsAsync(target, 0, 0, RENDERED, RENDERED));
	}

	function draw(context, column, row, pixels, blue) {
		const image = context.createImageData(CELL, CELL);
		pixels.forEach(({ values, covered }, i) => image.data.set([values[0], values[1], blue ? covered * 255 : values[2], 255].map(Math.round), i * 4));
		context.putImageData(image, column * CELL, row * CELL);
	}

	const trees = [];
	for (const [tree, trunk, branch] of combinations) {
		const meshes = [new Mesh(await loadGeometry(trunk)), new Mesh(await loadGeometry(branch))];
		const places = componentPlaces(tree.placement);
		meshes.forEach((mesh, i) => placeComponent(mesh, places[i], 1));
		for (const small of smallBranches(tree.id, tree.small_branches, [trunk, branch].map((name) => batch.trunks[name]), places)) {
			const mesh = new Mesh(await loadGeometry(small.model));
			placeSmallBranch(mesh, small, meshes[small.part], 1);
			meshes.push(mesh);
		}
		scene.clear();
		for (const mesh of meshes) { mesh.frustumCulled = false; scene.add(mesh); }
		const { middle, radius } = measure(meshes);
		Object.assign(camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 0, far: radius * 4 });
		camera.updateProjectionMatrix();
		let surface = null;
		for (let h = 0; h < HEIGHTS.length; h++) {
			for (let d = 0; d < DIRECTIONS; d++) {
				const around = d / DIRECTIONS * Math.PI * 2, above = HEIGHTS[h] * Math.PI / 180;
				camera.position.set(Math.sin(around) * Math.cos(above), Math.sin(above), Math.cos(around) * Math.cos(above)).multiplyScalar(radius * 2);
				camera.position.y += middle;
				camera.lookAt(0, middle, 0);
				camera.updateMatrixWorld();
				const row = trees.length * HEIGHTS.length + h;
				const colors = await take(meshes, materials.color), shapes = await take(meshes, materials.shape);
				surface ||= averageOf(await take(meshes, materials.surface));
				spread(colors, averageOf(colors));
				spread(shapes, [127.5, 127.5, 0]);
				draw(contexts[0], d, row, colors, false);
				draw(contexts[1], d, row, shapes, true);
			}
		}
		const rounded = (v) => Math.round(v * 1000) / 1000;
		trees.push({ tree: tree.id, trunk, branch, middle: rounded(middle), radius: rounded(radius), metalness: rounded(surface[0] / 255), roughness: rounded(surface[1] / 255) });
	}
	target.dispose();
	for (const key in materials) materials[key].dispose();
	return { data: { directions: DIRECTIONS, heights: HEIGHTS, trees }, colors: canvases[0], shapes: canvases[1] };
}

const canvasPng = async (canvas) => new Uint8Array(await (await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))).arrayBuffer());

function toBase64(bytes) {
	let out = '';
	for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(out);
}

async function postAsset(path, bytes) {
	const res = await fetch('/api/content/asset', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ path, base64: toBase64(bytes) }),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(body.problems ? body.problems.join('\n') : body.error || res.statusText);
}

/** The id of the TreePlanes document of a batch. */
const planesId = (batchName) => batchName.replace(/^batch_trees_/, 'tree_planes_').replace(/^batch_/, 'tree_planes_');

/** Makes and saves the pictures of all trees of a batch, and shows them. Returns what was written. */
async function updateTreePictures(renderer, batchName) {
	const treeIds = await listProps('tree');
	const trees = (await Promise.all(treeIds.map((id) => fetchDoc(id)))).map((r) => r.doc.data).filter((tree) => tree.batch === batchName);
	const combinations = trees.flatMap((tree) => tree.trunks.flatMap((trunk) => tree.branches.map((branch) => [tree, trunk, branch])));
	const pictures = await makeTreePictures(renderer, (await fetchDoc(batchName)).doc.data, combinations);

	const id = planesId(batchName);
	const files = { color: `${id}_color`, shape: `${id}_shape` };
	const data = { id, batch: batchName, color_texture: `texture_${files.color}`, shape_texture: `texture_${files.shape}`, ...pictures.data };
	const envelope = async (schema, content) => {
		const known = await fetchDoc(content.id).catch(() => null);
		const _meta = known ? known.doc._meta : { $schema: schema, lineage: { author: 'skrot', createdAt: new Date().toISOString() }, status: 'DRAFT' };
		return { _meta, data: content };
	};
	await postAsset(`data/assets/images/textures/${files.color}.png`, await canvasPng(pictures.colors));
	await postAsset(`data/assets/images/textures/${files.shape}.png`, await canvasPng(pictures.shapes));
	const writes = [{ path: `data/json/assets/world/forest/planes/${id}.json`, doc: await envelope('urn:skrot:world:TreePlanes', data) }];
	for (const key in files) {
		const texture = { id: `texture_${files[key]}`, file: files[key] };
		writes.push({ path: `data/json/assets/textures/${texture.id}.json`, doc: await envelope('urn:skrot:textures:Texture', texture) });
	}
	await writeContent({ writes });
	treePlanes(id, false).call.setPictures(data, pictures.colors, pictures.shapes);
	return { id, count: combinations.length };
}

export { planesId, updateTreePictures };
