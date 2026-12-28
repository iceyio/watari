import {
	HIT_SOUNDS,
	OWN_PICTURES,
	OWN_SIZES,
	type Chart,
	type ChartChange,
	type CustomHitSounds,
	type HitSound,
	type InputFile,
	type MediaChoice,
	type PictureChoices,
	type SkinChanges,
	type SkinInfo,
	type Song,
	type SongChanges,
	type SoundMode,
	type SvMode,
	type Tuning
} from '@watari/convert';

const plainFile = ({ path, file }: InputFile): InputFile => ({ path, file });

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

/** What is wrong with the text of a preview time. Empty is fine. */
export const previewProblem = (text: string): string =>
	text.trim() && parsePreviewTime(text) === null ? 'Write the time as 1:05.' : '';

/** Whole milliseconds within what the fields allow, which the browser only checks while they are shown. */
export const wholeMs = (ms: number, least = -10_000): number =>
	Math.min(10_000, Math.max(least, Math.round(ms)));

/** Whether the title or the artist is there in Latin letters and in its original script. */
export function twoScripts({ charts }: Song): boolean {
	return charts.some(
		(chart) => chart.title !== chart.titleOriginal || chart.artist !== chart.artistOriginal
	);
}

/** What the song says about itself. Empty is what each difficulty can have its own of, if they differ. */
function detailsOf({ charts }: Song) {
	const [first] = charts;
	const same = (key: 'creator' | 'source' | 'tags' | 'genre') =>
		charts.every((chart) => chart[key] === first?.[key]) ? (first?.[key] ?? '') : '';
	return {
		title: first?.title ?? '',
		titleOriginal: first?.titleOriginal ?? '',
		artist: first?.artist ?? '',
		artistOriginal: first?.artistOriginal ?? '',
		subtitle: first?.subtitle ?? '',
		source: same('source'),
		tags: same('tags'),
		genre: same('genre'),
		creator: same('creator')
	};
}

export interface RowEdit {
	chart: Chart;
	picked: boolean;
	name: string;
	od: number | null;
	hp: number | null;
	creator: string;
	offset: number | null;
	preview: string;
	audio: InputFile | null;
	background: InputFile | null;
	banner: InputFile | null;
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
		genre: '',
		creator: ''
	});
	/** Null while its field is empty. */
	offset = $state<number | null>(0);
	preview = $state('');
	previewEdited = $state(false);
	/** Per-song overrides when editing inside a batch (null / '' means inherit batch default). */
	od = $state<number | null>(null);
	hp = $state<number | null>(null);
	audioLeadIn = $state<number | null>(null);
	svMode = $state<SvMode | ''>('');
	soundMode = $state<SoundMode | ''>('');
	audio = $state.raw<MediaChoice>('keep');
	pictures = $state.raw<PictureChoices>(OWN_PICTURES);

	constructor(song: Song) {
		this.#song = song;
		this.rows = song.charts.map((chart) => ({
			chart,
			picked: true,
			name: chart.name,
			od: null,
			hp: null,
			creator: '',
			offset: null,
			preview: '',
			audio: null,
			background: null,
			banner: null
		}));
		this.details = detailsOf(song);
		const [first] = song.charts;
		const samePreview = song.charts.every((chart) => chart.previewMs === first?.previewMs);
		this.preview = samePreview ? formatPreviewTime(first?.previewMs ?? null) : '';
	}

	setPreview(text: string) {
		this.preview = text;
		this.previewEdited = true;
	}

	get picked() {
		return this.rows.filter((row) => row.picked);
	}

	get changed(): boolean {
		const own = detailsOf(this.#song);
		return (
			this.rows.some(
				({ chart, picked, name, od, hp, creator, offset, preview, audio, background, banner }) =>
					!picked ||
					name !== chart.name ||
					od !== null ||
					hp !== null ||
					creator.trim() !== '' ||
					offset !== null ||
					preview.trim() !== '' ||
					audio !== null ||
					background !== null ||
					banner !== null
			) ||
			Object.entries(own).some(([key, value]) => this.details[key as keyof typeof own] !== value) ||
			!!this.offset ||
			this.previewEdited ||
			this.od !== null ||
			this.hp !== null ||
			this.audioLeadIn !== null ||
			this.svMode !== '' ||
			this.soundMode !== '' ||
			this.audio !== 'keep' ||
			Object.values(this.pictures).some((choice) => choice !== 'keep')
		);
	}

	changes(): SongChanges {
		const { source, tags, genre, subtitle, ...details } = $state.snapshot(this.details);
		const own = detailsOf(this.#song);
		// One title in the form stands for both scripts.
		const both = twoScripts(this.#song)
			? {}
			: { titleOriginal: details.title, artistOriginal: details.artist };
		const plainMedia = (choice: MediaChoice): MediaChoice =>
			choice && typeof choice === 'object' ? plainFile(choice) : choice;
		const charts: ChartChange[] = this.picked.map((row) => {
			const parsedPreview = parsePreviewTime(row.preview);
			return {
				id: row.chart.id,
				name: row.name,
				...(row.creator.trim() && { creator: row.creator.trim() }),
				...(row.od !== null && { od: row.od }),
				...(row.hp !== null && { hp: row.hp }),
				...(row.offset !== null && { offsetMs: wholeMs(row.offset) }),
				...(parsedPreview !== null && { previewMs: parsedPreview }),
				...(row.audio && { audio: plainFile(row.audio) }),
				...(row.background && { background: plainFile(row.background) }),
				...(row.banner && { banner: plainFile(row.banner) })
			};
		});
		// One that cannot be read changes nothing, and only an empty one takes the preview away.
		const previewMs =
			this.previewEdited && !previewProblem(this.preview)
				? parsePreviewTime(this.preview)
				: undefined;
		return {
			charts,
			...details,
			...both,
			// Those that were not touched stay as each difficulty has them.
			...(source !== own.source && { source }),
			...(tags !== own.tags && { tags }),
			...(genre !== own.genre && { genre }),
			...(subtitle !== own.subtitle && { subtitle }),
			creator: details.creator.trim() || null,
			offsetMs: wholeMs(this.offset ?? 0),
			...(previewMs !== undefined && { previewMs }),
			...(this.od !== null && { od: this.od }),
			...(this.hp !== null && { hp: this.hp }),
			...(this.audioLeadIn !== null && { audioLeadInMs: wholeMs(this.audioLeadIn, 0) }),
			...(this.svMode !== '' && { svMode: this.svMode }),
			...(this.soundMode !== '' && { soundMode: this.soundMode }),
			audio: plainMedia(this.audio),
			background: plainMedia(this.pictures.background),
			banner: plainMedia(this.pictures.banner)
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
