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
import { readAudioFile, typed } from './audio.ts';
import { BatchFile } from './batch.ts';
import { Names, extensionOf, folderOf, nameOf, safeName, safePath } from './paths.ts';
import { playable } from './silence.ts';
import { noteskinName } from './skin/etterna-write.ts';
import { CanvasPainter, checkSize, imageSize, type Painter } from './skin/image.ts';
import type { Holds } from './skin/holds.ts';
import { Skins } from './skin/index.ts';
import {
	InputError,
	MAP_DEFAULTS,
	MAP_KEYS,
	OWN_PICTURES,
	GONE,
	type AudioSource,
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
	type MediaChoice,
	type Opened,
	type PictureChoice,
	type PictureSource,
	type Progress,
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
const AUDIO = ['mp3', 'ogg', 'oga', 'wav'];
const PICTURES = ['png', 'jpg', 'jpeg', 'gif', 'bmp'];

/** An opened input: what is in it, and the conversion of its songs and skins. */
export class Session {
	#converter: MapConverter;
	#songs: { song: Song; group: Group }[] = [];
	#skins: Skins;
	#budget = new Budget();
	#batch:
		| {
				id: number;
				target: Game;
				settings: BatchSettings;
				file: BatchFile;
				names: Names;
				entries: BatchEntry[];
		  }
		| undefined;
	#nextBatch = 0;
	#lastBatch: BatchFile | undefined;
	#closed = false;

	constructor(converter: MapConverter, painter: Painter = new CanvasPainter()) {
		this.#converter = converter;
		this.#skins = new Skins(painter);
	}

	/** Finds the songs in the files. Problems with single files do not stop the others. */
	async open(inputs: InputFile[], progress: Progress = () => {}): Promise<Opened> {
		await this.cancelBatch();
		this.#releaseLastBatch();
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
				skipped.push({ name: nameOf(input.path), reason: error.message, broken: true });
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
							let folder = folderOf(source.path).toLowerCase();
							if (folder === '') return !mapFolders.has('');
							for (; folder !== ''; folder = folderOf(folder))
								if (mapFolders.has(folder)) return false;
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

	look(skin: number, keys: number, rhythm: number, holds?: Holds): Promise<Look> {
		return this.#skins.look(skin, keys, rhythm, holds);
	}

	/** The file of a picture if it can be shown. Null if it is there and only cannot be shown. */
	async picture(source: PictureSource): Promise<Blob | null> {
		if ('file' in source) return (await readPicture(source)).data;
		this.#budget.refill();
		for (const { song, group } of this.#songs) {
			const chart = song.charts.find(({ id }) => id === source.chart);
			if (chart) return new Media(song, group).picture(chart[source.kind] ?? '');
		}
		throw new InputError(GONE);
	}

	/** The file of an audio track to validate or preview. Null if missing. */
	async audio(source: AudioSource): Promise<Blob | null> {
		if ('file' in source) return typed((await readAudio(source)).data);
		this.#budget.refill();
		for (const { song, group } of this.#songs) {
			const chart = song.charts.find(({ id }) => id === source.chart);
			const data = chart && (await new Media(song, group).audioBlob(chart));
			if (chart) return data ? typed(data) : null;
		}
		throw new InputError(GONE);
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
		const songs = new Map<string, { folder: string; charts: Chart[] }>();
		const maps = sources.filter(isMap);
		// Etterna reads the .ssc of a folder and ignores its .sm.
		maps.sort((a, b) => Number(isSm(a)) - Number(isSm(b)));
		const folders = new Set<string>();
		for (const source of maps) {
			next();
			const folder = folderOf(source.path);
			const lower = folder.toLowerCase();
			folders.add(lower);
			if (isSm(source) && songs.has(`${lower}\0etterna`)) {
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
				skipped.push({ name: source.path, reason: error.message, broken: true });
				continue;
			}
			for (const { name, reason } of result.skipped)
				skipped.push({
					name: name === nameOf(source.path) ? source.path : `${source.path}: ${name}`,
					reason
				});
			for (const chart of result.charts) {
				const key = `${lower}\0${chart.game}`;
				const entry = songs.get(key);
				if (entry) entry.charts.push(chart);
				else songs.set(key, { folder, charts: [chart] });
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
		for (const [key, { folder, charts }] of songs) {
			const game = key.slice(key.indexOf('\0') + 1) as Game;
			charts.sort((a, b) => a.keys - b.keys || density(a) - density(b));
			const song: Song = { id: this.#songs.length, game, folder, charts, bytes: 0 };
			const media = new Media(song, group);
			if (game === 'etterna')
				for (const chart of charts) chart.background = media.background(chart.background);
			// The background is the banner then.
			for (const chart of charts)
				if (
					chart.banner &&
					chart.background &&
					!media.has(chart.banner) &&
					media.has(chart.background)
				)
					chart.banner = null;
			song.bytes = media.bytes();
			this.#songs.push({ song, group });
		}
		return folders;
	}

	async convert(request: ConvertRequest): Promise<Converted> {
		const { files, ...rest } = await this.#write(request);
		return { ...rest, file: await writeArchive(files) };
	}

	async startBatch(target: Game, settings: BatchSettings): Promise<number> {
		await this.cancelBatch();
		this.#releaseLastBatch();
		const id = ++this.#nextBatch;
		this.#batch = {
			id,
			target,
			settings,
			file: await BatchFile.create(),
			names: new Names(),
			entries: []
		};
		return id;
	}

	/** Converts one more song or skin. What goes wrong with it does not stop the others. */
	async addToBatch(item: BatchItem): Promise<BatchEntry> {
		const batch = this.#batch;
		if (!batch) throw new InputError('Nothing is being converted.');
		const entry: BatchEntry = { item, problem: null };
		batch.entries.push(entry);
		let made: OutputFile[];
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
		await batch.file.add(made);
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
		let file: Blob;
		try {
			file = await batch.file.finish();
		} catch (error) {
			await this.cancelBatch();
			throw error;
		}
		// The file stays, since it is downloaded from there. It is in use until the next one is started.
		this.#batch = undefined;
		this.#lastBatch = batch.file;
		return { fileName, file, entries };
	}

	async cancelBatch(id?: number): Promise<void> {
		const batch = this.#batch;
		if (!batch || (id !== undefined && batch.id !== id)) return;
		this.#batch = undefined;
		await batch.file.discard();
	}

	#releaseLastBatch(): void {
		this.#lastBatch?.release();
		this.#lastBatch = undefined;
	}

	async close(): Promise<void> {
		await this.cancelBatch();
		this.#releaseLastBatch();
		if (!this.#closed) {
			this.#closed = true;
			this.#converter.free();
		}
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
		const { fileName, files } = await this.#write({
			song: id,
			target,
			...chosen,
			od: chosen.od ?? settings.od,
			hp: chosen.hp ?? settings.hp,
			audioLeadInMs: chosen.audioLeadInMs ?? settings.audioLeadInMs,
			svMode: chosen.svMode ?? settings.svMode,
			soundMode: chosen.soundMode ?? settings.soundMode,
			pack: settings.pack
		});
		if (target !== 'etterna') {
			const data = await writeArchive(files);
			return [{ path: names.take(fileName), data }];
		}
		// Two songs can have the same name, but not the same folder.
		const folder = names.take(fileName.slice(0, -'.zip'.length), true);
		return files.map(({ path, data }) => ({
			path: `Songs/${packOf(settings)}/${folder}/${nameOf(path)}`,
			data
		}));
	}

	async #skinOf(
		{ skin: id, changes }: { skin: number; changes?: SkinChanges | undefined },
		target: Game,
		{ malody }: BatchSettings,
		names: Names
	): Promise<OutputFile[]> {
		const { name, author, layouts } = this.#skins.info(id);
		const skin: SkinChanges = changes ?? { name, author, layouts, rhythm: 0 };
		// Games keep one skin of a name.
		// Etterna gets `_` for a space, so names that differ in this only count as the same.
		const safe =
			target === 'etterna'
				? noteskinName(skin.name).replaceAll('_', ' ')
				: safeName(skin.name, 'Skin');
		const free = names.take(safe, true);
		const { fileName, files, finished } = await this.#skins.write(
			{ skin: id, target, malody, ...skin, name: free === safe ? skin.name : free },
			// Made from the name again, a long one would be cut and lose its number.
			target === 'etterna' ? free.replaceAll(' ', '_') : free
		);
		if (target === 'etterna') return files;
		if (finished) return files.map((file) => ({ ...file, path: names.take(file.path) }));
		return [{ path: fileName, data: await writeArchive(files) }];
	}

	#song(id: number) {
		const entry = this.#songs[id];
		if (!entry) throw new InputError(GONE);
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
		// The same for every difficulty unless overridden. Validated now and written only if used.
		const songAudio = await media.prepareAudio(request.audio);
		const songBg = await media.preparePicture(request.background);
		const songBanner = !BANNERS.includes(target)
			? null
			: await media.preparePicture(request.banner);
		// The difficulties of Etterna share one picture of each kind, so the first is enough.
		const shared = target === 'etterna';
		let firstBg: string | null = null;
		let firstBanner: string | null = null;
		const unsupported = new Set<string>();
		const keepKeysounds = request.soundMode === 'both' || request.soundMode === 'keysounds';
		const charts = [];
		const bannerless = new Set<number>();
		for (const chartReq of request.charts) {
			const { id, name } = chartReq;
			const chart = song.charts.find((chart) => chart.id === id);
			if (!chart) throw new InputError(GONE);
			if (!MAP_KEYS[request.target].includes(chart.keys)) {
				unsupported.add(`${NAMES[request.target]} has no mode with ${chart.keys} keys.`);
				continue;
			}
			const sounds: Record<string, string> = {};
			// Etterna has no use for them.
			if (!shared && keepKeysounds)
				for (const sound of chart.sounds) {
					const file = await media.sound(sound);
					if (file) sounds[sound] = file;
				}
			const chartAudio: string | null = chartReq.audio
				? await media.chosenAudio(chartReq.audio)
				: typeof songAudio === 'function'
					? songAudio()
					: songAudio === null
						? null
						: await media.audio(chart);
			const chartBg: string | null =
				!shared && chartReq.background !== undefined
					? chartReq.background && (await media.chosenPicture(chartReq.background))
					: typeof songBg === 'function'
						? songBg()
						: songBg === null
							? null
							: (shared && firstBg) || (await media.image(chart.background));
			firstBg ??= chartBg;
			const chartBanner: string | null = !BANNERS.includes(target)
				? null
				: !shared && chartReq.banner !== undefined
					? chartReq.banner && (await media.chosenPicture(chartReq.banner))
					: typeof songBanner === 'function'
						? songBanner()
						: songBanner === null
							? null
							: (shared && firstBanner) || (await media.image(chart.banner));
			firstBanner ??= chartBanner;
			if (!shared && chartReq.banner === null) bannerless.add(id);
			charts.push({
				id,
				name,
				creator: chartReq.creator?.trim() || request.creator || chart.creator,
				audio: chartAudio,
				background: chartBg,
				banner: chartBanner,
				sounds,
				...(chartReq.od !== undefined && chartReq.od !== null && { od: chartReq.od }),
				...(chartReq.hp !== undefined && chartReq.hp !== null && { hp: chartReq.hp }),
				...(chartReq.offsetMs !== undefined &&
					chartReq.offsetMs !== null && { offsetMs: chartReq.offsetMs }),
				...(chartReq.source !== undefined && { source: chartReq.source }),
				...(chartReq.tags !== undefined && { tags: chartReq.tags }),
				...(!shared && chartReq.genre !== undefined && { genre: chartReq.genre }),
				...(!shared && chartReq.previewMs !== undefined && { previewMs: chartReq.previewMs })
			});
		}
		// Etterna shows no picture in the list of songs otherwise. Quaver takes the background by itself.
		if (songBanner !== null)
			for (const chart of charts) {
				if (bannerless.has(chart.id)) continue;
				chart.banner ??= shared ? (firstBanner ?? firstBg) : chart.background;
				// If only the background is removed, the banner stays the picture that it was. Not in Etterna, which
				// would find the file and take it for the background again.
				const own = song.charts.find(({ id }) => id === chart.id);
				if (!shared) chart.banner ??= await media.image(own?.background ?? null);
			}
		if (charts.length === 0 && request.charts.length > 0)
			throw new InputError(`No difficulty is left. ${[...unsupported].join(' ')}`);
		const {
			title,
			titleOriginal,
			artist,
			artistOriginal,
			source,
			tags,
			genre,
			subtitle,
			previewMs,
			audioLeadInMs,
			svMode,
			soundMode,
			offsetMs,
			od,
			hp
		} = request;
		const result: { files: Written[]; error?: string } = JSON.parse(
			this.#converter.write(
				JSON.stringify({
					target,
					charts,
					title,
					titleOriginal,
					artist,
					artistOriginal,
					...(source !== undefined && { source }),
					...(tags !== undefined && { tags }),
					...(genre !== undefined && { genre }),
					...(subtitle !== undefined && { subtitle }),
					...(previewMs !== undefined && { previewMs }),
					audioLeadInMs,
					svMode,
					soundMode,
					offsetMs,
					od,
					hp
				})
			)
		);
		if (result.error !== undefined) throw new InputError(result.error);

		const full = safeName([artist, title].filter((part) => part.trim()).join(' - '), 'Song');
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
			files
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

/** An audio file of a kind that all games play. */
async function readAudio(input: InputFile) {
	const name = nameOf(input.path);
	const { data, extension } = await readAudioFile(input);
	const stem = name.replace(/\.[^.]*$/, '');
	return { data, name: `${mediaName(stem, 'audio')}.${extension}` };
}

/** The same for a file that was chosen more than once, which gives a new object each time. */
const sameFile = (input: InputFile): unknown =>
	input.file instanceof File
		? `${input.path}\0${input.file.size}\0${input.file.lastModified}`
		: input;

/** The media files that go with the chosen charts, each unpacked once. */
class Media {
	readonly files = new Map<string, Blob>();
	readonly names = new Names();
	#song: Song;
	#folder: string;
	#group: Group;
	#game: Game;
	#taken = new Map<Source, string | null>();
	#added = new Map<unknown, string>();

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

	/** Files of these kinds right in the song's folder, by name. */
	#filesOf(extensions: string[]): Source[] {
		return this.#group.sources
			.filter(
				({ path }) =>
					folderOf(path).toLowerCase() === this.#folder.slice(0, -1).toLowerCase() &&
					extensions.includes(extensionOf(path))
			)
			.sort((a, b) => (a.path.toLowerCase() < b.path.toLowerCase() ? -1 : 1));
	}

	/** Unpacks a file into the output and returns its name there, null if it is damaged. */
	async #take(source: Source): Promise<string | null> {
		const known = this.#taken.get(source);
		if (known !== undefined) return known;
		let name: string | null = null;
		try {
			const data = await source.read();
			name = this.names.take(mediaName(nameOf(source.path), 'file'));
			this.files.set(name, data);
		} catch (error) {
			if (!(error instanceof InputError)) throw error;
		}
		this.#taken.set(source, name);
		return name;
	}

	#findAudio(chart: Chart): Source | undefined {
		let source = this.#find(chart.audio);
		if (!source) {
			const files = this.#filesOf(AUDIO);
			// Etterna plays the first audio file of the folder. Elsewhere only a single one is sure.
			if (this.#game === 'etterna' || files.length === 1) source = files[0];
		}
		return source;
	}

	async audio(chart: Chart): Promise<string | null> {
		const source = this.#findAudio(chart);
		return source ? this.#take(source) : null;
	}

	async audioBlob(chart: Chart): Promise<Blob | null> {
		const source = this.#findAudio(chart);
		return source ? source.read() : null;
	}

	has(reference: string): boolean {
		return this.#find(reference) !== undefined;
	}

	/** Without the file that a chart names, Etterna looks for a picture that is called like one. */
	background(reference: string | null): string | null {
		if (reference && this.#find(reference)) return reference;
		const names = this.#filesOf(PICTURES).map(({ path }) => nameOf(path));
		return names.find((name) => /background.*\.|bg\.[^.]*$/i.test(name)) ?? reference;
	}

	async image(reference: string | null): Promise<string | null> {
		if (!reference) return null;
		const source = this.#find(reference);
		return source ? this.#take(source) : null;
	}

	#storeAdded(input: InputFile, name: string, data: Blob): string {
		const known = this.#added.get(sameFile(input));
		if (known !== undefined) return known;
		const free = this.names.take(name);
		this.files.set(free, data);
		this.#added.set(sameFile(input), free);
		return free;
	}

	async chosenAudio(input: InputFile): Promise<string> {
		const known = this.#added.get(sameFile(input));
		if (known !== undefined) return known;
		const { data, name } = await readAudio(input);
		return this.#storeAdded(input, name, data);
	}

	async chosenPicture(input: InputFile): Promise<string> {
		const known = this.#added.get(sameFile(input));
		if (known !== undefined) return known;
		const { data, name } = await readPicture(input);
		return this.#storeAdded(input, name, data);
	}

	/** Validates a song-level audio choice now and stores it only if at least one chart uses it. */
	async prepareAudio(choice: MediaChoice | undefined): Promise<'keep' | null | (() => string)> {
		if (choice === undefined || choice === 'keep') return 'keep';
		if (choice === null) return null;
		const { data, name } = await readAudio(choice);
		return () => this.#storeAdded(choice, name, data);
	}

	/** Validates a song-level picture choice now and stores it only if at least one chart uses it. */
	async preparePicture(choice: PictureChoice): Promise<'keep' | null | (() => string)> {
		if (choice === 'keep') return 'keep';
		if (choice === null) return null;
		const { data, name } = await readPicture(choice);
		return () => this.#storeAdded(choice, name, data);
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

	async sound(reference: string): Promise<string | null> {
		// osu! takes any audio file of that name, whatever the extension.
		const stem = reference.replace(/\.[^./\\]+$/, '');
		const source =
			this.#find(reference) ??
			AUDIO.map((extension) => this.#find(`${stem}.${extension}`)).find(Boolean);
		if (!source) return null;
		const name = await this.#take(source);
		const file = name === null ? undefined : this.files.get(name);
		if (name !== null && file) this.files.set(name, playable(file));
		return name;
	}
}
