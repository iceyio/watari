import {
	OWN_PICTURES,
	OWN_SIZES,
	type Chart,
	type PictureChoices,
	type SkinChanges,
	type SkinInfo,
	type Song,
	type SongChanges,
	type Tuning
} from '@watari/convert';

export const sameTuning = (a: Tuning, b: Tuning): boolean =>
	(Object.keys(a) as (keyof Tuning)[]).every((key) => a[key] === b[key]);

/** Whether the title or the artist is there in Latin letters and in its original script. */
export function twoScripts({ charts }: Song): boolean {
	return charts.some(
		(chart) => chart.title !== chart.titleOriginal || chart.artist !== chart.artistOriginal
	);
}

/** What the song says about itself. The creator is empty if the difficulties have several. */
function detailsOf({ charts }: Song) {
	const [first] = charts;
	const same = new Set(charts.map((chart) => chart.creator)).size === 1;
	return {
		title: first?.title ?? '',
		titleOriginal: first?.titleOriginal ?? '',
		artist: first?.artist ?? '',
		artistOriginal: first?.artistOriginal ?? '',
		creator: (same && first?.creator) || ''
	};
}

/** What is chosen for a song. */
export class SongEdit {
	#song: Song;
	rows = $state<{ chart: Chart; picked: boolean; name: string }[]>([]);
	details = $state<ReturnType<typeof detailsOf>>({
		title: '',
		titleOriginal: '',
		artist: '',
		artistOriginal: '',
		creator: ''
	});
	/** Null while its field is empty. */
	offset = $state<number | null>(0);
	pictures = $state.raw<PictureChoices>(OWN_PICTURES);

	constructor(song: Song) {
		this.#song = song;
		this.rows = song.charts.map((chart) => ({ chart, picked: true, name: chart.name }));
		this.details = detailsOf(song);
	}

	get picked() {
		return this.rows.filter((row) => row.picked);
	}

	get changed(): boolean {
		const own = detailsOf(this.#song);
		return (
			this.rows.some(({ chart, picked, name }) => !picked || name !== chart.name) ||
			Object.entries(own).some(([key, value]) => this.details[key as keyof typeof own] !== value) ||
			!!this.offset ||
			Object.values(this.pictures).some((choice) => choice !== 'keep')
		);
	}

	changes(): SongChanges {
		const details = $state.snapshot(this.details);
		// One title in the form stands for both scripts.
		const both = twoScripts(this.#song)
			? {}
			: { titleOriginal: details.title, artistOriginal: details.artist };
		return {
			charts: this.picked.map(({ chart, name }) => ({ id: chart.id, name })),
			...details,
			...both,
			creator: details.creator.trim() || null,
			offsetMs: Math.round(this.offset ?? 0),
			...this.pictures
		};
	}
}

/** What is chosen for a skin. */
export class SkinEdit {
	#skin: SkinInfo;
	name = $state('');
	author = $state('');
	rhythm = $state(0);
	sizes = $state({ ...OWN_SIZES });
	/** Empty for those that the skin has first. */
	hitSounds = $state<NonNullable<SkinChanges['hitSounds']> | ''>('');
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
			this.sizes.judgement !== OWN_SIZES.judgement ||
			this.sizes.combo !== OWN_SIZES.combo ||
			this.hitSounds !== '' ||
			this.layouts.some(({ picked, tuning }, i) => {
				const own = this.#skin.layouts[i]?.tuning;
				return !picked || !own || !sameTuning(own, tuning);
			})
		);
	}

	changes(): SkinChanges {
		return {
			name: this.name,
			author: this.author,
			rhythm: this.rhythm,
			sizes: $state.snapshot(this.sizes),
			...(this.hitSounds && { hitSounds: this.hitSounds }),
			layouts: $state.snapshot(this.picked).map(({ keys, tuning }) => ({ keys, tuning }))
		};
	}
}
