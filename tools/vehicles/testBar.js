// The toolbar across the top: try out what the loaded vehicle can do. It shows only what the vehicle has:
//
//   Take control   its on-screen controls and keys, with the vehicle released to the physics
//   Systems        gear, hook, brakes, blast shields, radars: on and off
//   Fire           its weapons, for as long as the button is held
//   Walk aboard    the pilot at the vehicle's places (walkAboard.js)
//
// While the vehicle's own controls are on the screen they set the inputs, so the buttons for these are off.

import { getFrame } from '../../client/js/application/utils/DataUtils.js';
import { ENUMS } from '../../client/js/application/ENUMS.js';
import { placesOf } from './walkAboard.js';

const SWITCHES = { INPUT_GEAR: 'Gear', INPUT_HOOK: 'Hook', INPUT_BRAKE: 'Brakes' };
const WEAPONS = { INPUT_CANNON: 'Guns', INPUT_MISSILE: 'Missile', INPUT_ROCKET: 'Rockets', INPUT_BOMB: 'Bomb' };
const SHIELDS = /^DYNAMIC_(SHIELD_\d+)$/;
const RADARS = 'DYNAMIC_RADARS';

const HINT = 'W A S D or the stick to walk, space to jump, drag to look around';

class TestBar {
	/**
	 * @param {HTMLElement} root
	 * @param {ControllablePiece} piece
	 * @param {WalkAboard} walk
	 * @param {object} tool
	 * @param {(id: string, value: number) => void} tool.setInput
	 * @param {() => boolean} tool.hasControl the vehicle's controls are shown and it is released
	 * @param {(on: boolean) => void} tool.takeControl
	 * @param {() => boolean} tool.controlsShown
	 * @param {() => void} tool.reset
	 */
	constructor(root, piece, walk, tool) {
		this.root = root;
		this.piece = piece;
		this.walk = walk;
		this.tool = tool;
		this.radars = false;
		this.inputButtons = []; // { id, button, held }
		this.places = [];
		this.build();
	}

	build() {
		const { root, piece, tool, walk } = this;
		root.replaceChildren();
		const vehicle = this.group('');
		this.control = null;
		if (Object.values(piece.ui).some(({ config }) => config.input_targets.length)) {
			this.control = this.button(vehicle, 'Take control', 'Show the vehicle\'s own controls and release it to the physics', () => tool.takeControl(!tool.hasControl()));
		}
		this.button(vehicle, 'Reset', 'Put the vehicle back at the start of its state', tool.reset);

		const systems = this.group('Systems');
		for (const [id, label] of Object.entries(SWITCHES)) {
			if (!piece.inputs[id]) continue;
			const button = this.button(systems, label, `${label} on and off`, () => tool.setInput(id, this.isOn(id) ? 0 : 1));
			this.inputButtons.push({ id, button });
		}
		const dynamics = Object.keys(piece.assetInstance.controlDynamics);
		const shields = dynamics.map((id) => SHIELDS.exec(id)?.[1]).filter(Boolean);
		if (shields.length) {
			const { status } = piece.assetInstance;
			const button = this.button(systems, 'Blast shields', 'Raise and lower the shields behind the catapults', () => {
				const up = !button.classList.contains('active');
				for (const key of shields) status.setStatusKey(key, up ? 1 : 0);
				this.press(button, up);
			});
		}
		if (dynamics.includes(RADARS)) {
			const button = this.button(systems, 'Radars', 'Turn the radar antennas', () => {
				this.radars = !this.radars;
				this.press(button, this.radars);
			});
		}

		const fire = this.group('Fire');
		for (const [id, label] of Object.entries(WEAPONS)) {
			if (piece.inputs[id]) this.inputButtons.push({ id, button: this.trigger(fire, label, id), held: true });
		}

		const places = placesOf(piece);
		if (places.length) {
			const aboard = this.group('Walk aboard');
			this.places = places.map(({ id, label }) => ({ id, button: this.button(aboard, label, `Put the pilot here: ${id}`, () => walk.goTo(id)) }));
			this.leave = this.button(aboard, 'Leave', 'Back to the view of the vehicle', () => walk.leave());
		}
		for (const group of [...root.children]) if (!group.querySelector('button')) group.remove();
		this.status = document.createElement('div');
		this.status.className = 'tb-status muted small';
		this.status.setAttribute('role', 'status');
		root.append(this.status);
		root.hidden = false;
		this.show();
	}

	group(title) {
		const box = document.createElement('div');
		box.className = 'tb-group';
		if (title) {
			box.setAttribute('role', 'group');
			box.setAttribute('aria-label', title);
			const name = document.createElement('span');
			name.className = 'muted';
			name.textContent = title;
			box.append(name);
		}
		this.root.append(box);
		return box;
	}

	button(box, label, title, onClick) {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = label;
		button.title = title;
		if (onClick) button.addEventListener('click', onClick);
		box.append(button);
		return button;
	}

	/** Fires while it is held, with the pointer or with space or enter. */
	trigger(box, label, id) {
		const button = this.button(box, label, 'Hold to fire');
		const set = (on) => {
			if (on === button.classList.contains('active')) return;
			this.press(button, on);
			this.tool.setInput(id, on ? 1 : 0);
		};
		button.addEventListener('pointerdown', (e) => {
			button.setPointerCapture(e.pointerId);
			set(true);
		});
		for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) button.addEventListener(type, () => set(false));
		button.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') set(true); });
		button.addEventListener('keyup', () => set(false));
		return button;
	}

	press(button, on) {
		button.classList.toggle('active', on);
		button.setAttribute('aria-pressed', on);
	}

	isOn(id) {
		return this.piece.inputs[id].state.targetValue > 0.5;
	}

	/** After something else than the bar's own buttons changed what it shows. */
	show() {
		const { walk, tool } = this;
		if (this.control) this.press(this.control, tool.hasControl());
		for (const { button } of this.inputButtons) button.disabled = tool.controlsShown();
		for (const { id, button } of this.places) this.press(button, walk.place === id);
		if (this.leave) this.leave.disabled = !walk.on;
		this.status.textContent = walk.note || (walk.on ? HINT : '');
	}

	/** Every frame: the switches follow the inputs, which the sliders and the vehicle's controls set as well. */
	update() {
		for (const { id, button, held } of this.inputButtons) {
			if (!held && this.isOn(id) !== button.classList.contains('active')) this.press(button, this.isOn(id));
		}
		if (this.radars) this.piece.assetInstance.status.setStatusKey(ENUMS.InstanceStatus.RADAR_SPIN, getFrame().gameTime);
	}
}

export { TestBar };
