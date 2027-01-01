// The content hash of the files under data/: the first 16 characters of the base64url SHA-256. Text is hashed with \n line
// ends, so a checkout with \r\n has the same hashes. The client computes the same one (ContentStore.js) to check a
// file before it keeps it.

import { createHash } from 'node:crypto';

const HASH_LENGTH = 16;

const isHashedAsText = (file) => /\.json$/i.test(file);

function contentHash(bytes, asText) {
	const data = asText ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : bytes;
	return createHash('sha256').update(data).digest('base64url').slice(0, HASH_LENGTH);
}

export { contentHash, isHashedAsText };
