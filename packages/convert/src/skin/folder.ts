import { TooLarge, type Source } from '../archive.ts';
import { safePath } from '../paths.ts';
import { InputError } from '../types.ts';
import { checkSize, imageSize } from './image.ts';
import type { Art } from './model.ts';

const IMAGE_BYTES = 64 * 1024 * 1024;
const TEXT_BYTES = 1024 * 1024;
/** Longer animations are cut. */
export const MOST_FRAMES = 240;

/** The files of a skin by path, whatever the case. */
export class Folder {
	#files = new Map<string, Source>();
	#arts = new Map<string, Promise<Art | null>>();
	#texts = new Map<string, Promise<string | undefined>>();

	constructor(sources: Source[], root: string) {
		const start = root === '' ? '' : `${root.toLowerCase()}/`;
		for (const source of sources) {
			const path = source.path.toLowerCase();
			if (path.startsWith(start)) this.#files.set(path.slice(start.length), source);
		}
	}

	has(path: string): boolean {
		return this.#files.has(path.toLowerCase());
	}

	paths(): string[] {
		return [...this.#files.keys()];
	}

	/** The file, unpacked. Null if it is missing or damaged. */
	async file(path: string, limit = IMAGE_BYTES): Promise<Blob | null> {
		const safe = safePath(path)?.toLowerCase();
		const source = safe === undefined ? undefined : this.#files.get(safe);
		if (safe === undefined || !source) return null;
		try {
			return await source.read(limit);
		} catch (error) {
			// Without the rest of its pictures it would be another skin.
			if (!(error instanceof InputError) || error instanceof TooLarge) throw error;
			return null;
		}
	}

	/** The text of a script or of settings. It is unpacked once, since many parts can ask for it. */
	text(path: string): Promise<string | undefined> {
		const key = path.toLowerCase();
		const known = this.#texts.get(key) ?? this.file(path, TEXT_BYTES).then((file) => file?.text());
		this.#texts.set(key, known);
		return known;
	}

	/** The picture at a path that includes the extension. The same path gives the same object. */
	art(path: string, density = 1): Promise<Art | null> {
		const key = path.toLowerCase();
		const known = this.#arts.get(key) ?? this.#read(path, density);
		this.#arts.set(key, known);
		return known;
	}

	async #read(path: string, density: number): Promise<Art | null> {
		const full = this.#files.get(safePath(path)?.toLowerCase() ?? '')?.path ?? path;
		const file = await this.file(path);
		if (!file) return null;
		const size = imageSize(new Uint8Array(await file.arrayBuffer()));
		try {
			if (!size) throw new InputError('This is not a PNG or JPEG picture.');
			checkSize(full, size.width, size.height);
		} catch (error) {
			if (!(error instanceof InputError)) throw error;
			return null;
		}
		const { width, height, png } = size;
		// Only PNG files can be copied, others are repainted as PNG.
		return { name: full, width, height, file, density, ...(png ? {} : { crop: { x: 0, y: 0 } }) };
	}
}
