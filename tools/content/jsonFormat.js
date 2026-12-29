// Compact, readable JSON for generated content and schema files: objects and arrays break across lines,
// but anything that fits on one line within MAX_INLINE characters stays on one line, like the hand-written
// content ({"id": "ENGINE_A", "pos": [20, -1.8, -4.75], "rot": [3.142, 0, 0]}).

const MAX_INLINE = 100;

function inline(value) {
	if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
	if (value && typeof value === 'object') {
		const parts = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
		return parts.length ? `{${parts.join(', ')}}` : '{}';
	}
	if (Object.is(value, -0)) return '-0'; // JSON.stringify(-0) is "0"; keep -0.0 from hand-written files
	return JSON.stringify(value);
}

function format(value, indent, keyWidth) {
	const one = inline(value);
	if (indent.length + keyWidth + one.length <= MAX_INLINE || !value || typeof value !== 'object') return one;
	const next = indent + '  ';
	if (Array.isArray(value)) {
		if (value.length === 0) return '[]';
		return `[\n${value.map((v) => next + format(v, next, 0)).join(',\n')}\n${indent}]`;
	}
	const entries = Object.entries(value);
	if (entries.length === 0) return '{}';
	return `{\n${entries.map(([k, v]) => {
		const key = `${JSON.stringify(k)}: `;
		return next + key + format(v, next, key.length);
	}).join(',\n')}\n${indent}}`;
}

/** Format a value as JSON text ending with a newline. */
export function formatJson(value) {
	return format(value, '', 0) + '\n';
}
