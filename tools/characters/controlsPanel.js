// The Controls tab: drives the character as its game piece (game:Piece with "character") on a test course, with the
// piece's own stick and buttons, and tunes its movement document live.

import { Vector3 } from 'three';
import { fetchDoc } from '../shared/contentClient.js';
import { SaveBar } from '../vehicles/saveBar.js';
import { TestCourse } from './testCourse.js';

const FALL_LIMIT = 8; // m below the pad: put back

// Movement document: [path, label, min, max, step, rebuilds the capsule]
const FIELDS = [
	['Walking', [
		['ground.speed', 'Speed (m/s)', 0.5, 12, 0.1],
		['ground.acceleration', 'Acceleration (m/s²)', 1, 100, 1],
		['ground.deceleration', 'Braking (m/s²)', 1, 100, 1],
		['turn_speed', 'Turning (°/s)', 45, 1440, 15],
	]],
	['Jumping', [
		['air.jump_height', 'Jump height (m)', 0, 4, 0.05],
		['air.acceleration', 'Steering in the air (m/s²)', 0, 40, 0.5],
		['air.coyote_time', 'Late jump off an edge (s)', 0, 0.4, 0.01],
		['air.jump_buffer', 'Early jump before landing (s)', 0, 0.4, 0.01],
	]],
	['Ground', [
		['body.step_height', 'Step height (m)', 0.05, 0.7, 0.01, true],
		['ground.max_slope', 'Steepest slope (°)', 5, 80, 1],
		['ground.snap_distance', 'Follow drops of (m)', 0, 0.6, 0.01],
		['ground.ride_frequency', 'Spring stiffness (Hz)', 1, 8, 0.1],
	]],
	['Body', [
		['body.height', 'Height (m)', 1, 2.5, 0.01, true],
		['body.radius', 'Radius (m)', 0.1, 0.6, 0.01, true],
		['body.mass', 'Mass (kg)', 20, 300, 1, true],
	]],
	['Animation', [
		['animation.move_speed', 'Run clip matches (m/s)', 0.5, 12, 0.1],
	]],
];

const read = (data, path) => path.split('.').reduce((node, key) => node[key], data);
function write(data, path, value) {
	const keys = path.split('.');
	const last = keys.pop();
	keys.reduce((node, key) => node[key], data)[last] = value;
}

class ControlsPanel {
	/**
	 * @param {HTMLElement} root
	 * @param {ControllablePiece} piece  loaded, with a CharacterInstance
	 * @param {{top: number, size: number}} pad
	 * @param {object} settings  the tool's settings (showPhysics)
	 * @param {{slider: function, saveSettings: function}} ui
	 */
	constructor(root, piece, pad, settings, ui) {
		this.root = root;
		this.piece = piece;
		this.instance = piece.assetInstance;
		this.pad = pad;
		this.settings = settings;
		this.ui = ui;
		this.course = null;
		this.driving = false;
		this.rec = null;
		this.start = new Vector3(0, pad.top, 0);
		this.infoAt = 0;
		// Space jumps: it must not press the sidebar button that was clicked last.
		document.addEventListener('click', (e) => {
			const pressed = e.target.closest('button, input[type=checkbox]');
			if (pressed && this.driving) pressed.blur();
		});
	}

	async load() {
		this.rec = await fetchDoc(this.instance.character.json.movement);
		this.root.innerHTML = '<div class="muted small">Stick or W A S D to walk, Jump or space to jump. Walking is relative to the view; drag to turn it.</div>' +
			'<div class="ch-state small"></div><div class="ch-buttons"><button class="ch-reset">Reset</button></div>' +
			'<label class="check"><input type="checkbox"> Show physics</label><div class="ch-fields"></div><div class="ch-save"></div>';
		this.info = this.root.querySelector('.ch-state');
		this.root.querySelector('.ch-reset').addEventListener('click', () => this.reset());
		const show = this.root.querySelector('input[type=checkbox]');
		show.checked = this.settings.showPhysics;
		show.addEventListener('change', () => { this.settings.showPhysics = show.checked; this.ui.saveSettings(); });
		this.saveBar = new SaveBar(this.root.querySelector('.ch-save'), () => this.revert());
		this.showFields();
	}

	hasUnsavedChanges() {
		return !!this.saveBar && this.saveBar.hasUnsavedChanges();
	}

	showFields() {
		const box = this.root.querySelector('.ch-fields');
		box.innerHTML = '';
		for (const [title, fields] of FIELDS) {
			const head = document.createElement('div');
			head.className = 'ch-group';
			head.textContent = title;
			box.append(head);
			for (const [path, label, min, max, step, rebuild] of fields) {
				box.append(this.ui.slider(label, min, max, step, read(this.rec.doc.data, path), (v) => {
					write(this.rec.doc.data, path, v);
					write(this.instance.movement, path, v);
					if (rebuild) this.instance.body.rebuildShape();
					this.saveBar.mark(this.rec);
				}));
			}
		}
	}

	async revert() {
		this.rec = await fetchDoc(this.rec.id);
		for (const [, fields] of FIELDS) for (const [path] of fields) write(this.instance.movement, path, read(this.rec.doc.data, path));
		this.instance.body.rebuildShape();
		this.saveBar.dirty.clear();
		this.saveBar.show();
		this.showFields();
	}

	reset() {
		this.course.reset();
		this.instance.placeAt(this.start, 0);
	}

	/** Hand the character to its controls and physics, or back to the tool, which stands it on its spot. */
	setDriving(on) {
		if (on === this.driving) return;
		this.driving = on;
		if (on && !this.course) this.course = new TestCourse(this.pad.top, this.pad.size);
		if (!on) for (const id in this.piece.inputs) this.piece.setInputTargetState(id, 0);
		this.course.setOn(on);
		this.instance.placeAt(this.start, 0);
		this.instance.setActive(on);
		document.body.classList.toggle('ch-driving', on); // shows the piece's stick and buttons
	}

	/** Every frame while driving, after the physics. */
	update(now) {
		for (const id in this.piece.ui) this.piece.ui[id].call.update();
		this.course.updateMeshes();
		const { body } = this.instance;
		if (this.instance.obj3d.position.y < this.pad.top - FALL_LIMIT) this.instance.placeAt(this.start, 0);
		if (this.settings.showPhysics) body.drawDebug();
		if (now - this.infoAt < 100) return;
		this.infoAt = now;
		const { ground } = body;
		const slope = Math.acos(Math.min(1, ground.normal.y)) * 180 / Math.PI;
		const state = ground.contact ? `on the ground, slope ${slope.toFixed(0)}°` : ground.steep ? `sliding, slope ${slope.toFixed(0)}°` : 'in the air';
		this.info.textContent = `${body.getGroundSpeed().toFixed(1)} m/s · ${state} · height ${(this.instance.obj3d.position.y - this.pad.top).toFixed(2)} m`;
	}
}

export { ControlsPanel };
