// Details of a widget in the UI design tool: the elements inside its page and their styling.
//
// The element tree is read from the widget's live page (so elements its code makes, like row buttons, are there too).
// Picking an element outlines it in the widget and lists the CSS properties the schema allows
// (game:PieceUi $defs.style: one source for the game's data, the tool and the server's validation), grouped by their
// $comment (layout, box, text), each with the element's current value as its hint. A property the widget's code sets
// inline on the element (lever marks, stick knobs: it moves them) is locked, as a style would freeze it.
//
// Styles are kept per piece as selector -> {property: value}; the tool saves them on the widget's PieceUi entry and
// applyWidgetStyles injects them into the page (here live, in the game when the widget opens).

const SCHEMA_URL = '/data/schemas/game/PieceUi.schema.json';
const COLOR_PROPS = new Set(['color', 'background-color', 'border-color']);
const GROUP_TITLES = { layout: 'Layout', box: 'Box', text: 'Text' };

/** The styleable properties: [{name, group}] in schema order. */
async function loadStyleProperties() {
	const schema = await (await fetch(SCHEMA_URL, { cache: 'no-store' })).json();
	const props = (schema.$defs && schema.$defs.style && schema.$defs.style.properties) || {};
	return Object.entries(props).map(([name, def]) => ({ name, group: ((def.$comment || '').match(/group:\s*(\w+)/) || [])[1] || 'other' }));
}

/** A selector that finds this element again in the widget's page: #id, [data-label], or a path from an id. */
function selectorFor(elem) {
	const win = elem.ownerDocument.defaultView;
	const esc = (s) => (win.CSS && win.CSS.escape ? win.CSS.escape(s) : s);
	if (elem.id) return `#${esc(elem.id)}`;
	const slot = elem.getAttribute('data-label');
	if (slot) return `[data-label="${slot}"]`;
	const parts = [];
	let node = elem;
	while (node && node.tagName !== 'BODY' && !node.id) {
		const tag = node.tagName.toLowerCase();
		const same = [...node.parentElement.children].filter((c) => c.tagName === node.tagName);
		parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
		node = node.parentElement;
	}
	const root = node && node.id ? `#${esc(node.id)}` : 'body';
	return [root, ...parts].join(' > ');
}

function describe(elem) {
	let text = elem.tagName.toLowerCase();
	if (elem.id) text += `#${elem.id}`;
	const cls = [...elem.classList].filter((c) => !c.startsWith('ud-')).slice(0, 2);
	if (cls.length) text += '.' + cls.join('.');
	const own = [...elem.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
	if (own) text += `  "${own.length > 18 ? own.slice(0, 18) + '…' : own}"`;
	return text;
}

class DetailsEditor {
	/**
	 * @param {HTMLElement} root  where the panel is built
	 * @param {object} host  {getStyles(): object, setStyles(styles): void} for the widget being detailed
	 */
	constructor(root, host) {
		this.root = root;
		this.host = host;
		this.props = [];
		this.frame = null;
		this.selector = null;
		this.ready = loadStyleProperties().then((p) => { this.props = p; }).catch((e) => {
			this.root.textContent = `Could not read the style properties from the schema: ${e.message}`;
		});
	}

	get doc() { return this.frame && this.frame.contentDocument; }

	async open(frame) {
		await this.ready;
		this.outline(null); // off the previous widget
		this.frame = frame;
		this.selector = null;
		this.build();
	}

	close() {
		this.outline(null);
		this.frame = null;
		this.selector = null;
		this.root.innerHTML = '';
	}

	/** Outlines the picked element in the widget (a style of the tool's own, never saved). */
	outline(selector) {
		const doc = this.doc;
		if (!doc || !doc.head) return;
		let sheet = doc.getElementById('ud-outline');
		if (!sheet) {
			sheet = doc.createElement('style');
			sheet.id = 'ud-outline';
			doc.head.appendChild(sheet);
		}
		sheet.textContent = selector ? `${selector} { outline: 2px solid #22d3ee !important; outline-offset: -1px !important; }` : '';
	}

	build() {
		const doc = this.doc;
		this.root.innerHTML = '';
		if (!doc || !doc.body) {
			this.root.innerHTML = '<div class="muted small">The widget has not opened yet.</div>';
			return;
		}
		const styles = this.host.getStyles();
		const tree = document.createElement('div');
		tree.className = 'ud-tree';
		const walk = (elem, depth) => {
			for (const child of elem.children) {
				if (['SCRIPT', 'STYLE', 'LINK'].includes(child.tagName)) continue;
				const selector = selectorFor(child);
				const row = document.createElement('button');
				row.className = 'ud-node';
				row.style.paddingLeft = (6 + depth * 12) + 'px';
				row.textContent = describe(child);
				row.title = selector;
				if (styles[selector]) row.classList.add('styled');
				if (selector === this.selector) row.classList.add('selected');
				row.addEventListener('click', () => this.pick(selector));
				tree.appendChild(row);
				walk(child, depth + 1);
			}
		};
		const bodyRow = document.createElement('button');
		bodyRow.className = 'ud-node';
		bodyRow.textContent = describe(doc.body);
		bodyRow.title = 'body';
		if (styles.body) bodyRow.classList.add('styled');
		if (this.selector === 'body') bodyRow.classList.add('selected');
		bodyRow.addEventListener('click', () => this.pick('body'));
		tree.appendChild(bodyRow);
		walk(doc.body, 1);
		this.root.appendChild(tree);

		const actions = document.createElement('div');
		actions.className = 'se-actions';
		const clearAll = document.createElement('button');
		clearAll.textContent = 'Clear all styling';
		clearAll.disabled = !Object.keys(styles).length;
		clearAll.addEventListener('click', () => {
			if (!confirm('Remove all of this widget\'s styling for this piece?')) return;
			this.host.setStyles({});
			this.build();
		});
		actions.appendChild(clearAll);
		this.root.appendChild(actions);

		this.propsRoot = document.createElement('div');
		this.root.appendChild(this.propsRoot);
		this.showProps();
	}

	pick(selector) {
		this.selector = selector;
		this.outline(selector);
		this.build();
	}

	showProps() {
		const root = this.propsRoot;
		root.innerHTML = '';
		const doc = this.doc;
		if (!this.selector || !doc) {
			root.innerHTML = '<div class="muted small">Pick an element to style it.</div>';
			return;
		}
		const elem = doc.querySelector(this.selector);
		if (!elem) {
			root.innerHTML = '<div class="muted small">That element is not in the widget now.</div>';
			return;
		}
		const computed = doc.defaultView.getComputedStyle(elem);
		const own = (this.host.getStyles()[this.selector]) || {};

		const head = document.createElement('div');
		head.className = 'ud-prop-head';
		head.innerHTML = '<code></code>';
		head.firstChild.textContent = this.selector;
		const reset = document.createElement('button');
		reset.textContent = 'Clear element';
		reset.disabled = !Object.keys(own).length;
		reset.addEventListener('click', () => this.setElementStyle(null));
		head.appendChild(reset);
		root.appendChild(head);

		const groups = {};
		for (const p of this.props) (groups[p.group] = groups[p.group] || []).push(p.name);
		for (const [group, names] of Object.entries(groups)) {
			const box = document.createElement('details');
			box.className = 'ud-props';
			box.open = group === 'text' || names.some((n) => own[n] !== undefined);
			box.innerHTML = '<summary></summary>';
			box.firstChild.textContent = (GROUP_TITLES[group] || group) + (names.some((n) => own[n] !== undefined) ? ' •' : '');
			for (const name of names) {
				const row = document.createElement('label');
				row.className = 'ud-prop';
				const locked = elem.style.getPropertyValue(name) !== '' && own[name] === undefined;
				row.innerHTML = '<span></span><input type="text">';
				row.firstChild.textContent = name;
				const input = row.querySelector('input');
				input.value = own[name] ?? '';
				input.placeholder = computed.getPropertyValue(name);
				if (locked) {
					input.disabled = true;
					input.title = 'The widget\'s code sets this on the element (it moves or animates it): a style would freeze it.';
					row.classList.add('locked');
				}
				input.addEventListener('input', () => this.setProp(name, input.value));
				if (COLOR_PROPS.has(name) && !locked) {
					const pick = document.createElement('input');
					pick.type = 'color';
					pick.value = toHex(own[name] || computed.getPropertyValue(name));
					pick.addEventListener('input', () => { input.value = pick.value; this.setProp(name, pick.value); });
					row.appendChild(pick);
				}
				box.appendChild(row);
			}
			root.appendChild(box);
		}
	}

	setProp(name, value) {
		const own = { ...((this.host.getStyles()[this.selector]) || {}) };
		if (value.trim() === '') delete own[name];
		else own[name] = value.trim();
		this.setElementStyle(own);
	}

	setElementStyle(own) {
		const styles = { ...this.host.getStyles() };
		if (own && Object.keys(own).length) styles[this.selector] = own;
		else delete styles[this.selector];
		this.host.setStyles(styles);
		if (!own) this.build();
		else this.markTree();
	}

	/** Marks the styled elements in the tree without rebuilding it (the focused field keeps its focus). */
	markTree() {
		const styles = this.host.getStyles();
		for (const row of this.root.querySelectorAll('.ud-node')) row.classList.toggle('styled', !!styles[row.title]);
	}
}

/** #rrggbb for a color input from a computed rgb()/rgba() or hex value. */
function toHex(value) {
	const v = String(value || '').trim();
	if (/^#[0-9a-f]{6}$/i.test(v)) return v;
	const m = v.match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/);
	if (!m) return '#ffffff';
	return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
}

export { DetailsEditor, selectorFor };
