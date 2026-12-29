// Minimal glob matcher for binding content files to schemas.
// Supports `**` (any number of path segments), `*` (within a segment) and `?`.
// Paths are always compared with forward slashes.

export function globToRegExp(glob) {
	let re = '';
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i];
		if (c === '*') {
			if (glob[i + 1] === '*') {
				// `**/` matches zero or more whole segments; a trailing `**` matches the rest.
				if (glob[i + 2] === '/') {
					re += '(?:.*/)?';
					i += 2;
				} else {
					re += '.*';
					i += 1;
				}
			} else {
				re += '[^/]*';
			}
		} else if (c === '?') {
			re += '[^/]';
		} else {
			re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
		}
	}
	return new RegExp(`^${re}$`);
}

export function matchesGlob(relPath, glob) {
	return globToRegExp(glob).test(relPath.replace(/\\/g, '/'));
}
