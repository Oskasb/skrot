// Checks that a piece's on-screen controls (stick, buttons) really load, and says what is wrong when one does not:
//
//   checkTemplate()   before a control is opened: does the server have its HTML, with the elements its widget needs
//   checkOpened()     once it is open: did it finish loading, and is it placed on screen
//   uncovered()       inputs of the piece that no control drives

// The elements each widget looks up in its HTML (client/js/application/ui/dom/ui).
const NEEDED = {
	DomThumbstick: ['stick_input', 'stick_sampler', 'stick_state'],
	DomControlButton: ['input', 'sampler_surface'],
};

/** Problem with the control's HTML on the server, or null. */
async function checkTemplate(config) {
	const url = `../html/ui/${config.html}.html`; // as HtmlElement loads it
	try {
		const response = await fetch(url, { cache: 'no-store' });
		if (response.ok) {
			const page = new DOMParser().parseFromString(await response.text(), 'text/html');
			const missing = (NEEDED[config.ui] || []).filter((id) => !page.getElementById(id));
			return missing.length ? `ui/${config.html}.html has no element ${missing.join(', ')}, which ${config.ui} needs.` : null;
		}
		if (response.status === 404) return `The server has no ui/${config.html}.html. If the file is in skrot/html/ui, restart the server and reload this page.`;
		return `The server answered ${response.status} for ui/${config.html}.html.`;
	} catch {
		return 'The server does not answer.';
	}
}

/** Problem with an opened control, or null when it works. 'loading' problems can still go away. */
function checkOpened(input, config) {
	const frame = document.querySelector(`iframe.${config.class}`);
	if (!frame || !input.call.isReady()) return { loading: true, text: `ui/${config.html}.html did not finish loading.` };
	if (getComputedStyle(frame).position === 'static') return { text: `No style places iframe.${config.class}: add it to the tool's CSS (characters.css, vehicles.css).` };
	const box = frame.getBoundingClientRect();
	const inside = box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0
		&& box.right <= window.innerWidth && box.bottom <= window.innerHeight;
	if (!inside) return { loading: true, text: 'It is not fully on the screen: the window may be too small.' };
	return null;
}

/** Inputs of the piece that none of the controls (UiElement documents) sets. */
function uncovered(piece, configs) {
	const driven = new Set(configs.flatMap((config) => config.input_targets.map((t) => t.target)));
	return Object.keys(piece.inputs).filter((id) => !driven.has(id));
}

export { checkTemplate, checkOpened, uncovered };
