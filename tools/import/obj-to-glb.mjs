// OBJ parts → glb, optionally skinned to a bone rig so vehicle dynamics can move the parts.
//
//   node tools/import/obj-to-glb.mjs <config.json> [--src <dir>]
//
// The config lists the glb files to write. Each output has "meshes" (an OBJ each) and optionally "bones". With bones,
// all meshes are merged into one skinned mesh and every vertex is bound rigidly (weight 1) to its mesh's bone; the
// glb then works as a model's skeleton_file. Without bones each mesh becomes a plain mesh node.
//
// Source coordinates are converted to skrot's frame (nose +Z, up +Y, left +X): p' = R(p + offset), where R turns
// the part 180° about Y when "rotateY180" is set (for sources whose nose points -Z). Bone positions in the config are
// given in source coordinates too, so pivots can be read straight off the source files.
// OBJ uvs are flipped to the glTF convention (v' = 1 - v). Materials are not written: skrot assigns each asset its
// material document.

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
    const args = { config: null, src: null };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--src') args.src = argv[++i];
        else args.config = argv[i];
    }
    if (!args.config) {
        console.error('usage: node tools/import/obj-to-glb.mjs <config.json> [--src <dir>]');
        process.exit(1);
    }
    return args;
}

function parseObj(text) {
    const v = [], vt = [], vn = [];
    const tris = []; // each corner: [vi, ti, ni] (0-based, -1 if missing)
    const idx = (s, len) => {
        if (s === undefined || s === '') return -1;
        const n = parseInt(s, 10);
        return n < 0 ? len + n : n - 1;
    };
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line[0] === '#') continue;
        const parts = line.split(/\s+/);
        const tag = parts[0];
        if (tag === 'v') v.push([+parts[1], +parts[2], +parts[3]]);
        else if (tag === 'vt') vt.push([+parts[1], +parts[2]]);
        else if (tag === 'vn') vn.push([+parts[1], +parts[2], +parts[3]]);
        else if (tag === 'f') {
            const corners = parts.slice(1).map(c => {
                const [a, b, n] = c.split('/');
                return [idx(a, v.length), idx(b, vt.length), idx(n, vn.length)];
            });
            for (let i = 1; i + 1 < corners.length; i++) tris.push(corners[0], corners[i], corners[i + 1]);
        }
    }
    return { v, vt, vn, tris };
}

function makeTransform(cfg) {
    const off = cfg.offset || [0, 0, 0];
    const flip = cfg.rotateY180 ? -1 : 1;
    return {
        point: p => [flip * (p[0] + off[0]), p[1] + off[1], flip * (p[2] + off[2])],
        dir: n => [flip * n[0], n[1], flip * n[2]],
    };
}

// Unrolls an OBJ into non-indexed triangle corners in skrot space.
function buildPart(obj, trx) {
    const count = obj.tris.length;
    const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), uv = new Float32Array(count * 2);
    for (let t = 0; t < count; t += 3) {
        const p = [0, 1, 2].map(k => trx.point(obj.v[obj.tris[t + k][0]]));
        let flat = null;
        for (let k = 0; k < 3; k++) {
            const [, ti, ni] = obj.tris[t + k];
            const c = t + k;
            pos.set(p[k], c * 3);
            let n;
            if (ni >= 0) n = trx.dir(obj.vn[ni]);
            else {
                if (!flat) {
                    const a = p[1].map((x, i) => x - p[0][i]), b = p[2].map((x, i) => x - p[0][i]);
                    flat = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
                }
                n = flat;
            }
            const len = Math.hypot(n[0], n[1], n[2]) || 1;
            nrm.set([n[0] / len, n[1] / len, n[2] / len], c * 3);
            const tc = ti >= 0 ? obj.vt[ti] : [0, 0];
            uv.set([tc[0], 1 - tc[1]], c * 2);
        }
    }
    return { pos, nrm, uv, count };
}

function concat(Type, arrays) {
    const out = new Type(arrays.reduce((s, a) => s + a.length, 0));
    let o = 0;
    for (const a of arrays) { out.set(a, o); o += a.length; }
    return out;
}

class GltfWriter {
    constructor() {
        this.json = { asset: { version: '2.0', generator: 'skrot obj-to-glb' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [] };
        this.chunks = [];
        this.byteLength = 0;
    }

    addAccessor(typed, type, componentType, target, withBounds) {
        const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
        const view = { buffer: 0, byteOffset: this.byteLength, byteLength: bytes.length };
        if (target) view.target = target;
        this.chunks.push(bytes);
        this.byteLength += bytes.length;
        const pad = (4 - (this.byteLength % 4)) % 4;
        if (pad) { this.chunks.push(Buffer.alloc(pad)); this.byteLength += pad; }
        this.json.bufferViews.push(view);
        const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
        const acc = { bufferView: this.json.bufferViews.length - 1, componentType, count: typed.length / size, type };
        if (withBounds) {
            const min = new Array(size).fill(Infinity), max = new Array(size).fill(-Infinity);
            for (let i = 0; i < typed.length; i++) {
                const k = i % size;
                if (typed[i] < min[k]) min[k] = typed[i];
                if (typed[i] > max[k]) max[k] = typed[i];
            }
            acc.min = min; acc.max = max;
        }
        this.json.accessors.push(acc);
        return this.json.accessors.length - 1;
    }

    addPrimitive(part, joints, weights) {
        const ARRAY = 34962, FLOAT = 5126, UBYTE = 5121;
        const attributes = {
            POSITION: this.addAccessor(part.pos, 'VEC3', FLOAT, ARRAY, true),
            NORMAL: this.addAccessor(part.nrm, 'VEC3', FLOAT, ARRAY),
            TEXCOORD_0: this.addAccessor(part.uv, 'VEC2', FLOAT, ARRAY),
        };
        if (joints) {
            attributes.JOINTS_0 = this.addAccessor(joints, 'VEC4', UBYTE, ARRAY);
            attributes.WEIGHTS_0 = this.addAccessor(weights, 'VEC4', FLOAT, ARRAY);
        }
        return { attributes, mode: 4 };
    }

    addNode(node) {
        this.json.nodes.push(node);
        return this.json.nodes.length - 1;
    }

    toGlb() {
        this.json.buffers.push({ byteLength: this.byteLength });
        let jsonBuf = Buffer.from(JSON.stringify(this.json), 'utf8');
        const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
        jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
        const bin = Buffer.concat(this.chunks);
        const header = Buffer.alloc(12);
        header.writeUInt32LE(0x46546c67, 0);
        header.writeUInt32LE(2, 4);
        header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
        const chunkHead = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
        return Buffer.concat([header, chunkHead(jsonBuf.length, 0x4e4f534a), jsonBuf, chunkHead(bin.length, 0x004e4942), bin]);
    }
}

function round(v) { return v.map(x => Math.round(x * 1e6) / 1e6); }

function writeOutput(out, trx, srcDir) {
    const w = new GltfWriter();
    const parts = out.meshes.map(m => ({ cfg: m, part: buildPart(parseObj(fs.readFileSync(path.resolve(srcDir, m.obj), 'utf8')), trx) }));

    if (out.bones && out.bones.length) {
        // Bones keep identity rotation, so a dynamic's rotateX/Y/Z turns the part about skrot's model axes.
        const world = {}, nodeOf = {};
        out.bones.forEach(b => { world[b.name] = trx.point(b.pos); });
        const rootNode = w.addNode({ name: out.armature || 'Armature', children: [] });
        out.bones.forEach(b => {
            const parentPos = b.parent ? world[b.parent] : [0, 0, 0];
            const local = world[b.name].map((x, i) => x - parentPos[i]);
            nodeOf[b.name] = w.addNode({ name: b.name, translation: round(local) });
        });
        out.bones.forEach(b => {
            const parent = b.parent ? w.json.nodes[nodeOf[b.parent]] : w.json.nodes[rootNode];
            (parent.children = parent.children || []).push(nodeOf[b.name]);
        });

        const jointIndex = Object.fromEntries(out.bones.map((b, i) => [b.name, i]));
        const joints = [], weights = [];
        for (const { cfg, part } of parts) {
            if (!(cfg.bone in jointIndex)) throw new Error(`mesh ${cfg.name}: unknown bone ${cfg.bone}`);
            const j = new Uint8Array(part.count * 4), wt = new Float32Array(part.count * 4);
            for (let i = 0; i < part.count; i++) { j[i * 4] = jointIndex[cfg.bone]; wt[i * 4] = 1; }
            joints.push(j); weights.push(wt);
        }
        const merged = {
            pos: concat(Float32Array, parts.map(p => p.part.pos)),
            nrm: concat(Float32Array, parts.map(p => p.part.nrm)),
            uv: concat(Float32Array, parts.map(p => p.part.uv)),
        };
        const ibm = new Float32Array(out.bones.length * 16);
        out.bones.forEach((b, i) => {
            const p = world[b.name];
            ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16);
        });
        w.json.skins = [{
            name: out.armature || 'Armature',
            joints: out.bones.map(b => nodeOf[b.name]),
            skeleton: nodeOf[out.bones[0].name],
            inverseBindMatrices: w.addAccessor(ibm, 'MAT4', 5126),
        }];
        w.json.meshes.push({ name: out.meshName || 'mesh', primitives: [w.addPrimitive(merged, concat(Uint8Array, joints), concat(Float32Array, weights))] });
        const meshNode = w.addNode({ name: out.meshName || 'mesh', mesh: 0, skin: 0 });
        w.json.nodes[rootNode].children.unshift(meshNode);
        w.json.scenes[0].nodes.push(rootNode);
    } else {
        for (const { cfg, part } of parts) {
            w.json.meshes.push({ name: cfg.name, primitives: [w.addPrimitive(part)] });
            w.json.scenes[0].nodes.push(w.addNode({ name: cfg.name, mesh: w.json.meshes.length - 1 }));
        }
    }

    fs.mkdirSync(path.dirname(out.file), { recursive: true });
    fs.writeFileSync(out.file, w.toGlb());
    const tris = parts.reduce((s, p) => s + p.part.count / 3, 0);
    console.log(`wrote ${out.file}: ${parts.length} part(s), ${tris} triangles${out.bones ? `, bones ${out.bones.map(b => b.name).join(', ')}` : ''}`);
}

const args = parseArgs(process.argv.slice(2));
const config = JSON.parse(fs.readFileSync(args.config, 'utf8'));
const srcDir = args.src || config.src || path.dirname(path.resolve(args.config));
const trx = makeTransform(config.transform || {});
for (const out of config.outputs) writeOutput(out, trx, srcDir);
