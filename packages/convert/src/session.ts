import {
	Budget,
	isArchive,
	listArchive,
	looseFile,
	writeArchive,
	type Listing,
	type OutputFile,
	type Source
} from './archive.ts';
import { BatchFile } from './batch.ts';
import { Names, extensionOf, folderOf, nameOf, safeName, safePath } from './paths.ts';
import { Report } from './skin/folder.ts';
import { CanvasPainter, checkSize, imageSize, type Painter } from './skin/image.ts';
import { noteskinName } from './skin/etterna-write.ts';
import { Skins } from './skin/index.ts';
import {
	InputError,
	MAP_DEFAULTS,
	MAP_KEYS,
	OWN_PICTURES,
	type Batch,
	type BatchEntry,
	type BatchItem,
	type BatchSettings,
	type Chart,
	type Converted,
	type ConvertRequest,
	type Game,
	type InputFile,
	type Look,
	type MapSettings,
	type Opened,
	type PictureChoice,
	type PictureSource,
	type Progress,
	type ReportItem,
	type SkinInfo,
	type SkinChanges,
	type SkinRequest,
	type Skipped,
	type Song,
	type SongChanges
} from './types.ts';

/** The part of the WASM class in crates/watari-maps that is used here. */
interface MapConverter {
	read(name: string, data: Uint8Array): string;
	write(request: string): string;
	notes(id: number): Int32Array;
	free(): void;
}

interface Written {
	text: string;
	name: string;
	creator: string;
}

/** Files of one archive, or everything that was dropped loose. */
type Group = { sources: Source[]; byPath: Map<string, Source> };

const MAP_BYTES = 64 * 1024 * 1024;
const NAMES: Record<Game, string> = {
	osu: 'osu!mania',
	quaver: 'Quaver',
	etterna: 'Etterna',
	malody: 'Malody'
};
/** The games whose maps can have a banner. */
const BANNERS: readonly Game[] = ['quaver', 'etterna'];
const AUDIO = ['mp3', 'ogg', 'oga', 'wav', 'flac'];

/** An opened input: what is in it, and the conversion of its songs and skins. */
export class Session {
	#converter: MapConverter;
	#songs: { song: Song; group: Group }[] = [];
	#skins: Skins;
	#budget = new Budget();
	#batch:
		| {
				target: Game;
				settings: BatchSettings;
				file: BatchFile;
				names: Names;
				entries: BatchEntry[];
		  }
		| undefined;

	constructor(converter: MapConverter, painter: Painter = new CanvasPainter()) {
		this.#converter = converter;
		this.#skins = new Skins(painter);
	}

	/** Finds the songs in the files. Problems with single files do not stop the others. */
	async open(inputs: InputFile[], progress: Progress = () => {}): Promise<Opened> {
		const skipped: Skipped[] = [];
		const listings: (Listing & { name: string })[] = [];
		const skins: SkinInfo[] = [];
		const loose: Source[] = [];
		const failures: InputError[] = [];
		for (const input of inputs) {
			try {
				if (!(await isArchive(input))) {
					loose.push(looseFile(input));
					continue;
				}
				const name = nameOf(input.path);
				listings.push({ ...(await listArchive(name, input.file, this.#budget)), name });
			} catch (error) {
				if (!(error instanceof InputError)) throw error;
				failures.push(error);
				skipped.push({ name: nameOf(input.path), reason: error.message });
			}
		}
		if (loose.length > 0) listings.push({ sources: loose, skipped: [], name: 'Skin' });
		const total = listings.reduce((sum, { sources }) => sum + sources.filter(isMap).length, 0);
		let read = 0;
		const next = () => progress(read++, total);
		for (const listing of listings) {
			this.#budget.refill();
			skipped.push(...listing.skipped);
			// Maps can bring images of a skin along, which are not a skin of their own.
			const mapFolders = await this.#findSongs(listing.sources, skipped, next);
			const remaining =
				mapFolders.size === 0
					? listing.sources
					: listing.sources.filter((source) => {
							const folder = folderOf(source.path).toLowerCase();
							if (folder === '') return !mapFolders.has('');
							for (const mapFolder of mapFolders)
								if (
									mapFolder !== '' &&
									(folder === mapFolder || folder.startsWith(`${mapFolder}/`))
								)
									return false;
							return true;
						});
			if (remaining.length > 0)
				skins.push(...(await this.#skins.find(remaining, listing.name, skipped)));
		}
		const songs = this.#songs.map(({ song }) => song);
		const nothing = songs.length === 0 && skins.length === 0;
		if (nothing && skipped.length === failures.length && failures[0]) throw failures[0];
		return { songs, skins, skipped };
	}

	/** The notes of a chart to draw, see `Converter::notes` in the crate. */
	notes(chart: number): Int32Array {
		return this.#converter.notes(chart);
	}

	look(skin: number, keys: number, rhythm: number): Promise<Look> {
		return this.#skins.look(skin, keys, rhythm);
	}

	/** The file of a picture if it can be shown. Null if it is there and only cannot be shown. */
	async picture(source: PictureSource): Promise<Blob | null> {
		if ('file' in source) return (await readPicture(source)).data;
		this.#budget.refill();
		for (const { song, group } of this.#songs) {
			const chart = song.charts.find(({ id }) => id === source.chart);
			if (chart) return new Media(song, group).picture(chart[source.kind] ?? '');
		}
		throw new InputError('This difficulty is not open.');
	}

	convertSkin(request: SkinRequest): Promise<Converted> {
		return this.#skins.convert(request);
	}

	/** Returns the lowercased folders that contained map files, even if none could be converted. */
	async #findSongs(sources: Source[], skipped: Skipped[], next: () => void): Promise<Set<string>> {
		const group: Group = {
			sources,
			byPath: new Map(sources.map((source) => [source.path.toLowerCase(), source]))
		};
		const songs = new Map<string, Chart[]>();
		const maps = sources.filter(isMap);
		// Etterna reads the .ssc of a folder and ignores its .sm.
		maps.sort((a, b) => Number(isSm(a)) - Number(isSm(b)));
		const folders = new Set<string>();
		for (const source of maps) {
			next();
			const folder = folderOf(source.path);
			folders.add(folder.toLowerCase());
			if (isSm(source) && songs.has(`${folder}\0etterna`)) {
				skipped.push({
					name: source.path,
					reason: 'Its folder has a .ssc file, which Etterna uses instead.'
				});
				continue;
			}
			let result: { charts: Chart[]; skipped: Skipped[] };
			try {
				const data = await (await source.read(MAP_BYTES)).arrayBuffer();
				result = JSON.parse(this.#converter.read(nameOf(source.path), new Uint8Array(data)));
			} catch (error) {
				if (!(error instanceof InputError)) throw error;
				skipped.push({ name: source.path, reason: error.message });
				continue;
			}
			for (const { name, reason } of result.skipped)
				skipped.push({
					name: name === nameOf(source.path) ? source.path : `${source.path}: ${name}`,
					reason
				});
			for (const chart of result.charts) {
				const key = `${folder}\0${chart.game}`;
				songs.set(key, [...(songs.get(key) ?? []), chart]);
			}
		}
		if (maps.length === 0)
			for (const { path } of sources.filter(({ path }) =>
				/\.(osz|qp|mcz|msz|msp|osk|qs|zip)$/i.test(path)
			))
				skipped.push({
					name: path,
					reason:
						'An archive inside an archive is not opened. Unpack the outer one, then choose all files in it.'
				});
		for (const [key, charts] of songs) {
			const [folder = '', game] = key.split('\0') as [string, Game];
			charts.sort((a, b) => a.keys - b.keys || density(a) - density(b));
			const song: Song = { id: this.#songs.length, game, folder, charts, bytes: 0 };
			song.bytes = new Media(song, group).bytes();
			this.#songs.push({ song, group });
		}
		return folders;
	}

	async convert(request: ConvertRequest): Promise<Converted> {
		const { files, ...rest } = await this.#write(request);
		return { ...rest, file: await writeArchive(files) };
	}

	async startBatch(target: Game, settings: BatchSettings): Promise<void> {
		await this.cancelBatch();
		this.#batch = {
			target,
			settings,
			file: await BatchFile.create(),
			names: new Names(),
			entries: []
		};
	}

	/** Converts one more song or skin. What goes wrong with it does not stop the others. */
	async addToBatch(item: BatchItem): Promise<BatchEntry> {
		const batch = this.#batch;
		if (!batch) throw new InputError('Nothing is being converted.');
		const entry: BatchEntry = { item, problem: null, report: [] };
		batch.entries.push(entry);
		let made: { files: OutputFile[]; report: ReportItem[] };
		try {
			made = await ('song' in item
				? this.#songOf(item, batch.target, batch.settings, batch.names)
				: this.#skinOf(item, batch.target, batch.settings, batch.names));
		} catch (error) {
			if (!(error instanceof InputError)) console.error(error);
			entry.problem =
				error instanceof InputError ? error.message : 'Watari ran into a fault of its own with it.';
			return entry;
		}
		await batch.file.add(made.files);
		entry.report = made.report;
		return entry;
	}

	async finishBatch(): Promise<Batch> {
		const batch = this.#batch;
		if (!batch) throw new InputError('Nothing is being converted.');
		const { target, entries } = batch;
		const fileName = `Watari for ${NAMES[target]}.zip`;
		if (entries.every(({ problem }) => problem !== null)) {
			await this.cancelBatch();
			return { fileName, file: null, entries };
		}
		const file = await batch.file.finish();
		// The file stays, since it is downloaded from there.
		this.#batch = undefined;
		return { fileName, file, entries };
	}

	async cancelBatch(): Promise<void> {
		const batch = this.#batch;
		this.#batch = undefined;
		await batch?.file.discard();
	}

	async #songOf(
		{ song: id, changes }: { song: number; changes?: SongChanges | undefined },
		target: Game,
		settings: MapSettings,
		names: Names
	) {
		const { song } = this.#song(id);
		const { title, titleOriginal, artist, artistOriginal } = song.charts[0] as Chart;
		const chosen: SongChanges = changes ?? {
			charts: song.charts.map(({ id, name }) => ({ id, name })),
			title,
			titleOriginal,
			artist,
			artistOriginal,
			creator: null,
			offsetMs: 0,
			...OWN_PICTURES
		};
		const { fileName, files, report } = await this.#write({
			song: id,
			target,
			...chosen,
			...settings
		});
		const converted = song.charts.filter((chart) =>
			chosen.charts.some(({ id }) => id === chart.id)
		);
		const titles = [...new Set(converted.map((chart) => chart.title))];
		if (titles.length > 1)
			report.push(
				item(
					'approximated',
					`Titles: ${titles.join(', ')}`,
					`The difficulties have different ones. All of them get ${chosen.title}.`
				)
			);
		if (target !== 'etterna') {
			const data = await writeArchive(files);
			return { files: [{ path: names.take(fileName), data }], report };
		}
		// Two songs can have the same name, but not the same folder.
		const folder = names.take(fileName.slice(0, -'.zip'.length), true);
		const moved = files.map(({ path, data }) => ({
			path: `Songs/${packOf(settings)}/${folder}/${nameOf(path)}`,
			data
		}));
		return { files: moved, report };
	}

	async #skinOf(
		{ skin: id, changes }: { skin: number; changes?: SkinChanges | undefined },
		target: Game,
		{ malody }: BatchSettings,
		names: Names
	) {
		const { name, author, layouts } = this.#skins.info(id);
		const skin: SkinChanges = changes ?? { name, author, layouts, rhythm: 0 };
		// Games keep one skin of a name.
		// Etterna gets `_` for a space, so names that differ in this only count as the same.
		const safe =
			target === 'etterna'
				? noteskinName(skin.name).replaceAll('_', ' ')
				: safeName(skin.name, 'Skin');
		const free = names.take(safe, true);
		const { fileName, files, finished, report } = await this.#skins.write(
			{ skin: id, target, malody, ...skin, name: free === safe ? skin.name : free },
			// Made from the name again, a long one would be cut and lose its number.
			target === 'etterna' ? free.replaceAll(' ', '_') : free
		);
		if (free !== safe)
			report.push(
				item('approximated', `Name: ${free}`, 'Another skin of this archive has the same name.')
			);
		if (target === 'etterna') return { files, report };
		if (finished)
			return { files: files.map((file) => ({ ...file, path: names.take(file.path) })), report };
		return { files: [{ path: fileName, data: await writeArchive(files) }], report };
	}

	#song(id: number) {
		const entry = this.#songs[id];
		if (!entry) throw new InputError('This song is not open.');
		return entry;
	}

	async #write(
		request: ConvertRequest
	): Promise<Omit<Converted, 'file'> & { files: OutputFile[] }> {
		const { song, group } = this.#song(request.song);
		// Only this song is held from here on.
		this.#budget.refill();
		const media = new Media(song, group);
		const { target } = request;
		// The same for every difficulty. Undefined if each keeps its own.
		const background = await media.chosen(request.background, 'Background');
		const banner = !BANNERS.includes(target) ? null : await media.chosen(request.banner, 'Banner');
		let firstBg: string | null = background ?? null;
		let firstBanner: string | null = banner ?? null;
		const charts = [];
		for (const { id, name } of request.charts) {
			const chart = song.charts.find((chart) => chart.id === id);
			if (!chart) throw new InputError('This difficulty is not open.');
			if (!MAP_KEYS[request.target].includes(chart.keys)) {
				media.report.add(
					'dropped',
					name,
					`${NAMES[request.target]} has no mode with ${chart.keys} keys.`,
					id
				);
				continue;
			}
			const sounds: Record<string, string> = {};
			// Etterna has no use for them; the report says so.
			for (const sound of chart.sounds) {
				const file = await media.sound(sound, request.target !== 'etterna');
				if (file) sounds[sound] = file;
			}
			const chartBg =
				background === undefined
					? await media.image(
							chart.background,
							'Background',
							id,
							target !== 'etterna' || firstBg === null
						)
					: background;
			if (firstBg === null && chartBg !== null) firstBg = chartBg;
			const chartBanner =
				banner === undefined
					? await media.image(
							chart.banner,
							'Banner',
							id,
							target !== 'etterna' || firstBanner === null
						)
					: banner;
			if (firstBanner === null && chartBanner !== null) firstBanner = chartBanner;
			charts.push({
				id,
				name,
				creator: request.creator ?? chart.creator,
				audio: await media.audio(chart),
				background: chartBg,
				banner: chartBanner,
				sounds
			});
		}
		if (charts.length === 0 && request.charts.length > 0) {
			const keys = [...new Set(media.report.items.map(({ why }) => why))].join(' ');
			throw new InputError(`No difficulty is left. ${keys}`);
		}
		if (!BANNERS.includes(target) && song.charts.some((chart) => chart.banner))
			media.report.add('dropped', 'Banner', `Maps for ${NAMES[target]} have none.`);
		const { title, titleOriginal, artist, artistOriginal, offsetMs, od, hp } = request;
		const result: { files: Written[]; report: ReportItem[]; error?: string } = JSON.parse(
			this.#converter.write(
				JSON.stringify({
					...{ target, charts, title, titleOriginal, artist, artistOriginal },
					...{ offsetMs, od, hp }
				})
			)
		);
		if (result.error !== undefined) throw new InputError(result.error);

		const full = safeName(`${artist} - ${title}`, 'Song');
		// Etterna installs exactly one top folder, the pack, with the songs in it. Sets of Malody have
		// their files in a folder named 0.
		const folder = { osu: '', quaver: '', etterna: `${packOf(request)}/${full}/`, malody: '0/' }[
			target
		];
		const names = media.names;
		const files = result.files.map(({ text, name, creator }) => {
			const fileName = {
				osu: `${full} (${safeName(creator, 'unknown')}) [${safeName(name, 'Normal')}].osu`,
				quaver: `${full} [${safeName(name, 'Normal')}].qua`,
				etterna: `${full}.ssc`,
				malody: `${full} [${safeName(name, 'Normal')}].mc`
			}[target];
			return { path: folder + names.take(shorten(fileName)), data: text } as OutputFile;
		});
		for (const [path, data] of media.files) files.push({ path: folder + path, data });
		return {
			fileName: `${full}.${{ osu: 'osz', quaver: 'qp', etterna: 'zip', malody: 'mcz' }[target]}`,
			files,
			report: [...media.report.items, ...result.report]
		};
	}
}

const packOf = ({ pack }: MapSettings): string => safeName(pack, MAP_DEFAULTS.pack);

function isMap({ path }: Source): boolean {
	return /\.(osu|qua|ssc|sm|mc)$/i.test(path);
}

function isSm({ path }: Source): boolean {
	return extensionOf(path) === 'sm';
}

function density(chart: Chart): number {
	return chart.notes / Math.max(chart.lengthMs, 1000);
}

/** File systems allow 255 bytes for a name. */
function shorten(name: string): string {
	if (new TextEncoder().encode(name).length <= 240) return name;
	const extension = name.slice(name.lastIndexOf('.'));
	return safeName(name.slice(0, -extension.length), 'map') + extension;
}

function item(
	level: ReportItem['level'],
	what: string,
	why: string,
	chart: number | null = null
): ReportItem {
	return { level, what, why, chart };
}

/** osu! ends the name of a picture or a sound at a comma, also between quotes. */
const mediaName = (name: string, fallback: string): string =>
	safeName(name, fallback).replaceAll(',', '_');

/** A picture of a kind that all games show, and that is not too large to decode. */
async function readPicture(input: InputFile) {
	const name = nameOf(input.path);
	const data = await looseFile(input).read();
	const size = imageSize(new Uint8Array(await data.arrayBuffer()));
	if (!size) throw new InputError(`${name} is not a PNG or JPEG picture.`);
	checkSize(name, size.width, size.height);
	// Games go by the extension, which can be wrong.
	const stem = name.replace(/\.[^.]*$/, '');
	return { data, name: `${mediaName(stem, 'picture')}.${size.png ? 'png' : 'jpg'}` };
}

/** The media files that go with the chosen charts, each unpacked once. */
class Media {
	readonly files = new Map<string, Blob>();
	readonly names = new Names();
	readonly report = new Report();
	#song: Song;
	#folder: string;
	#group: Group;
	#game: Game;
	#taken = new Map<Source, string | null>();

	constructor(song: Song, group: Group) {
		this.#song = song;
		this.#folder = song.folder === '' ? '' : `${song.folder}/`;
		this.#group = group;
		this.#game = song.game;
	}

	#find(reference: string): Source | undefined {
		const path = safePath(reference);
		return path === null ? undefined : this.#group.byPath.get((this.#folder + path).toLowerCase());
	}

	/** What the files that the charts name take, without unpacking them. */
	bytes(): number {
		const used = new Set<Source | undefined>();
		for (const { audio, background, banner, sounds } of this.#song.charts)
			for (const name of [audio, background, banner, ...sounds])
				if (name) used.add(this.#find(name));
		return [...used].reduce((sum, source) => sum + (source?.size ?? 0), 0);
	}

	/** Audio files right in the song's folder, by name. */
	#audioFiles(): Source[] {
		return this.#group.sources
			.filter(
				({ path }) =>
					folderOf(path) === this.#folder.slice(0, -1) && AUDIO.includes(extensionOf(path))
			)
			.sort((a, b) => (a.path.toLowerCase() < b.path.toLowerCase() ? -1 : 1));
	}

	/** Unpacks a file into the output and returns its name there, null if it is damaged. */
	async #take(source: Source, what: string): Promise<string | null> {
		const known = this.#taken.get(source);
		if (known !== undefined) return known;
		let name: string | null = null;
		try {
			const data = await source.read();
			name = this.names.take(mediaName(nameOf(source.path), 'file'));
			this.files.set(name, data);
		} catch (error) {
			if (!(error instanceof InputError)) throw error;
			this.report.add('dropped', `${what}: ${source.path}`, error.message);
		}
		this.#taken.set(source, name);
		return name;
	}

	async audio(chart: Chart): Promise<string | null> {
		let source = this.#find(chart.audio);
		if (!source) {
			const files = this.#audioFiles();
			// Etterna plays the first audio file of the folder. Elsewhere only a single one is sure.
			if (this.#game === 'etterna' || files.length === 1) source = files[0];
			if (source)
				this.report.add(
					'approximated',
					`Audio: ${nameOf(source.path)}`,
					chart.audio === ''
						? 'The map names no audio file, so the one in its folder is used.'
						: `The map names ${chart.audio}, which is missing, so the one in its folder is used.`,
					chart.id
				);
		}
		if (!source) {
			this.report.add(
				'dropped',
				'Audio',
				chart.audio === ''
					? 'The map names no audio file. The result has no music.'
					: `${chart.audio} is missing from the files. The result has no music.`,
				chart.id
			);
			return null;
		}
		const name = await this.#take(source, 'Audio');
		if (name !== null) {
			if (!['mp3', 'ogg'].includes(extensionOf(name)))
				this.report.add(
					'approximated',
					`Audio: ${name}`,
					'Copied as it is. Only MP3 and OGG are sure to play in every game.'
				);
			else this.report.add('converted', `Audio: ${name}`, 'Copied unchanged.');
		}
		return name;
	}

	async image(
		reference: string | null,
		what: string,
		chart: number,
		copy = true
	): Promise<string | null> {
		if (!reference) return null;
		const source = this.#find(reference);
		if (!source) {
			if (!copy) return `${reference}\0`;
			this.report.add('dropped', what, `${reference} is missing from the files.`, chart);
			return null;
		}
		if (!copy) {
			const known = this.#taken.get(source);
			return known !== undefined ? known : `${source.path}\0`;
		}
		const name = await this.#take(source, what);
		if (name !== null) this.report.add('converted', `${what}: ${name}`, 'Copied unchanged.');
		return name;
	}

	/** What is chosen for all difficulties, undefined if each keeps its own. */
	async chosen(
		choice: PictureChoice,
		what: 'Background' | 'Banner'
	): Promise<string | null | undefined> {
		if (choice === 'keep') return undefined;
		if (choice === null) {
			const kind = what === 'Background' ? 'background' : 'banner';
			if (this.#song.charts.some((chart) => chart[kind]))
				this.report.add('dropped', what, 'You removed it.');
			return null;
		}
		const { data, name } = await readPicture(choice);
		const free = this.names.take(name);
		this.files.set(free, data);
		this.report.add('converted', `${what}: ${free}`, 'You chose it for all difficulties.');
		return free;
	}

	/** A picture to show, null if it is of another kind or too large for that. */
	async picture(reference: string): Promise<Blob | null> {
		const source = this.#find(reference);
		if (!source) throw new InputError(`${reference} is missing from the files.`);
		const data = await source.read();
		const size = imageSize(new Uint8Array(await data.arrayBuffer()));
		if (!size) return null;
		try {
			checkSize(reference, size.width, size.height);
		} catch {
			return null;
		}
		return data;
	}

	async sound(reference: string, copy: boolean): Promise<string | null> {
		// osu! takes any audio file of that name, whatever the extension.
		const stem = reference.replace(/\.[^./\\]+$/, '');
		const source =
			this.#find(reference) ??
			AUDIO.map((extension) => this.#find(`${stem}.${extension}`)).find(Boolean);
		if (!source) return null;
		return copy ? this.#take(source, 'Keysound') : nameOf(source.path);
	}
}
