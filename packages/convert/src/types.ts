import type { Colour, HitSound, Sizes, SoundSet, Tuning } from './skin/model.ts';

export type Game = 'osu' | 'quaver' | 'etterna' | 'malody';

const UP_TO_TEN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
/** The key counts Watari writes for a game. Etterna has no mode for the others. */
export const MAP_KEYS: Record<Game, readonly number[]> = {
	osu: UP_TO_TEN,
	quaver: UP_TO_TEN,
	etterna: [4, 5, 6, 7, 8],
	malody: UP_TO_TEN
};
/** The key counts of the skins Watari writes for a game. */
export const SKIN_KEYS: Record<Game, readonly number[]> = {
	osu: UP_TO_TEN,
	quaver: UP_TO_TEN,
	etterna: [4, 7],
	malody: UP_TO_TEN
};

/** Malody 4.3.7 opens `.msz` skins, the current game `.msp` skins. */
export type MalodyVersion = '4.3.7' | 'V';
/** Malody V has no mode with fewer keys. */
const FROM_FOUR = UP_TO_TEN.slice(3);

export function skinKeys(target: Game, malody: MalodyVersion = '4.3.7'): readonly number[] {
	return target === 'malody' && malody === 'V' ? FROM_FOUR : SKIN_KEYS[target];
}

/** How scroll velocity changes are written. */
export type SvMode = 'sv' | 'const';
/** Which hit sounds and keysounds are kept in the output. */
export type SoundMode = 'both' | 'hitsounds' | 'keysounds' | 'none';

/** A difficulty that can be converted. */
export interface Chart {
	id: number;
	game: Game;
	keys: number;
	title: string;
	titleOriginal: string;
	artist: string;
	artistOriginal: string;
	subtitle: string;
	source: string;
	tags: string;
	genre: string;
	creator: string;
	name: string;
	audio: string;
	background: string | null;
	banner: string | null;
	previewMs: number | null;
	audioLeadInMs: number;
	od: number | null;
	hp: number | null;
	sounds: string[];
	/** All of them, with the holds and the mines. */
	notes: number;
	holds: number;
	mines: number;
	lengthMs: number;
	bpmMin: number;
	bpmMax: number;
}

/** Something in the input that will not be converted, and why. */
export interface Skipped {
	name: string;
	reason: string;
	/** The file cannot be read at all. */
	broken?: true;
}

/** The difficulties of one folder of the input. */
export interface Song {
	id: number;
	game: Game;
	folder: string;
	charts: Chart[];
	/** About how large its media is, by what the archive says. */
	bytes: number;
}

/** A skin that can be converted. */
export interface SkinInfo {
	id: number;
	game: Game;
	folder: string;
	name: string;
	author: string;
	layouts: { keys: number; tuning: Tuning }[];
	/** Notes have a colour for each rhythm, see RHYTHMS. */
	byRhythm: boolean;
	hitSounds: boolean;
	/** Which sets of osu! they are in. */
	soundSets: SoundSet[];
}

export type CustomHitSounds = Partial<Record<HitSound, InputFile>>;

export interface SkinRequest {
	skin: number;
	target: Game;
	name: string;
	author: string;
	/** The chosen key counts, with what the sliders say. */
	layouts: { keys: number; tuning: Tuning }[];
	/** Which of RHYTHMS colours the notes of a game that has only one colour per column. */
	rhythm: number;
	/** Their own if this is left out. */
	sizes?: Sizes;
	/** Which set to take hit sounds from first, custom files, or none at all. The first of the skin if it is left out. */
	hitSounds?: SoundSet | 'none' | 'custom';
	/** Custom hit sound overrides used when `hitSounds` is `'custom'`. */
	customHitSounds?: CustomHitSounds;
	/** For Malody only, 4.3.7 if it is left out. */
	malody?: MalodyVersion;
	/**
	 * How holds that end early in the skin do so in Etterna: as in osu!lazer, which it is if left out,
	 * as in osu!stable, or not at all. Malody 4.3.7 gets the same for the first two.
	 */
	percy?: 'lazer' | 'stable' | 'full';
}

type Picture = ImageBitmap | null;
interface Box {
	image: Picture;
	height: number;
	bottom: number;
}
interface Piece {
	image: Picture;
	height: number;
}

/** One key count of a skin, ready to be drawn. The numbers mean the same as in `Layout`. */
export interface Look {
	keys: number;
	tuning: Tuning;
	/** Whether holds end early in any key count of the skin. */
	percy: boolean;
	width: number;
	padding: number;
	/** Whether pictures are turned over when notes go up. */
	flipNotes: boolean;
	flipTails: boolean;
	columns: {
		x: number;
		width: number;
		note: Piece;
		head: Piece;
		body: Picture;
		tail: Piece | null;
		/** How far below the middle of the end the body stops, and what is drawn on it there. */
		drop: number;
		cap: Piece | null;
		receptor: Box;
		pressed: Box;
		background: Colour | null;
		light: Colour | null;
	}[];
	backdrop: { image: Picture; alpha: number } | null;
	lines: { widths: number[]; colour: Colour } | null;
	left: { image: Picture; width: number } | null;
	right: { image: Picture; width: number } | null;
	hint: { image: Picture; height: number; y: number } | null;
	hitLine: Colour | null;
	light: Box | null;
	judgement: {
		image: Picture;
		width: number;
		height: number;
		/** Height of the largest judgement of the skin. */
		largest: number;
	} | null;
	combo: {
		overlap: number;
		digits: { image: Picture; width: number; height: number }[];
	} | null;
}

export interface Opened {
	songs: Song[];
	skins: SkinInfo[];
	skipped: Skipped[];
}

/** What is chosen for the maps of a game because the others have nothing like it. */
export interface MapSettings {
	/** Judgement settings of osu!, from 0 to 10. */
	od: number;
	hp: number;
	/** Audio lead-in for osu!, in ms. */
	audioLeadInMs: number;
	/** The pack in Etterna that the songs go into. */
	pack: string;
	svMode: SvMode;
	soundMode: SoundMode;
}
/** What counts for everything in a batch. */
export type BatchSettings = MapSettings & Pick<SkinRequest, 'malody'>;
export const MAP_DEFAULTS: MapSettings = {
	od: 8,
	hp: 8,
	audioLeadInMs: 0,
	pack: 'Watari',
	svMode: 'sv',
	soundMode: 'both'
};

/** A media file for all difficulties, null for none, `keep` for what each has. */
export type MediaChoice = InputFile | 'keep' | null;
/** A picture for all difficulties, null for none, `keep` for what each has. */
export type PictureChoice = MediaChoice;
export interface PictureChoices {
	background: PictureChoice;
	/** osu! has none. */
	banner: PictureChoice;
}
export const OWN_PICTURES: PictureChoices = { background: 'keep', banner: 'keep' };

/** A picture to show: a new one, or what a difficulty has. */
export type PictureSource = InputFile | { chart: number; kind: keyof PictureChoices };
/** An audio file to decode or preview: a new one, or what a difficulty has. */
export type AudioSource = InputFile | { chart: number };

/** One difficulty in a conversion request, with optional per-difficulty overrides. */
export interface ChartChange {
	id: number;
	name: string;
	creator?: string | null | undefined;
	source?: string | undefined;
	tags?: string | undefined;
	genre?: string | undefined;
	od?: number | null | undefined;
	hp?: number | null | undefined;
	offsetMs?: number | null | undefined;
	previewMs?: number | null | undefined;
	audio?: InputFile | null | undefined;
	/** A new picture, or null for none. Etterna has one of each for a song. */
	background?: InputFile | null | undefined;
	banner?: InputFile | null | undefined;
}

export interface ConvertRequest extends MapSettings, PictureChoices {
	song: number;
	target: Game;
	/** The chosen difficulties and their names and overrides. */
	charts: ChartChange[];
	title: string;
	titleOriginal: string;
	artist: string;
	artistOriginal: string;
	source?: string | undefined;
	tags?: string | undefined;
	genre?: string | undefined;
	subtitle?: string | undefined;
	/** Replaces every difficulty's own preview point when set; `null` clears it. */
	previewMs?: number | null | undefined;
	/** Audio for all difficulties, null for none, `keep` (or omitted) for what each has. */
	audio?: MediaChoice | undefined;
	/** Replaces every difficulty's own creator when it is set. */
	creator: string | null;
	/** Positive makes the notes later. */
	offsetMs: number;
}

export interface Converted {
	fileName: string;
	file: Blob;
}

export interface AudioTrack {
	file: Blob;
	length: number;
}

/** Song settings that can be set at the batch level and overridden per song. */
type SongOverridable = Omit<MapSettings, 'pack'>;
/** What is chosen for one song or skin, apart from what counts for all maps. */
export type SongChanges = Omit<ConvertRequest, 'song' | 'target' | keyof MapSettings> &
	Partial<SongOverridable>;
export type SkinChanges = Omit<SkinRequest, 'skin' | 'target' | 'malody'>;

/** A song or a skin to convert together with others, as it is unless it has changes. Both are numbers of `Opened`. */
export type BatchItem =
	| { song: number; changes?: SongChanges | undefined }
	| { skin: number; changes?: SkinChanges | undefined };

/** What became of one item of a batch. */
export interface BatchEntry {
	item: BatchItem;
	/** Why it is not in the archive, null if it is. */
	problem: string | null;
}

export interface Batch {
	fileName: string;
	/** Null if nothing could be converted. */
	file: Blob | null;
	entries: BatchEntry[];
}

/** How far something is that takes a while. */
export type Progress = (done: number, total: number) => void;

/** A file dropped on the page. `path` includes its folders if it came with any. */
export interface InputFile {
	path: string;
	file: Blob;
}

/** An error whose message is meant for the user. */
export class InputError extends Error {
	override name = 'InputError';
}

/** What the page asks for is gone, since the worker crashed and a new one started without the files. */
export const GONE = 'Failed';

/** What was asked for is not wanted any more, since other files are opened. */
export class Cancelled extends InputError {}
