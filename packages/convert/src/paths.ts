/**
 * The path in a normal form, or null if it could point outside of its archive or hides something:
 * absolute paths, drive letters, `..`, control characters.
 */
export function safePath(path: string): string | null {
	const parts = path.replaceAll('\\', '/').split('/');
	if (parts[0] === '' || /^[a-z]:/i.test(path)) return null;
	const kept = parts.filter((part) => part !== '' && part !== '.');
	// eslint-disable-next-line no-control-regex
	if (kept.length === 0 || kept.some((part) => part === '..' || /[\0-\x1f\x7f]/.test(part)))
		return null;
	return kept.join('/');
}

export function folderOf(path: string): string {
	return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

export function nameOf(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1);
}

export function extensionOf(path: string): string {
	return /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
}

/** A name that every file system takes, and that stays inside its folder. */
export function safeName(name: string, fallback: string): string {
	const cleaned = name
		.normalize('NFC')
		// eslint-disable-next-line no-control-regex
		.replace(/[\0-\x1f\x7f<>:"/\\|?*]/g, '_')
		// Invisible characters that can turn the order of the letters around.
		.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
	// Windows drops dots and spaces at the end. 100 letters are at most 300 bytes: under every limit
	// for a name once the extension is added, so cut by bytes.
	const short = cut(cleaned, 180).replace(/^[. ]+|[. ]+$/g, '');
	if (short === '') return fallback;
	return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `_${short}` : short;
}

function cut(text: string, bytes: number): string {
	const encoder = new TextEncoder();
	let size = 0;
	let result = '';
	for (const letter of text) {
		size += encoder.encode(letter).length;
		if (size > bytes) break;
		result += letter;
	}
	return result;
}

/** Hands out names that differ even where case does not count. */
export class Names {
	#used = new Set<string>();

	/** A `folder` has no extension, whatever dots are in its name. */
	take(name: string, folder = false): string {
		const dot = folder ? 0 : name.lastIndexOf('.');
		const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
		let candidate = name;
		for (let n = 2; this.#used.has(candidate.toLowerCase()); n++)
			candidate = `${stem} (${n})${extension}`;
		this.#used.add(candidate.toLowerCase());
		return candidate;
	}
}
