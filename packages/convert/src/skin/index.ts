import { TooLarge, writeArchive, type OutputFile, type Source } from '../archive.ts';
import { readAudioFile } from '../audio.ts';
import { extensionOf, folderOf, nameOf, safeName } from '../paths.ts';
import {
	InputError,
	GONE,
	SKIN_KEYS,
	skinKeys,
	type Converted,
	type CustomHitSounds,
	type Game,
	type Look,
	type SkinInfo,
	type SkinRequest,
	type Skipped
} from '../types.ts';
import { SILENCE } from '../silence.ts';
import { Files, Folder } from './folder.ts';
import type { Layer, Painter } from './image.ts';
import { plain } from './ini.ts';
import {
	columnEdges,
	HIT_SOUNDS,
	meanWidth,
	OWN_SIZES,
	RANKS,
	resized,
	RHYTHMS,
	SIZE_LIMITS,
	stageWidth,
	tune,
	tuningOf,
	TUNABLE,
	TUNING_LIMITS,
	type Art,
	type Layout,
	type Placed,
	type Skin,
	type Sounds
} from './model.ts';
import { readEtterna } from './etterna-read.ts';
import { writeEtterna } from './etterna-write.ts';
import { malodyScripts, readMalody } from './malody-read.ts';
import { isMalodyV, readMalodyV } from './malody-v-read.ts';
import { isPercy, withHolds, type Holds, type Tops } from './holds.ts';
import { writeMalodyV } from './malody-v-write.ts';
import { writeMalody } from './malody-write.ts';
import { osuIni, readOsu, soundsOf } from './osu-read.ts';
import { writeOsu } from './osu-write.ts';
import { Output } from './output.ts';
import { quaverIni, readQuaver } from './quaver-read.ts';
import { stretchedBody, writeQuaver } from './quaver-write.ts';

/** The key counts that can be read. */
const KEYS = SKIN_KEYS.osu;
const EXTENSIONS = { osu: 'osk', quaver: 'qs', etterna: 'zip', malody: 'msz' } as const;

interface Entry {
	info: SkinInfo;
	skin: Skin;
	/** What is known of its long hold bodies. */
	tops: Tops;
}

/** The skins of the input. */
export class Skins {
	#painter: Painter & { check?(): Promise<void>; clear?(): void };
	#entries: Entry[] = [];
	#checked = false;

	constructor(painter: Painter) {
		this.#painter = painter;
	}

	/** Finds the skins in the files of one archive, or in everything that was dropped loose. */
	async find(sources: Source[], name: string, skipped: Skipped[]): Promise<SkinInfo[]> {
		const found: SkinInfo[] = [];
		const noteskins = new Map<string, { skin: Skin; root: string }>();
		const input = new Files(sources);
		for (const [root, game] of roots(sources, input)) {
			const label = root || name;
			try {
				if (game === 'etterna') {
					const skin = await readEtterna(input, root, this.#painter);
					if (typeof skin === 'string') {
						skipped.push({ name: label, reason: skin });
						continue;
					}
					// Etterna has a folder for each game type. The same name in both is one skin elsewhere.
					const key = root.toLowerCase().replace(/(^|\/)(dance|kb7)(\/[^/]*)$/, '$1$3');
					const twin = noteskins.get(key);
					if (twin && !twin.skin.layouts.some(({ keys }) => keys === skin.layouts[0]?.keys)) {
						twin.skin.layouts.push(...skin.layouts);
						twin.skin.layouts.sort((a, b) => a.keys - b.keys);
					} else noteskins.set(twin ? root : key, { skin, root });
					continue;
				}
				const folder = new Folder(input, root);
				if (game === 'malody') {
					const skin = await this.#malody(folder, label, skipped);
					if (skin) found.push(this.#add(skin, root, name));
					continue;
				}
				const sections = await quaverIni(folder);
				// The names of files are a guess, the sections are not: only osu! has [Mania].
				const quaver =
					[...sections.keys()].some((key) => /^\d+K$/.test(key)) ||
					(game === 'quaver' && !sections.has('MANIA'));
				const result = await (quaver ? this.#quaver(folder, sections) : this.#osu(folder));
				for (const keys of result.others)
					skipped.push({ name: `${label}: ${keys}K`, reason: 'Watari converts 1K to 10K.' });
				if (!result.skin) {
					if (result.others.length === 0)
						skipped.push({ name: label, reason: 'This skin has nothing for mania.' });
					continue;
				}
				found.push(this.#add(result.skin, root, name));
			} catch (error) {
				if (!(error instanceof TooLarge)) console.error(error);
				const reason =
					error instanceof TooLarge
						? error.message
						: 'Watari ran into a fault of its own with this skin.';
				skipped.push({ name: label, reason });
			}
		}
		this.#painter.clear?.();
		for (const { skin, root } of noteskins.values()) found.push(this.#add(skin, root, name));
		return found;
	}

	#add(skin: Skin, root: string, name: string): SkinInfo {
		skin.name ||= nameOf(root) || name.replace(/\.[^.]+$/, '');
		const info: SkinInfo = {
			id: this.#entries.length,
			game: skin.game,
			folder: root,
			name: skin.name,
			author: skin.author,
			layouts: skin.layouts.map((layout) => ({
				keys: layout.keys,
				tuning: tuningOf(layout)
			})),
			byRhythm: skin.layouts.some(({ columns }) => columns.some(({ note }) => note.length > 1)),
			hitSounds: HIT_SOUNDS.some((sound) => skin.sounds.has(sound)),
			soundSets: [...(skin.soundSets?.keys() ?? [])]
		};
		this.#entries.push({ info, skin, tops: new Map() });
		return info;
	}

	async #osu(folder: Folder): Promise<Found> {
		const ini = await osuIni(folder);
		// Without a section osu! uses its own layout with the images of the skin.
		const loose = folder.paths().some((path) => /^mania-(note|key)/.test(path));
		// They go for every key count then. The two that most maps have stand for them.
		const [first, ...rest] = KEYS.filter(
			(count) => ini.mania.has(count) || (loose && (count === 4 || count === 7))
		);
		const others = [...ini.mania.keys()].filter((count) => !KEYS.includes(count));
		if (!first) return { others };
		const skin = await readOsu(folder, ini, [first, ...rest]);
		return { skin, others };
	}

	async #quaver(folder: Folder, ini: Awaited<ReturnType<typeof quaverIni>>): Promise<Found> {
		const paths = folder.paths();
		// Shared pictures are for every key count that has none of its own, but not for these two.
		const shared = paths.some((path) => path.startsWith('sharedk/'));
		const has = (count: number) =>
			ini.has(`${count}K`) ||
			paths.some((path) => path.startsWith(`${count}k/`)) ||
			(shared && count !== 4 && count !== 7);
		const [first, ...rest] = KEYS.filter(has);
		if (!first) return { others: [] };
		const skin = await readQuaver(folder, ini, [first, ...rest]);
		return { skin, others: [] };
	}

	async #malody(folder: Folder, label: string, skipped: Skipped[]): Promise<Skin | null> {
		const counts = [...malodyScripts(folder).keys()];
		if (counts.length === 0 && isMalodyV(folder)) {
			const skin = await readMalodyV(folder);
			if (typeof skin !== 'string') return skin;
			skipped.push({ name: label, reason: skin });
			return null;
		}
		const [first, ...rest] = counts.filter((count) => KEYS.includes(count));
		for (const count of counts)
			if (!KEYS.includes(count))
				skipped.push({ name: `${label}: ${count}K`, reason: 'Watari converts 1K to 10K.' });
		if (counts.length === 0)
			skipped.push({
				name: label,
				reason:
					'This skin has no layout for the Key mode, which is a file such as script-key-4K.mui.'
			});
		if (!first) return null;
		const { skin, refused } = await readMalody(folder, [first, ...rest]);
		for (const { keys, reason } of refused) skipped.push({ name: `${label}: ${keys}K`, reason });
		return skin;
	}

	#entry(id: number): Entry {
		const entry = this.#entries[id];
		if (!entry) throw new InputError(GONE);
		return entry;
	}

	async #ready(): Promise<Painter> {
		if (!this.#checked) await this.#painter.check?.();
		this.#checked = true;
		return this.#painter;
	}

	/** Pictures and places of one key count, to draw on the page. */
	async look(id: number, keys: number, rhythm: number, holds: Holds = 'lazer'): Promise<Look> {
		const { skin, tops } = this.#entry(id);
		const layout = skin.layouts.find((layout) => layout.keys === keys);
		if (!layout) throw new InputError('The skin has no such key count.');
		const painter = await this.#ready();
		try {
			let percy = false;
			for (const each of skin.layouts) percy ||= await isPercy(each, painter, tops);
			const shown = await withHolds(layout, holds, painter, tops);
			return { ...(await lookAt(skin, shown, rhythm, painter)), percy };
		} finally {
			this.#painter.clear?.();
		}
	}

	async convert(request: SkinRequest): Promise<Converted> {
		const { files, finished, ...rest } = await this.write(request);
		const [only] = files;
		const single = finished && files.length === 1 && only?.data instanceof Blob;
		return { ...rest, file: single ? (only.data as Blob) : await writeArchive(files) };
	}

	info(id: number): SkinInfo {
		return this.#entry(id).info;
	}

	/**
	 * `file` is the name of the archive or noteskin folder, if it must differ from others. The files
	 * are those of one archive, or archives themselves if they are `finished`.
	 */
	async write(
		request: SkinRequest,
		file?: string
	): Promise<Omit<Converted, 'file'> & { files: OutputFile[]; finished: boolean }> {
		const { skin, info, tops } = this.#entry(request.skin);
		const { target } = request;
		if (target === info.game) throw new InputError('The skin is for this game already.');
		const chosen = new Set(request.layouts.map(({ keys }) => keys));
		const chosenLayouts = skin.layouts
			.filter(({ keys }) => chosen.has(keys))
			.map((layout) => {
				const tuning = request.layouts.find(({ keys }) => keys === layout.keys)?.tuning;
				// What the sliders change belongs to the player in Etterna, not to the noteskin.
				if (!tuning || target === 'etterna') return { layout };
				for (const key of TUNABLE) {
					const [least, most] = TUNING_LIMITS[key];
					// A value of the skin itself may be outside of what the sliders offer.
					const own = tuningOf(layout)[key];
					if (!(
						tuning[key] >= Math.min(least, Math.floor(own)) &&
						tuning[key] <= Math.max(most, Math.ceil(own))
					))
						throw new InputError('A slider has a value that is not possible.');
				}
				return { layout, tuning };
			});
		if (chosenLayouts.length === 0) throw new InputError('Choose at least one key count.');
		const output = new Output(await this.#ready());
		try {
			// Neither can let holds end early.
			const never = target === 'quaver' || (target === 'malody' && request.malody === 'V');
			const holds = never ? 'tail' : (request.percy ?? 'lazer');
			const layouts: Layout[] = [];
			for (const { layout, tuning } of chosenLayouts) {
				const held = await withHolds(layout, holds, output.painter, tops, target !== 'etterna');
				// After the holds, as in the preview: an end that was on the body grows with the column.
				layouts.push(tuning ? tune(held, tuning) : held);
			}
			const name = plain(request.name) || 'Skin';
			const author = plain(request.author) || 'Unknown';
			const rhythm = Math.min(RHYTHMS.length - 1, Math.max(0, Math.trunc(request.rhythm) || 0));
			const { sizes = OWN_SIZES, hitSounds, customHitSounds } = request;
			const [least, most] = SIZE_LIMITS;
			for (const size of [sizes.judgement, sizes.combo])
				if (!(size >= least && size <= most))
					throw new InputError('A slider has a value that is not possible.');
			const audible = target !== 'etterna' && !(target === 'malody' && request.malody === 'V');
			const sounds = audible ? await chosenSounds(skin, hitSounds, customHitSounds) : skin.sounds;
			const tuned = resized({ ...skin, layouts, sounds }, sizes);
			if (target === 'malody' && request.malody === 'V') {
				const stem = file ?? safeName(name, 'Skin');
				const files = await writePackages(tuned, name, author, rhythm, stem, output);
				const [only] = files;
				return {
					fileName: only && files.length === 1 ? only.path : `${stem}.zip`,
					files,
					finished: true
				};
			}
			if (target === 'osu') await writeOsu(tuned, name, author, rhythm, output);
			else if (target === 'quaver') await writeQuaver(tuned, name, author, output);
			else if (target === 'malody') await writeMalody(tuned, name, author, rhythm, output);
			else await writeEtterna(tuned, name, author, output, file);
			return {
				fileName: `${file ?? safeName(name, 'Skin')}.${EXTENSIONS[target]}`,
				files: filesOf(output),
				finished: false
			};
		} finally {
			this.#painter.clear?.();
		}
	}
}

async function chosenSounds(
	skin: Skin,
	choice: SkinRequest['hitSounds'],
	custom?: CustomHitSounds
): Promise<Sounds> {
	if (!choice) return skin.sounds;
	if (choice === 'custom') {
		const sounds: Sounds = new Map(skin.sounds);
		for (const slot of HIT_SOUNDS) {
			const input = custom?.[slot];
			if (!input) continue;
			const { data, extension } = await readAudioFile(input);
			sounds.set(slot, { file: data, extension });
		}
		return sounds;
	}
	const sounds: Sounds =
		choice === 'none'
			? // The games play their own if a file is missing.
				new Map(HIT_SOUNDS.map((sound) => [sound, { file: SILENCE, extension: 'wav' }]))
			: soundsOf(skin.soundSets ?? new Map(), choice);
	const miss = skin.sounds.get('miss');
	if (miss) sounds.set('miss', miss);
	return sounds;
}

const filesOf = ({ files }: Output): OutputFile[] =>
	[...files].map(([path, data]) => ({ path, data }));

/** A skin for Malody V has one key count, so there is a `.msp` for each. */
async function writePackages(
	skin: Skin,
	name: string,
	author: string,
	rhythm: number,
	stem: string,
	{ painter }: Output
): Promise<OutputFile[]> {
	const possible = skinKeys('malody', 'V');
	const packages: OutputFile[] = [];
	for (const layout of skin.layouts) {
		const { keys } = layout;
		if (!possible.includes(keys)) continue;
		const output = new Output(painter);
		await writeMalodyV(skin, layout, name, author, rhythm, output);
		packages.push({ path: `${stem} ${keys}K.msp`, data: await writeArchive(filesOf(output)) });
	}
	if (packages.length === 0)
		throw new InputError(
			'Skins for Malody V can be written for 4K to 10K only. Choose one of them.'
		);
	return packages;
}

interface Found {
	skin?: Skin;
	/** Key counts that are not converted. */
	others: number[];
}

/** Folders that hold a skin, and the game it is for. */
function roots(sources: Source[], input: Files): Map<string, Game> {
	const found = new Map<string, { root: string; game: Game }>();
	const hasChild = new Set<string>();
	// A folder inside of a skin belongs to it.
	const isKnown = (lower: string) => {
		if (found.has('')) return true;
		for (let at = lower; at !== ''; at = folderOf(at)) if (found.has(at)) return true;
		return false;
	};
	const add = (root: string, game: Game) => {
		const lower = root.toLowerCase();
		if (isKnown(lower)) return;
		found.set(lower, { root, game });
		for (let at = lower; at !== ''; at = folderOf(at)) hasChild.add(folderOf(at));
	};
	// Outer folders first. The names of pictures are a guess, these files are not.
	const rank = (path: string) => path.split('/').length - (isManifest(path) ? 0.5 : 0);
	const sorted = sources.map(({ path }) => path).sort((a, b) => rank(a) - rank(b));
	const scripts: string[] = [];
	for (const path of sorted) {
		const root = folderOf(path);
		const file = nameOf(path).toLowerCase();
		if (isInfo(path) || /^script-key-\d+k\.mui$/.test(file)) add(root, 'malody');
		else if (extensionOf(file) === 'mui') scripts.push(root);
		else if (file === 'skin.ini' && !isKnown(root.toLowerCase()))
			add(root, input.has(root, QUAVER) ? 'quaver' : 'osu');
		else if (
			file === 'noteskin.lua' ||
			// A variant may have nothing but pictures for the scripts of the skin it builds on.
			(file === 'metrics.ini' && !isKnown(root.toLowerCase()) && !input.has(root, THEME)) ||
			/^(left|down|up|right|key\d?|fallback) (tap note|receptor)/.test(file)
		)
			add(root, 'etterna');
		else if (/^mania-(note|key)[^/]*\.png$/.test(file)) add(root, 'osu');
		else {
			const keys = /^(?:(.*)\/)?(\d+)k\/(hitobjects|receptors)\/[^/]+\.png$/i.exec(path);
			if (keys) add(keys[1] ?? '', 'quaver');
		}
	}
	// Scripts for other modes, or nobody's. They only count where there is no other skin.
	for (const root of scripts) if (!hasChild.has(root.toLowerCase())) add(root, 'malody');
	return new Map([...found.values()].map(({ root, game }) => [root, game]));
}

/** What a skin for Malody V is in. */
const isInfo = (path: string): boolean => nameOf(path).toLowerCase() === 'info.asm';

/** Files that identify the game of a skin folder without guessing from picture names. */
const isManifest = (path: string): boolean => {
	const file = nameOf(path).toLowerCase();
	return (
		file === 'info.asm' ||
		file === 'skin.ini' ||
		file === 'noteskin.lua' ||
		/^script-key-\d+k\.mui$/.test(file)
	);
};

/** Themes of Etterna have a metrics.ini too. */
const THEME = /^(themeinfo\.ini$|(bganimations|graphics|languages)\/)/;
const QUAVER =
	/^((\d+|shared)k\/(hitobjects|receptors|stage|lighting)|judgements\/judge-|numbers\/(combo|score)-)/;

/** Pixels per unit of the pictures on the page. */
const SHARP = 2;

async function lookAt(
	skin: Skin,
	layout: Layout,
	rhythm: number,
	painter: Painter
): Promise<Omit<Look, 'percy'>> {
	const show = async (art: Art, width: number, height: number): Promise<ImageBitmap | null> => {
		const [w, h] = [width * SHARP, height * SHARP].map((side) =>
			Math.min(2048, Math.max(1, Math.round(side)))
		) as [number, number];
		const layers: Layer[] = [{ art, x: 0, y: 0, width: w, height: h }];
		// A damaged picture is missing from the preview.
		return painter.bitmap(w, h, layers).catch((error) => {
			if (error instanceof InputError) return null;
			throw error;
		});
	};
	const place = async ({ art, height, bottom }: Placed, width: number) => ({
		image: await show(art, width, height),
		height,
		bottom
	});
	const width = Math.max(1, stageWidth(layout));
	const edges = columnEdges(layout);
	const ratio = (art: Art) => art.height / art.width;
	const mean = meanWidth(layout);
	const [judgement, ...others] = RANKS.flatMap((rank) => {
		const shown = skin.judgements.get(rank);
		if (!shown) return [];
		const [start] = shown.strip.frames;
		// The largest frame is the one it settles on.
		const art = shown.strip.frames.reduce((a, b) =>
			b.height / b.density > a.height / a.density ? b : a
		);
		const height = (shown.height * art.height * start.density) / (art.density * start.height);
		return [{ art, height }];
	});
	const { hint, light, left, right, backdrop } = layout;
	const wide = Math.max(1, width + 2 * layout.padding);
	return {
		keys: layout.keys,
		tuning: tuningOf(layout),
		width,
		padding: layout.padding,
		flipNotes: layout.flipNotes,
		flipTails: layout.flipTails,
		columns: await Promise.all(
			layout.columns.map(async (column, i) => {
				const note = (column.note[rhythm] ?? column.note[0]).frames[0];
				const head = (column.head[rhythm] ?? column.head[0]).frames[0];
				const body = stretchedBody(column.body, layout).frames[0];
				const { tail, cap, drop = 0 } = column;
				const picture = async (art: Art) => {
					const height = ratio(art) * layout.noteBase;
					return { image: await show(art, column.width, height), height };
				};
				return {
					x: edges[i] ?? 0,
					width: column.width,
					note: await picture(note),
					head: await picture(head),
					body: await show(body, column.width, Math.min(256, ratio(body) * column.width)),
					tail: tail && (await picture(tail)),
					cap: cap
						? { image: await show(cap.art, column.width, cap.height), height: cap.height }
						: null,
					drop,
					receptor: await place(column.receptor, column.width),
					pressed: await place(column.pressed, column.width),
					background: column.background,
					light: column.light
				};
			})
		),
		backdrop: backdrop && {
			image: await show(backdrop.art, wide, 256),
			alpha: backdrop.alpha
		},
		lines: layout.lines,
		left: left && { image: await show(left.art, left.width, 768), width: left.width },
		right: right && { image: await show(right.art, right.width, 768), width: right.width },
		hint: hint && {
			image: await show(hint.art, wide, hint.height),
			height: hint.height,
			y: hint.y
		},
		hitLine: layout.hitLine,
		light: light && {
			image: await show(light.art, mean, light.height),
			height: light.height,
			bottom: light.bottom
		},
		judgement: judgement
			? {
					...(judgement.height >= 1
						? {
								image: await show(
									judgement.art,
									judgement.height / ratio(judgement.art),
									judgement.height
								),
								width: judgement.height / ratio(judgement.art),
								height: judgement.height
							}
						: { image: null, width: 0, height: 0 }),
					largest: Math.max(judgement.height, ...others.map(({ height }) => height))
				}
			: null,
		combo: skin.combo && {
			overlap: skin.combo.overlap,
			digits: await Promise.all(
				['1', '2', '7']
					.map((digit) => skin.combo?.glyphs.get(digit))
					.filter((glyph) => glyph !== undefined)
					.filter(({ height }) => height >= 1)
					.map(async ({ art, height }) => {
						const width = height / ratio(art);
						return { image: await show(art, width, height), width, height };
					})
			)
		}
	};
}
