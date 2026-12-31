import {
	HIT_SOUNDS,
	MAP_KEYS,
	OWN_PICTURES,
	OWN_SIZES,
	type Chart,
	type ChartChange,
	type CustomHitSounds,
	type Game,
	type HitSound,
	type InputFile,
	type MediaChoice,
	type PictureChoice,
	type PictureChoices,
	type PictureSource,
	type SkinChanges,
	type SkinInfo,
	type Song,
	type SongChanges,
	type SoundMode,
	type SvMode,
	type Tuning
} from '@watari/convert';
import { unique } from './text.ts';

export const plainFile = ({ path, file }: InputFile): InputFile => ({ path, file });

export const sameTuning = (a: Tuning, b: Tuning): boolean =>
	(Object.keys(a) as (keyof Tuning)[]).every((key) => a[key] === b[key]);

/** Formats milliseconds as `m:ss`, or empty when unset. */
export function formatPreviewTime(ms: number | null): string {
	if (ms === null || !Number.isFinite(ms) || ms < 0) return '';
	const total = Math.floor(ms / 1000);
	return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Parses `m:ss` or seconds, with decimals if there are any, into milliseconds. Null if it is neither. */
export function parsePreviewTime(text: string): number | null {
	const match = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(text.trim());
	if (!match) return null;
	const [minutes, seconds] = [match[1], Number(match[2])];
	if (minutes !== undefined && seconds >= 60) return null;
	const ms = Math.round((Number(minutes ?? 0) * 60 + seconds) * 1000);
	// More does not fit into the files of the games.
	return ms < 2 ** 31 ? ms : null;
}

/** What is wrong with the text of a preview time, in a song of `length` seconds if that is known. Empty is fine. */
export function previewProblem(text: string, length = NaN): string {
	if (!text.trim()) return '';
	const ms = parsePreviewTime(text);
	if (ms === null) return 'Write it like 1:05';
	return ms >= length * 1000 ? `The song ends at ${formatPreviewTime(length * 1000)}` : '';
}

/** The characters of a preview time. */
export const TIME_ONLY = /^[\d:.]*$/;

/** What the number fields take. */
export const NUMBERS = {
	od: { min: 0, max: 10, step: 0.1 },
	hp: { min: 0, max: 10, step: 0.1 },
	offset: { min: -10_000, max: 10_000, step: 1 },
	audioLeadIn: { min: 0, max: 10_000, step: 1 }
} as const;

/** What is wrong with a number. Empty is fine. */
export function numberProblem(value: number | null, key: keyof typeof NUMBERS): string {
	const { min, max, step } = NUMBERS[key];
	if (value === null) return '';
	if (!(value >= min && value <= max)) return `${min} to ${max}`;
	const steps = value / step;
	if (Math.abs(steps - Math.round(steps)) < 1e-6) return '';
	return step === 1 ? 'Only whole numbers' : 'One decimal at most';
}

/** What is wrong with a name that has to be there. */
export const nameProblem = (name: string): string => (name.trim() ? '' : 'Cannot be empty');

/** Whether the title or the artist is there in Latin letters and in its original script. */
export function twoScripts({ charts }: Song): boolean {
	return charts.some(
		(chart) => chart.title !== chart.titleOriginal || chart.artist !== chart.artistOriginal
	);
}

type PictureKind = keyof PictureChoices;

/** What each difficulty has a field for in its own options, once they differ. */
export type OwnText = 'creator' | 'source' | 'genre' | 'tags' | 'preview';

/** What the song says about itself. What the difficulties do not agree on is empty. */
function detailsOf({ charts }: Song) {
	const [first] = charts;
	const same = (key: 'creator' | 'source' | 'tags') =>
		charts.every((chart) => chart[key] === first?.[key]) ? (first?.[key] ?? '') : '';
	return {
		title: first?.title ?? '',
		titleOriginal: first?.titleOriginal ?? '',
		artist: first?.artist ?? '',
		artistOriginal: first?.artistOriginal ?? '',
		subtitle: first?.subtitle ?? '',
		source: same('source'),
		tags: same('tags'),
		creator: same('creator')
	};
}

/** What can be copied from one difficulty to the others. */
export type RowKey = OwnText | 'od' | 'hp' | 'offset' | 'audio' | PictureKind;

/** A file for one difficulty. Its seconds go with it to the others. */
export type OwnAudio = InputFile & { length?: number };

export interface RowEdit {
	chart: Chart;
	picked: boolean;
	name: string;
	od: number | null;
	hp: number | null;
	/** Empty for what the song has one of. */
	creator: string;
	source: string;
	genre: string;
	tags: string;
	preview: string;
	offset: number | null;
	audio: OwnAudio | null;
	background: PictureChoice;
	banner: PictureChoice;
	/** Seconds of the audio that it came with for itself, once they are known. */
	length: number;
}

/** What is chosen for a song. */
export class SongEdit {
	#song: Song;
	rows = $state<RowEdit[]>([]);
	details = $state<ReturnType<typeof detailsOf>>({
		title: '',
		titleOriginal: '',
		artist: '',
		artistOriginal: '',
		subtitle: '',
		source: '',
		tags: '',
		creator: ''
	});
	/** Null while its field is empty. */
	offset = $state<number | null>(0);
	/** Null until they are edited. Etterna has one of both, whatever the difficulties have. */
	preview = $state<string | null>(null);
	genre = $state<string | null>(null);
	/** Per-song overrides when editing inside a batch (null / '' means inherit batch default). */
	od = $state<number | null>(null);
	hp = $state<number | null>(null);
	audioLeadIn = $state<number | null>(null);
	svMode = $state<SvMode | ''>('');
	soundMode = $state<SoundMode | ''>('');
	audio = $state.raw<MediaChoice>('keep');
	pictures = $state.raw<PictureChoices>(OWN_PICTURES);
	/** Seconds of the audio of the song, once they are known. */
	length = $state(NaN);

	constructor(song: Song) {
		this.#song = song;
		this.rows = song.charts.map((chart) => ({
			chart,
			picked: true,
			name: chart.name,
			od: null,
			hp: null,
			offset: null,
			...this.ownTexts(chart),
			audio: null,
			length: NaN,
			...OWN_PICTURES
		}));
		this.details = detailsOf(song);
	}

	#differ(of: (chart: Chart) => unknown): boolean {
		const [first, ...others] = this.#song.charts;
		return others.some((chart) => first && of(chart) !== of(first));
	}

	/** Whether each difficulty has its own in its options, and there is none for the song. */
	isOwn(key: OwnText | 'audio' | PictureKind, target: Game | undefined): boolean {
		if (key === 'background' || key === 'banner') return target !== 'etterna';
		// Etterna has one of these for a song.
		if (target === 'etterna' && key !== 'audio' && key !== 'creator') return false;
		return this.#isOwn(key);
	}

	#isOwn(key: OwnText | 'audio'): boolean {
		// One preview time is of no use to different songs.
		if (key === 'preview')
			return this.#isOwn('audio') || this.#differ(({ previewMs }) => previewMs);
		// Files are found whatever the case of their name.
		return this.#differ((chart) => (key === 'audio' ? chart.audio.toLowerCase() : chart[key]));
	}

	/** What the fields of a difficulty start with. */
	ownTexts(chart: Chart): Record<OwnText, string> {
		const own = (key: Exclude<OwnText, 'preview'>) => (this.#isOwn(key) ? chart[key] : '');
		return {
			creator: own('creator'),
			source: own('source'),
			genre: own('genre'),
			tags: own('tags'),
			preview: this.#isOwn('preview') ? formatPreviewTime(chart.previewMs) : ''
		};
	}

	/** What a difficulty gets. An empty creator is that of the song, or the one it came with. */
	#valueOf(row: RowEdit, key: RowKey) {
		if (key !== 'creator') return row[key];
		return row.creator.trim() || this.details.creator.trim() || row.chart.creator;
	}

	allHave(key: RowKey, from: RowEdit): boolean {
		return this.rows.every((row) => this.#valueOf(row, key) === this.#valueOf(from, key));
	}

	applyToAll(key: RowKey, from: RowEdit) {
		const value = this.#valueOf(from, key);
		for (const row of this.rows) Object.assign(row, { [key]: value });
	}

	/** The first background that the map will have. */
	cover(target: Game | undefined): PictureSource | null {
		const { background } = this.pictures;
		if (target === 'etterna' && background !== 'keep') return background;
		for (const { chart, background: own } of this.picked) {
			if (target && !MAP_KEYS[target].includes(chart.keys)) continue;
			if (target !== 'etterna' && own !== 'keep') {
				if (own) return plainFile(own);
			} else if (chart.background) return { chart: chart.id, kind: 'background' };
		}
		return null;
	}

	/** The difficulties that say what the song has one of. Etterna takes the first that is converted. */
	#speaking(target: Game | undefined): Chart[] {
		return target === 'etterna'
			? this.picked.map(({ chart }) => chart).filter(({ keys }) => MAP_KEYS.etterna.includes(keys))
			: this.#song.charts;
	}

	#songPreview(target: Game | undefined): number | null {
		return this.#speaking(target).find(({ previewMs }) => previewMs !== null)?.previewMs ?? null;
	}

	previewText(target: Game | undefined): string {
		return this.preview ?? formatPreviewTime(this.#songPreview(target));
	}

	/** What the song already has is no edit. */
	setPreview(target: Game | undefined, text: string) {
		this.preview = text === formatPreviewTime(this.#songPreview(target)) ? null : text;
	}

	#songGenre(target: Game | undefined): string {
		return this.#speaking(target)[0]?.genre ?? '';
	}

	genreText(target: Game | undefined): string {
		return this.genre ?? this.#songGenre(target);
	}

	setGenre(target: Game | undefined, text: string) {
		this.genre = text === this.#songGenre(target) ? null : text;
	}

	/** Only one that was edited can be wrong. */
	get previewProblem(): string {
		return this.preview === null ? '' : previewProblem(this.preview, this.length);
	}

	/** What is wrong in the options of a difficulty, of those that the target has. */
	problemsOf(row: RowEdit, target: Game | undefined): Partial<Record<RowKey, string>> {
		const came = this.isOwn('audio', target) ? row.length : this.length;
		const length = row.audio ? row.audio.length : came;
		const edited = row.preview !== this.ownTexts(row.chart).preview;
		const found: [RowKey, string][] = [
			['od', target === 'osu' ? numberProblem(row.od, 'od') : ''],
			['hp', target === 'osu' ? numberProblem(row.hp, 'hp') : ''],
			['offset', numberProblem(row.offset, 'offset')],
			['preview', target !== 'etterna' && edited ? previewProblem(row.preview, length) : '']
		];
		return Object.fromEntries(found.filter(([, problem]) => problem));
	}

	/** The names that the chosen difficulties get. */
	namesFor(target: Game | undefined): Record<number, string> {
		const rows = this.picked.filter(
			({ chart }) => !target || MAP_KEYS[target].includes(chart.keys)
		);
		const names = unique(rows.map(({ name, chart }) => name.trim() || chart.name.trim()));
		return Object.fromEntries(rows.map(({ chart }, i) => [chart.id, names[i] ?? '']));
	}

	/** Where the song starts to play, or one of its difficulties. */
	startOf(target: Game | undefined, row?: RowEdit): number {
		if (row && target !== 'etterna' && row.preview !== this.ownTexts(row.chart).preview)
			return parsePreviewTime(row.preview) ?? 0;
		if (this.preview !== null && !this.isOwn('preview', target))
			return parsePreviewTime(this.preview) ?? 0;
		return (row ? row.chart.previewMs : this.#songPreview(target)) ?? 0;
	}

	get picked() {
		return this.rows.filter((row) => row.picked);
	}

	get changed(): boolean {
		return (
			this.songChanged ||
			this.rows.some((row) => {
				const own = this.ownTexts(row.chart);
				return (
					!row.picked ||
					row.name !== row.chart.name ||
					row.od !== null ||
					row.hp !== null ||
					row.offset !== null ||
					row.audio !== null ||
					row.background !== 'keep' ||
					row.banner !== 'keep' ||
					Object.entries(own).some(([key, value]) => row[key as OwnText] !== value)
				);
			})
		);
	}

	/** What is not in the options of a difficulty. */
	get songChanged(): boolean {
		const own = detailsOf(this.#song);
		return (
			Object.entries(own).some(([key, value]) => this.details[key as keyof typeof own] !== value) ||
			!!this.offset ||
			this.preview !== null ||
			this.genre !== null ||
			this.od !== null ||
			this.hp !== null ||
			this.audioLeadIn !== null ||
			this.svMode !== '' ||
			this.soundMode !== '' ||
			this.audio !== 'keep' ||
			Object.values(this.pictures).some((choice) => choice !== 'keep')
		);
	}

	resetSong() {
		this.details = detailsOf(this.#song);
		this.offset = 0;
		this.preview = null;
		this.genre = null;
		this.od = null;
		this.hp = null;
		this.audioLeadIn = null;
		this.svMode = '';
		this.soundMode = '';
		this.audio = 'keep';
		this.pictures = OWN_PICTURES;
	}

	changes(target: Game | undefined): SongChanges {
		const { source, tags, subtitle, creator, ...names } = $state.snapshot(this.details);
		const own = detailsOf(this.#song);
		const [title, artist] = [names.title.trim(), names.artist.trim()];
		// One title in the form stands for both scripts, as it does for one that is empty.
		const scripts = twoScripts(this.#song);
		const details = {
			title,
			artist,
			titleOriginal: (scripts && names.titleOriginal.trim()) || title,
			artistOriginal: (scripts && names.artistOriginal.trim()) || artist
		};
		const plainMedia = (choice: MediaChoice): MediaChoice =>
			choice && typeof choice === 'object' ? plainFile(choice) : choice;
		const plainPicture = (picture: InputFile | null) => picture && plainFile(picture);
		const charts: ChartChange[] = this.picked.map((row) => {
			const was = this.ownTexts(row.chart);
			return {
				id: row.chart.id,
				name: row.name.trim() || row.chart.name,
				...(row.creator.trim() && { creator: row.creator.trim() }),
				...(row.source !== was.source && { source: row.source }),
				...(row.tags !== was.tags && { tags: row.tags }),
				...(row.genre !== was.genre && { genre: row.genre }),
				...(row.od !== null && { od: row.od }),
				...(row.hp !== null && { hp: row.hp }),
				...(row.offset !== null &&
					!numberProblem(row.offset, 'offset') && { offsetMs: row.offset }),
				...(row.preview.trim() !== was.preview && { previewMs: parsePreviewTime(row.preview) }),
				...(row.audio && { audio: plainFile(row.audio) }),
				...(row.background !== 'keep' && { background: plainPicture(row.background) }),
				...(row.banner !== 'keep' && { banner: plainPicture(row.banner) })
			};
		});
		const previewMs =
			this.preview !== null &&
			!this.isOwn('preview', target) &&
			this.preview !== formatPreviewTime(this.#songPreview(target))
				? parsePreviewTime(this.preview)
				: undefined;
		return {
			charts,
			...details,
			// Those that were not touched stay as each difficulty has them.
			...(source !== own.source && { source }),
			...(tags !== own.tags && { tags }),
			...(this.genre !== null && !this.isOwn('genre', target) && { genre: this.genre }),
			...(subtitle !== own.subtitle && { subtitle }),
			creator: creator.trim() || null,
			offsetMs: this.offset ?? 0,
			...(previewMs !== undefined && { previewMs }),
			...(this.od !== null && { od: this.od }),
			...(this.hp !== null && { hp: this.hp }),
			...(this.audioLeadIn !== null && { audioLeadInMs: this.audioLeadIn }),
			...(this.svMode !== '' && { svMode: this.svMode }),
			...(this.soundMode !== '' && { soundMode: this.soundMode }),
			audio: plainMedia(this.audio),
			// The others have them in the options of each difficulty.
			background: target === 'etterna' ? plainMedia(this.pictures.background) : 'keep',
			banner: target === 'etterna' ? plainMedia(this.pictures.banner) : 'keep'
		};
	}
}

/** What is chosen for a skin. */
export class SkinEdit {
	#skin: SkinInfo;
	name = $state('');
	author = $state('');
	rhythm = $state(0);
	percy = $state<NonNullable<SkinChanges['percy']>>('lazer');
	sizes = $state({ ...OWN_SIZES });
	/** Empty for those that the skin has first. */
	hitSounds = $state<NonNullable<SkinChanges['hitSounds']> | ''>('');
	customHitSounds = $state<Record<HitSound, InputFile | null>>({
		hit: null,
		whistle: null,
		finish: null,
		clap: null
	});
	layouts = $state<(SkinInfo['layouts'][number] & { picked: boolean })[]>([]);

	constructor(skin: SkinInfo) {
		this.#skin = skin;
		this.name = skin.name;
		this.author = skin.author;
		this.layouts = skin.layouts.map(({ keys, tuning }) => ({
			keys,
			tuning: { ...tuning },
			picked: true
		}));
	}

	get picked() {
		return this.layouts.filter((layout) => layout.picked);
	}

	get changed(): boolean {
		return (
			this.name !== this.#skin.name ||
			this.author !== this.#skin.author ||
			this.rhythm !== 0 ||
			this.percy !== 'lazer' ||
			this.sizes.judgement !== OWN_SIZES.judgement ||
			this.sizes.combo !== OWN_SIZES.combo ||
			(this.hitSounds === 'custom'
				? Object.values(this.customHitSounds).some(Boolean)
				: this.hitSounds !== '') ||
			this.layouts.some(({ picked, tuning }, i) => {
				const own = this.#skin.layouts[i]?.tuning;
				return !picked || !own || !sameTuning(own, tuning);
			})
		);
	}

	changes(): SkinChanges {
		const custom: CustomHitSounds = {};
		if (this.hitSounds === 'custom') {
			for (const slot of HIT_SOUNDS) {
				const input = this.customHitSounds[slot];
				if (input) custom[slot] = plainFile(input);
			}
		}
		return {
			name: this.name,
			author: this.author,
			rhythm: this.rhythm,
			percy: this.percy,
			sizes: $state.snapshot(this.sizes),
			...(this.hitSounds && { hitSounds: this.hitSounds }),
			...(Object.keys(custom).length > 0 && { customHitSounds: custom }),
			layouts: $state.snapshot(this.picked).map(({ keys, tuning }) => ({ keys, tuning }))
		};
	}
}
