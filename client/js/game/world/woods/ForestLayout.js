import {Vector2} from "three/webgpu";
import {Box3} from "three";
import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {Object3D} from "../../../../../libs/three/core/Object3D.js";
import {groundAt, groundCoarsenessAt, terrainAt} from "../../../3d/three/terrain/TerrainData.js";
import {isDetailed} from "../../../3d/three/terrain/TerrainStreaming.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {positionBoxAtIndexPos} from "../../../application/utils/GridUtils.js";
import {MATH} from "../../../application/MATH.js";
import {JOINT} from "./TrunkShape.js";
import {smallBranches} from "./SmallBranches.js";

// Which trees stand where. Both the drawn forest (TerrainForestSection) and its physics (ForestPhysics) take their trees
// from here, so they agree, and a felled tree stays felled while its section is out of view.
//
// A section is a square of the ground grid (side_size m); its trees come from the forest document and the section's index
// alone, and are made the first time something asks for them.
//
// Where trees grow depends on the ground map, and far from the camera only a coarse one is loaded. So what was decided
// there is decided again when a finer one is in (forestSquare), until it is the best there is.

const sections = new Map();     // 'x_y' -> { box, planted: all its trees, trees: those, or none without forest, coarseness: of the ground }
const docs = {};                // tree and batch documents by id, as they arrive
const branchesOf = new Map();   // 'document trunk branch' -> its small branches
const groundData = {};
const corner = new Vector3();
const normal = new Vector3();
const jitter = new Vector3();
const sectionSize = new Vector3();
const indexPos = new Vector2();
const sectionBox = new Box3();
const tempObj = new Object3D();

let grid = null;                // { side, forest }: the grid document's forest

/** The ground grid that plants the forest: its side (m) and forest document. */
function setForestGrid(side, fileName) {
    grid = {side, forest: null};
    const current = grid;
    jsonAsset(fileName, (json) => { current.forest = json; });
}

function getForestSide() {
    return grid && grid.forest ? grid.side : 0;
}

/** A tree or batch document; null until it has loaded. */
function forestDoc(id) {
    if (docs[id] === undefined) {
        docs[id] = null;
        jsonAsset(id, (json) => { docs[id] = json; });
    }
    return docs[id];
}

function isGreen(x, z) {
    corner.set(x, 0, z);
    groundAt(corner, groundData);
    return groundData.y > 0.2;
}

/** Whether a section is land of a height where forest grows. */
function isForestLand(box) {
    const height = terrainAt(corner.set((box.min.x + box.max.x) / 2, 0, (box.min.z + box.max.z) / 2));
    return height >= 5 && height <= 900;
}

/** Whether it has forest: it is green in its middle or at a corner. */
function isForest(box) {
    const x = (box.min.x + box.max.x) / 2, z = (box.min.z + box.max.z) / 2;
    return isGreen(x, z) || isGreen(box.min.x, box.min.z) || isGreen(box.max.x, box.max.z) ||
        isGreen(box.max.x, box.min.z) || isGreen(box.min.x, box.max.z);
}

/** The coarsest ground in a section: the pages are larger than it is, so its corners tell. */
function coarsenessOf({min, max}) {
    return Math.max(groundCoarsenessAt(corner.set(min.x, 0, min.z)), groundCoarsenessAt(corner.set(max.x, 0, min.z)),
        groundCoarsenessAt(corner.set(min.x, 0, max.z)), groundCoarsenessAt(corner.set(max.x, 0, max.z)));
}

function plantSection(index, box, forest) {
    const trees = [];
    const selections = forest['lod_selections'];
    const sideSize = box.max.x - box.min.x;
    const count = Math.ceil(sideSize * forest.density);
    const spacing = sideSize / count;
    for (let i = 0; i < count; i++) {
        for (let j = 0; j < count; j++) {
            let seed = index.x + index.y * index.x + i + j * index.x + j;
            const selection = Math.floor(MATH.sillyRandom(seed + 1) * selections.length);
            seed += selection;
            const files = selections[selection];
            jitter.copy(MATH.sillyRandomVector(seed + index.y)).multiplyScalar(spacing * 0.5);
            tempObj.position.set(box.min.x + i * spacing + jitter.x, 0, box.min.z + j * spacing + jitter.z);
            tempObj.quaternion.set(0, 0, 0, 1);
            tempObj.rotateY(MATH.sillyRandom(seed + 2) * MATH.TWO_PI);
            trees.push({
                file: files[Math.floor(MATH.sillyRandom(seed + files.length) * files.length)],
                position: tempObj.position.clone(),
                quaternion: tempObj.quaternion.clone(),
                minLodLevel: selection + 1,
                seed: index.x * 37 + index.y * 91 + i * 11 + j * 5,
                size: 0,
                batch: null,
                stands: null,   // whether the ground there suits it; null: not looked at yet
                parts: [],      // its two components
                view: null,     // the ForestTreeLodable that draws it
                lastProbe: 0    // ForestPhysics
            });
        }
    }
    return trees;
}

/** Decides again what grows in a section if finer ground has loaded since. Trees that broke or have bodies stay. */
function refine(section) {
    if (section.coarseness === 0) return;
    const coarseness = coarsenessOf(section.box);
    if (coarseness >= section.coarseness) return;
    section.coarseness = coarseness;
    for (const tree of section.planted) {
        if (!tree.parts.some((part) => part.broken || part.body)) tree.stands = null;
    }
    section.trees = isForest(section.box) ? section.planted : [];
}

/** The trees of a section; null while its ground or the forest document is still loading. */
function forestSection(x, y) {
    const square = forestSquare(x, y);
    return square && square.trees;
}

/** The same with the coarseness of the ground they were decided by: { trees, coarseness }. */
function forestSquare(x, y) {
    const key = x + '_' + y;
    const known = sections.get(key);
    if (known) {
        refine(known);
        return known;
    }
    if (!grid || !grid.forest) return null;
    const side = grid.side;
    if (!isDetailed((x + 0.5) * side, (y + 0.5) * side, side * 0.6)) return null;
    indexPos.set(x, y);
    positionBoxAtIndexPos(sectionBox, indexPos, sectionSize.set(side, side, side), terrainAt);
    const isLand = isForestLand(sectionBox);
    const section = {
        box: sectionBox.clone(),
        planted: isLand ? plantSection(indexPos, sectionBox, grid.forest) : [],
        trees: [],
        coarseness: isLand ? Infinity : 0
    };
    refine(section);
    sections.set(key, section);
    return section;
}

function createPart(tree, geometry, height) {
    return {
        tree: tree,
        geometry: geometry,
        height: height,             // of its origin up the standing tree, m
        position: new Vector3(),    // of its drawn origin
        quaternion: tree.quaternion.clone(),
        broken: false,
        damage: 0,
        body: null
    };
}

/** Puts a tree's components back where they grew. */
function standTree(tree) {
    for (const part of tree.parts) {
        part.position.copy(tree.position);
        part.position.y += part.height;
        part.quaternion.copy(tree.quaternion);
        part.broken = false;
        part.damage = 0;
    }
}

/** Gives a tree its height, size and components, the first time: false if the ground there does not suit it. */
function resolveTree(tree) {
    if (tree.stands !== null) return tree.stands;
    const json = forestDoc(tree.file);
    if (!json) return false;
    tree.position.y = terrainAt(tree.position, normal);
    groundAt(tree.position, groundData);
    tree.stands = normal.y > 0.7 && groundData.y > 0.5 && tree.position.y >= 2;
    if (!tree.stands) return false;
    if (tree.parts.length) return true; // decided again
    tree.size = MATH.sillyRandomBetween(json.size[0], json.size[1], tree.seed);
    tree.batch = json.batch;
    tree.parts = [
        createPart(tree, MATH.getSillyRandomArrayEntry(json['trunks'], tree.seed + 1), 0),
        createPart(tree, MATH.getSillyRandomArrayEntry(json['branches'], tree.seed + 2), tree.size * JOINT)
    ];
    standTree(tree);
    return true;
}

/** The small branches of a tree that stands (SmallBranches.js); null until its batch document has loaded. */
function treeBranches(tree) {
    const key = [tree.file, ...tree.parts.map((part) => part.geometry)].join(' ');
    if (!branchesOf.has(key)) {
        const batch = forestDoc(tree.batch);
        if (!batch) return null;
        const stems = tree.parts.map((part) => batch['trunks'][part.geometry]);
        branchesOf.set(key, smallBranches(tree.file, forestDoc(tree.file)['small_branches'], stems));
    }
    return branchesOf.get(key);
}

function forEachPlantedTree(callback) {
    for (const section of sections.values()) section.planted.forEach(callback);
}

/** Forgets every tree: the ground changed. */
function clearForestLayout() {
    sections.clear();
}

export {
    setForestGrid, getForestSide, forestDoc, forestSection, forestSquare, resolveTree, standTree, treeBranches, forEachPlantedTree, clearForestLayout
};
