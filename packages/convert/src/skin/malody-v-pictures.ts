/** The pictures of a skin for Malody V. Names come from the skin, so there is a limit on how many are tried. */
import { extensionOf, safePath } from '../paths.ts';
import { MOST_FRAMES, type Folder } from './folder.ts';
import type { Picture } from './malody-v-modules.ts';
import type { Art, Strip } from './model.ts';

/** Frames that are looked for in the whole skin. The samples need fewer than 100. */
const MOST_LOOKUPS = 20_000;

export const frameOf = (file: string, base: string, n: number) =>
	`${base}${n}.${extensionOf(file) || 'png'}`;

export class Pictures {
	#folder: Folder;
	/** What was found for a picture, so that many modules with the same one cost nothing. */
	#strips = new Map<string, Strip | null>();
	#lookups = 0;

	constructor(folder: Folder) {
		this.#folder = folder;
	}

	/** The picture in a file, null if there is none. */
	async art(file: string): Promise<Art | null> {
		const path = safePath(file);
		return path !== null && this.#folder.has(path) ? this.#folder.art(path) : null;
	}

	/** The frames of a picture, or the picture itself. */
	async strip({ file, base, start, count, fps }: Picture): Promise<Strip | null> {
		if (file === '' && base === '') return null;
		const moving = base !== '' && (count > 1 || file === '');
		const last = moving ? Math.min(MOST_FRAMES, Math.max(1, count)) : 1;
		const key = JSON.stringify([file, base, start, last, fps]);
		const known = this.#strips.get(key);
		if (known !== undefined) return known;
		this.#lookups += last;
		if (this.#lookups > MOST_LOOKUPS) return null;
		const frames: Art[] = [];
		for (let i = 0; i < last; i++) {
			const name = moving ? frameOf(file, base, start + i) : file;
			const art = await this.art(name);
			if (art) frames.push(art);
		}
		const [first, ...rest] = frames;
		// Without a time of its own a frame stays as long as in most animations.
		const ms = Math.max(1, 1000 / (fps > 0 ? fps : 60));
		const strip: Strip | null = first ? { frames: [first, ...rest], ms } : null;
		this.#strips.set(key, strip);
		return strip;
	}
}
