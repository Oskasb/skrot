// The vehicle's own on-screen controls (its piece's ui list: sticks, levers, buttons), opened in the tool as in the
// game. As in the character tool (tools/characters/controlsPanel.js):
//   - each control's HTML is checked first; only servable ones are opened (a widget without its elements would stop
//     the tool's loop)
//   - opening is calling the control's update() every frame (PieceInput opens its widget on the first one); hiding
//     stops the updates and hides the iframes with CSS (only .vh-shown ones are seen, vehicles.css), as the client
//     keeps them
//   - while shown the controls set the piece's inputs every frame, so the input sliders are disabled

import { widgetAnchorSides } from '../../client/js/application/ui/dom/DomUtils.js';
import { checkOpened, checkTemplate } from '../characters/controlsCheck.js';

const UI_LOAD_SECONDS = 5;

class VehicleControls {
	/**
	 * @param {HTMLElement} status where problems and progress are shown
	 * @param {() => void} centerInputs puts every input back to its rest value (the sliders' Center controls)
	 * @param {string} hint shown with the controls
	 */
	constructor(status, centerInputs, hint) {
		this.hint = hint;
		this.status = status;
		this.centerInputs = centerInputs;
		this.piece = null;
		this.shown = false;
		this.controls = {}; // per control: { state: 'checking' | 'loading' | 'ok' | 'failed', text, servable }
		this.opened = 0;
		// Space fires and W A S D drive: they must not press the sidebar button or checkbox that was clicked last.
		document.addEventListener('click', (e) => {
			const pressed = e.target.closest('button, input[type=checkbox]');
			if (pressed && this.shown) pressed.blur();
		});
	}

	async attach(piece) {
		this.piece = piece;
		this.controls = {};
		for (const id in piece.ui) this.controls[id] = { state: 'checking', text: '', servable: false };
		this.show();
		await Promise.all(Object.entries(piece.ui).map(async ([id, input]) => {
			const problem = await checkTemplate(input.config);
			if (this.piece !== piece) return; // another one meanwhile
			this.controls[id] = problem ? { state: 'failed', text: problem, servable: false } : { state: 'loading', text: '', servable: true };
		}));
		if (this.piece !== piece) return;
		this.opened = performance.now();
		this.show();
	}

	setShown(on) {
		if (this.shown === on) return;
		this.shown = on;
		this.opened = performance.now();
		if (!on) this.markFrames();
		if (!on) this.centerInputs();
		this.show();
	}

	/** Shows or hides the controls that are open. */
	markFrames() {
		if (!this.piece) return;
		for (const id in this.piece.ui) {
			const frame = this.piece.ui[id].call.getFrame();
			if (!frame) continue;
			if (!frame.classList.contains('vh-placed')) this.clearTool(frame, this.piece.ui[id].config.layout);
			frame.classList.toggle('vh-shown', this.shown);
		}
	}

	/** Moves a control that is placed from the edges of the window clear of the toolbar and the sidebar (vehicles.css). */
	clearTool(frame, layout) {
		frame.classList.add('vh-placed');
		if (!layout) { // placed by vehicles.css, beside the sidebar
			frame.classList.toggle('vh-top', frame.getBoundingClientRect().top < window.innerHeight / 3);
			return;
		}
		const { vertical, horizontal } = widgetAnchorSides(layout.anchor);
		frame.classList.toggle('vh-top', vertical === 'top');
		if (horizontal !== 'right') frame.classList.add(horizontal === 'left' ? 'vh-left' : 'vh-middle');
	}

	/** Every frame, after the physics. */
	update(now) {
		if (!this.shown || !this.piece) return;
		for (const id in this.controls) if (this.controls[id].servable) this.piece.ui[id].call.update();
		this.markFrames();
		const late = now - this.opened > UI_LOAD_SECONDS * 1000;
		let changed = false;
		for (const [id, control] of Object.entries(this.controls)) {
			if (control.state !== 'loading') continue;
			const problem = checkOpened(this.piece.ui[id], this.piece.ui[id].config);
			if (!problem) control.state = 'ok';
			else if (!problem.loading || late) Object.assign(control, { state: 'failed', text: problem.text });
			else continue;
			changed = true;
		}
		if (changed) this.show();
	}

	show() {
		const entries = Object.entries(this.controls);
		if (!this.piece) return;
		if (!entries.length) {
			this.status.textContent = this.shown ? 'This vehicle has no on-screen controls.' : '';
			return;
		}
		const failed = entries.filter(([, c]) => c.state === 'failed');
		const waiting = entries.filter(([, c]) => c.state === 'checking' || c.state === 'loading').length;
		const lines = [];
		if (this.shown) {
			if (waiting) lines.push(`Opening ${entries.length - failed.length - waiting ? 'the rest of ' : ''}the controls…`);
			else if (!failed.length && this.hint) lines.push(`${entries.length} controls. ${this.hint}`);
		}
		for (const [id, c] of failed) lines.push(`${id}: ${c.text}`);
		this.status.textContent = lines.join('\n');
	}
}

export { VehicleControls };
