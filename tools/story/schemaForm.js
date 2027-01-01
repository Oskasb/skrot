// A form for a content document, made from its JSON schema: every field it can have, with the schema's own description as
// tooltip. Lists have add, move and remove; fields that may be left out can be added and taken away.
//
//   renderForm(parent, { schema, data, options, onChange, onRename, open })
//     options(key, node, path)     choices for a text field: [{value, label}], or null for free text
//     onChange()                   after each edit (the data is edited in place)
//     onRename(path, from, to)     after an id was given another value
//     open                         Set of the paths of the parts that are unfolded; kept between renders

const LONG = /^(logline|premise|goal|stakes|tone|description|summary|player_goal|feedback|appearance|voice|when|text|objective|hint|intent)$/;
const HEADINGS = ['title', 'label', 'name', 'subject', 'id', 'type', 'when', 'target', 'look_at'];

const words = (key) => (key[0].toUpperCase() + key.slice(1)).replace(/_/g, ' ');

function element(parent, type, className, text) {
	const el = document.createElement(type);
	if (className) el.className = className;
	if (text !== undefined) el.textContent = text;
	if (parent) parent.appendChild(el);
	return el;
}

function button(parent, text, title, onClick, className = '') {
	const el = element(parent, 'button', className, text);
	el.type = 'button';
	el.title = title;
	el.setAttribute('aria-label', title);
	el.addEventListener('click', (e) => { e.preventDefault(); onClick(); });
	return el;
}

function renderForm(parent, form) {
	const { schema, data, options, onChange, onRename, open } = form;
	const resolve = (node) => node.$ref?.startsWith('#/$defs/') ? { ...schema.$defs[node.$ref.slice(8)], ...(node.description ? { description: node.description } : {}) } : node;

	function emptyValue(raw, key, path) {
		const node = resolve(raw);
		if (node.enum) return node.enum[0];
		if (node.type === 'object') {
			const value = {};
			for (const name of node.required || []) value[name] = emptyValue(node.properties[name], name, [...path, name]);
			return value;
		}
		if (node.type === 'array') return Array.from({ length: node.minItems || 0 }, () => emptyValue(node.items, key, path));
		if (node.type === 'number') return node.exclusiveMinimum !== undefined ? node.exclusiveMinimum + 1 : 0;
		const choices = options(key, node, path);
		return choices?.length ? choices[0].value : node.pattern ? 'new' : '';
	}

	function render() {
		parent.replaceChildren();
		objectFields(parent, resolve(schema.properties.data), data, []);
	}
	const changed = (again) => { onChange(); if (again) render(); };

	function objectFields(box, node, value, path) {
		const missing = [];
		for (const [key, raw] of Object.entries(node.properties)) {
			if (!path.length && key === 'id') continue; // the document's own: its file name
			const needed = (node.required || []).includes(key);
			if (value[key] === undefined) { missing.push([key, raw]); continue; }
			field(box, key, resolve(raw), value, key, [...path, key], needed ? null : () => { delete value[key]; changed(true); });
		}
		if (!missing.length) return;
		const row = element(box, 'div', 'sf-missing');
		for (const [key, raw] of missing) {
			button(row, '+ ' + words(key), resolve(raw).description || 'Add ' + words(key), () => {
				value[key] = emptyValue(raw, key, [...path, key]);
				open.add([...path, key].join('/'));
				changed(true);
			}, 'sf-add');
		}
	}

	/** One field: owner[slot], called key. onRemove: may be left out. */
	function field(box, key, node, owner, slot, path, onRemove) {
		const plain = node.type === 'string' || node.type === 'number' || (node.type === 'array' && resolve(node.items).type === 'number');
		if (plain) {
			const row = element(box, 'div', 'sf-row');
			const label = element(row, 'label', 'sf-label', words(key));
			label.title = node.description || '';
			input(element(row, 'div', 'sf-input'), label, key, node, owner, slot, path);
			if (onRemove) button(row, '×', 'Leave out ' + words(key), onRemove, 'sf-remove');
			return;
		}
		const isList = node.type === 'array';
		const fold = foldout(box, words(key) + (isList ? ` (${owner[slot].length})` : ''), path, node.description, onRemove && { title: 'Leave out ' + words(key), onRemove });
		if (isList) list(fold, key, node, owner[slot], path);
		else if (node.properties) objectFields(fold, node, owner[slot], path);
		else numberMap(fold, owner[slot]);
	}

	function foldout(box, title, path, description, remove) {
		const id = path.join('/');
		const details = element(box, 'details', 'sf-fold');
		details.open = open.has(id);
		details.dataset.path = id;
		details.addEventListener('toggle', () => details.open ? open.add(id) : open.delete(id));
		const head = element(details, 'summary', '', title);
		if (description) head.title = description;
		if (remove) button(head, '×', remove.title, remove.onRemove, 'sf-remove');
		return element(details, 'div', 'sf-fold-body');
	}

	function list(box, key, node, items, path) {
		const itemNode = resolve(node.items);
		items.forEach((item, i) => {
			const itemPath = [...path, i];
			const move = (by) => { items.splice(i + by, 0, items.splice(i, 1)[0]); changed(true); };
			const tools = (row) => {
				if (i > 0) button(row, '↑', 'Move up', () => move(-1), 'sf-tool');
				if (i < items.length - 1) button(row, '↓', 'Move down', () => move(1), 'sf-tool');
				if (items.length > (node.minItems || 0)) button(row, '×', 'Remove', () => { items.splice(i, 1); changed(true); }, 'sf-remove');
			};
			if (itemNode.type === 'object') {
				const body = foldout(box, heading(item) || String(i + 1), itemPath, null, null);
				tools(body.parentElement.querySelector('summary'));
				objectFields(body, itemNode, item, itemPath);
			} else {
				const row = element(box, 'div', 'sf-row sf-item');
				const label = element(row, 'span', 'sf-number', String(i + 1));
				input(element(row, 'div', 'sf-input'), label, key, itemNode, items, i, itemPath);
				tools(row);
			}
		});
		button(box, '+ Add', 'Add to ' + words(key), () => {
			items.push(emptyValue(node.items, key, [...path, items.length]));
			open.add([...path, items.length - 1].join('/'));
			changed(true);
		}, 'sf-add');
	}

	function heading(item) {
		const parts = HEADINGS.filter((key) => typeof item[key] === 'string' && item[key]).slice(0, 2).map((key) => item[key]);
		if (item.goto) parts.push('→ ' + item.goto);
		if (item.beat && item.when) parts.push('→ ' + item.beat);
		else if (!parts.length && item.text) parts.push(item.text);
		return [...new Set(parts)].join(' · ');
	}

	function input(box, label, key, node, owner, slot, path) {
		const name = words(key);
		const tie = (el) => {
			el.title = node.description || '';
			el.setAttribute('aria-label', name);
			label.addEventListener('click', () => el.focus());
			return el;
		};
		if (node.type === 'array') {
			owner[slot].forEach((number, i) => numberInput(box, number, (v) => { owner[slot][i] = v; changed(); }, `${name} ${i + 1}`, node.description));
			return;
		}
		if (node.type === 'number') {
			tie(numberInput(box, owner[slot], (v) => { owner[slot] = v; changed(); }, name, node.description));
			return;
		}
		const choices = node.enum ? node.enum.map((value) => ({ value, label: value })) : options(key, node, path);
		if (choices) {
			const select = tie(element(box, 'select'));
			if (!choices.some(({ value }) => value === owner[slot])) choices.unshift({ value: owner[slot], label: `${owner[slot] || '(nothing)'}: not found` });
			for (const { value, label: text } of choices) {
				const option = element(select, 'option', '', text);
				option.value = value;
				option.selected = value === owner[slot];
			}
			select.addEventListener('change', () => { owner[slot] = select.value; changed(true); });
			return;
		}
		if (LONG.test(key)) {
			const area = tie(element(box, 'textarea'));
			area.value = owner[slot];
			area.rows = Math.max(1, Math.ceil(owner[slot].length / 75));
			area.addEventListener('input', () => { owner[slot] = area.value; changed(); });
			return;
		}
		const text = tie(element(box, 'input'));
		text.type = 'text';
		text.value = owner[slot];
		// An id is taken over when it is complete: others follow it.
		text.addEventListener(key === 'id' ? 'change' : 'input', () => {
			const from = owner[slot];
			if (node.pattern && !new RegExp(node.pattern).test(text.value)) {
				text.setCustomValidity('Only small letters, digits and _');
				text.reportValidity();
				text.value = from;
				return;
			}
			text.setCustomValidity('');
			owner[slot] = text.value;
			if (key === 'id') onRename(path, from, text.value);
			changed(key === 'id');
		});
	}

	function numberInput(box, value, set, name, title) {
		const el = element(box, 'input');
		el.type = 'number';
		el.step = 'any';
		el.value = value;
		el.title = title || '';
		el.setAttribute('aria-label', name);
		el.addEventListener('input', () => { if (Number.isFinite(el.valueAsNumber)) set(el.valueAsNumber); });
		return el;
	}

	/** Numbers by name, e.g. inputs of a vehicle. */
	function numberMap(box, map) {
		for (const key of Object.keys(map)) {
			const row = element(box, 'div', 'sf-row');
			element(row, 'span', 'sf-label', key);
			numberInput(element(row, 'div', 'sf-input'), map[key], (v) => { map[key] = v; changed(); }, key);
			button(row, '×', 'Remove ' + key, () => { delete map[key]; changed(true); }, 'sf-remove');
		}
		const row = element(box, 'div', 'sf-row');
		const name = element(element(row, 'div', 'sf-input'), 'input');
		name.type = 'text';
		name.placeholder = 'INPUT_…';
		name.setAttribute('aria-label', 'Name to add');
		button(row, '+ Add', 'Add a value with this name', () => { if (name.value && !(name.value in map)) { map[name.value] = 0; changed(true); } }, 'sf-add');
	}

	render();
}

export { renderForm, element, button };
