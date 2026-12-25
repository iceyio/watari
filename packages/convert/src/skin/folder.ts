import { TooLarge, type Source } from '../archive.ts';
import { extensionOf, safePath } from '../paths.ts';
import { InputError, type ReportItem } from '../types.ts';
import { checkSize, imageSize } from './image.ts';
import type { Art } from './model.ts';

const IMAGE_BYTES = 64 * 1024 * 1024;
const TEXT_BYTES = 1024 * 1024;
/** Longer animations are cut. */
export const MOST_FRAMES = 240;

/** Collects the lines of the report, each once. */
export class Report {
	readonly items: ReportItem[] = [];
	#said = new Set<string>();

	add(level: ReportItem['level'], what: string, why: string, keys: number | null = null): void {
		const key = `${what}\0${why}\0${keys}`;
		if (this.#said.has(key)) return;
		this.#said.add(key);
		this.items.push({ level, what, why, chart: keys });
	}
}

/** The files of a skin by path, whatever the case, and which of them were used. */
export class Folder {
	#files = new Map<string, Source>();
	#used = new Set<string>();
	#arts = new Map<string, Promise<Art | null>>();
	#texts = new Map<string, Promise<string | undefined>>();
	#report: Report;

	constructor(sources: Source[], root: string, report: Report) {
		const start = root === '' ? '' : `${root.toLowerCase()}/`;
		for (const source of sources) {
			const path = source.path.toLowerCase();
			if (path.startsWith(start)) this.#files.set(path.slice(start.length), source);
		}
		this.#report = report;
	}

	has(path: string): boolean {
		return this.#files.has(path.toLowerCase());
	}

	paths(): string[] {
		return [...this.#files.keys()];
	}

	unused(): string[] {
		return this.paths().filter((path) => !this.#used.has(path));
	}

	/** The file, unpacked. Null if it is missing, or damaged, which the report then says. */
	async file(path: string, limit = IMAGE_BYTES): Promise<Blob | null> {
		const safe = safePath(path)?.toLowerCase();
		const source = safe === undefined ? undefined : this.#files.get(safe);
		if (safe === undefined || !source) return null;
		this.#used.add(safe);
		try {
			return await source.read(limit);
		} catch (error) {
			// Without the rest of its pictures it would be another skin.
			if (!(error instanceof InputError) || error instanceof TooLarge) throw error;
			this.#report.add('dropped', source.path, error.message);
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

	/** Marks a file as dealt with without reading it. */
	use(path: string): void {
		this.#used.add(path.toLowerCase());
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
			this.#report.add('dropped', full, error.message);
			return null;
		}
		const { width, height, png } = size;
		// Only PNG files can be copied, others are repainted as PNG.
		return { name: full, width, height, file, density, ...(png ? {} : { crop: { x: 0, y: 0 } }) };
	}
}

/** Says what is left over, by folder or first word, so that nothing disappears without a word. */
export function reportUnused(folder: Folder, report: Report, reasons: [RegExp, string, string][]) {
	const groups = new Map<string, { why: string; paths: string[] }>();
	for (const path of folder.unused()) {
		if (/(^|\/)(thumbs\.db|desktop\.ini|\.ds_store)$/.test(path)) continue;
		const [, what, why] = reasons.find(([pattern]) => pattern.test(path)) ?? [
			null,
			['png', 'jpg', 'jpeg'].includes(extensionOf(path)) ? 'Other images' : 'Other files',
			'Nothing in the other game stands for them.'
		];
		const group = groups.get(what) ?? { why, paths: [] };
		group.paths.push(path);
		groups.set(what, group);
	}
	for (const [what, { why, paths }] of groups) {
		const named = paths.slice(0, 3).join(', ');
		const more = paths.length > 3 ? ` and ${paths.length - 3} more` : '';
		report.add('dropped', what, `${why} (${named}${more})`);
	}
}
