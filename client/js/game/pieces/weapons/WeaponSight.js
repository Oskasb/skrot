import {BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Line, Mesh, Vector3} from "three";
import {LineBasicNodeMaterial, MeshBasicNodeMaterial} from "three/webgpu";
import {activatePhysicsProbe} from "../../../application/physics/PhysicsLodGrid.js";
import {createImpact} from "./Ballistics.js";
import {addToScene, getCamera} from "../../../3d/three/ThreeContext.js";
import {addPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

// The bomb sight: while the player's piece has INPUT_SIGHT on, a crosshair stands in the world where each of its weapons
// would hit if it was fired now, with the path there. Every gun (a turret counts as one) has its own; a missile rack has
// one, for the missile it releases next. A weapon that would hit nothing has none.

const SIGHT_INPUT = 'INPUT_SIGHT';
const SIZE = 0.028;             // radius of the crosshair, in half heights of the view
const PATH_FROM = 1;            // s of flight from which on the path is drawn ...
const PATH_FULL = 2.5;          // ... and up to which it fades in: the straight line of an aircraft's gun would be in the way
const COLORS = {cannon: 0x8dff5a, rocket: 0xffb030, bomb: 0xff4a30};

/** A ring with four ticks and a dot, radius 1, facing +Z. */
function crosshairGeometry() {
    const positions = [];
    const quad = (a, b, c, d) => positions.push(...a, 0, ...b, 0, ...c, 0, ...c, 0, ...b, 0, ...d, 0);
    const SEGMENTS = 40;
    const at = (i, r) => [Math.cos(i / SEGMENTS * 2 * Math.PI) * r, Math.sin(i / SEGMENTS * 2 * Math.PI) * r];
    for (let i = 0; i < SEGMENTS; i++) quad(at(i, 0.62), at(i, 0.72), at(i + 1, 0.62), at(i + 1, 0.72));
    const box = (x0, y0, x1, y1) => quad([x0, y0], [x1, y0], [x0, y1], [x1, y1]);
    const W = 0.05;
    box(-W, 0.35, W, 1.1);
    box(-W, -1.1, W, -0.35);
    box(0.35, -W, 1.1, W);
    box(-1.1, -W, -0.35, W);
    box(-0.07, -0.07, 0.07, 0.07);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    return geometry;
}

class SightMark {
    constructor(geometry, crosshairMaterials) {
        this.impact = createImpact();
        this.materials = crosshairMaterials;
        this.crosshair = new Mesh(geometry, crosshairMaterials.cannon);
        this.crosshair.renderOrder = 1000;

        const path = new BufferGeometry();
        this.pathPositions = new BufferAttribute(this.impact.path, 3);
        this.pathPositions.setUsage(DynamicDrawUsage);
        path.setAttribute('position', this.pathPositions);
        this.pathMaterial = new LineBasicNodeMaterial({transparent: true, depthWrite: false, fog: false});
        this.path = new Line(path, this.pathMaterial);
        for (const part of [this.crosshair, this.path]) part.frustumCulled = false;
        this.hide();
    }

    hide() {
        this.crosshair.visible = false;
        this.path.visible = false;
    }

    show(kind, camera) {
        const {position, time, pathLength} = this.impact;
        const mesh = this.crosshair;
        mesh.material = this.materials[kind];
        mesh.position.copy(position);
        mesh.quaternion.copy(camera.quaternion);
        mesh.scale.setScalar(camera.position.distanceTo(position) * Math.tan(camera.fov * Math.PI / 360) * SIZE);
        mesh.visible = true;

        const opacity = Math.min(1, (time - PATH_FROM) / (PATH_FULL - PATH_FROM)) * 0.55;
        this.path.visible = opacity > 0;
        if (!this.path.visible) return;
        this.pathMaterial.color.set(COLORS[kind]);
        this.pathMaterial.opacity = opacity;
        this.path.geometry.setDrawRange(0, pathLength);
        this.pathPositions.needsUpdate = true;
    }
}

class WeaponSight {
    constructor(player) {
        const group = new Group();
        const geometry = crosshairGeometry();
        const materials = {};
        for (const kind in COLORS) {
            materials[kind] = new MeshBasicNodeMaterial({color: COLORS[kind], transparent: true, depthTest: false, depthWrite: false, fog: false});
        }
        const marks = [];
        this.marks = marks;
        addToScene(group);

        function markAt(i) {
            if (!marks[i]) {
                marks[i] = new SightMark(geometry, materials);
                group.add(marks[i].crosshair, marks[i].path);
            }
            return marks[i];
        }

        function update() {
            let used = 0;
            const piece = player.call.getPlayerControllable();
            if (piece && !piece.closed && piece.getAmmoBody() && piece.inputs[SIGHT_INPUT] && piece.getInputState(SIGHT_INPUT) > 0.5) {
                const camera = getCamera();
                for (const id in piece.hardpoints) {
                    for (const weapon of piece.hardpoints[id].call.getAttachments()) {
                        const mark = markAt(used);
                        const kind = weapon.call.predict(mark.impact);
                        if (!kind) continue;
                        // What stands there has its body in the physics only near a probe: found from the next frame on.
                        activatePhysicsProbe(mark.impact.position);
                        mark.show(kind, camera);
                        used++;
                    }
                }
            }
            for (let i = used; i < marks.length; i++) marks[i].hide();
        }

        addPrerenderCallback(update);
    }
}

export {WeaponSight};
