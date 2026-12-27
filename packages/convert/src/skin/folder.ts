import { TooLarge, type Source } from '../archive.ts';
import { safePath } from '../paths.ts';
import { InputError } from '../types.ts';
import { checkSize, imageSize } from './image.ts';
import type { Art } from './model.ts';

const IMAGE_BYTES = 64 * 1024 * 1024;
const TEXT_BYTES = 1024 * 1024;
const HEADER_BYTES = 64 * 1024;
/** Longer animations are cut. */
export const MOST_FRAMES = 240;

/** All files of the input, sorted so that those of one skin are found without going over the others. */
export class Files {
	#sorted: { path: string; at: number; source: Source }[];

	constructor(sources: Source[]) {
		this.#sorted = sources
			.map((source, at) => ({ path: source.path.toLowerCase(), at, source }))
			.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	}

	*#under(start: string) {
		let [low, high] = [0, this.#sorted.length];
		while (low < high) {
			const middle = (low + high) >> 1;
			if ((this.#sorted[middle]?.path ?? '') < start) low = middle + 1;
			else high = middle;
		}
		for (let file = this.#sorted[low]; file?.path.startsWith(start); file = this.#sorted[++low])
			yield file;
	}

	/** What is in a folder, by its path from there in lower case, in the order of the input. */
	in(root: string): [path: string, source: Source][] {
		const start = startOf(root);
		return [...this.#under(start)]
			.sort((a, b) => a.at - b.at)
			.map(({ path, source }) => [path.slice(start.length), source]);
	}

	/** Whether a folder has a file whose path from there, in lower case, is like this. */
	has(root: string, like: RegExp): boolean {
		const start = startOf(root);
		for (const { path } of this.#under(start)) if (like.test(path.slice(start.length))) return true;
		return false;
	}
}

const startOf = (root: string): string => (root === '' ? '' : `${root.toLowerCase()}/`);

/** The files of a skin by path, whatever the case. */
export class Folder {
	#files: Map<string, Source>;
	#paths: string[] | undefined;
	#arts = new Map<string, Promise<Art | null>>();
	#texts = new Map<string, Promise<string | undefined>>();

	constructor(input: Files, root: string) {
		this.#files = new Map(input.in(root));
	}

	has(path: string): boolean {
		const safe = safePath(path)?.toLowerCase();
		return safe !== undefined && this.#files.has(safe);
	}

	paths(): readonly string[] {
		return (this.#paths ??= [...this.#files.keys()]);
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
	text(path: string, limit = TEXT_BYTES): Promise<string | undefined> {
		const safe = safePath(path)?.toLowerCase();
		if (safe === undefined) return Promise.resolve(undefined);
		const key = `${limit}:${safe}`;
		const known = this.#texts.get(key) ?? this.file(safe, limit).then((file) => file?.text());
		this.#texts.set(key, known);
		return known;
	}

	/** The picture at a path that includes the extension. The same path gives the same object. */
	art(path: string, density = 1): Promise<Art | null> {
		const safe = safePath(path)?.toLowerCase();
		if (safe === undefined) return Promise.resolve(null);
		const known = this.#arts.get(safe) ?? this.#read(safe, density);
		this.#arts.set(safe, known);
		return known;
	}

	async #read(path: string, density: number): Promise<Art | null> {
		const full = this.#files.get(path)?.path ?? path;
		const file = await this.file(path);
		if (!file) return null;
		const head = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
		const size =
			imageSize(head) ??
			(file.size > head.length && head[0] === 0xff && head[1] === 0xd8
				? imageSize(new Uint8Array(await file.arrayBuffer()))
				: null);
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
