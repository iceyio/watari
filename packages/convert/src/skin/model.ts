/**
 * The neutral skin. Every reader fills it in and every writer starts from it, so a new game needs
 * one reader and one writer.
 *
 * Lengths are in units of a screen that is 768 high, the size both osu! and Quaver lay their skins
 * out in. y counts down from the top of the screen, and notes fall down. What is stored is what the
 * source game shows, never its settings: a receptor has a height and a place, not a file size.
 */
import type { Game } from '../types.ts';
import type { Layer } from './image.ts';

export const SCREEN_WIDTH = (768 * 16) / 9;

/** Red, green, blue and alpha from 0 to 255. */
export type Colour = readonly [number, number, number, number];

/** A picture that has not been decoded. Its size is in pixels. */
export interface Art {
	/** Where it comes from, for messages. */
	name: string;
	width: number;
	height: number;
	file?: Blob;
	/** The part of the file that is the picture, when it is a sheet or needs repainting anyway. */
	crop?: { x: number; y: number };
	/** Several pictures on top of each other, in place of a file. In pixels of `width` by `height`. */
	parts?: { width: number; height: number; layers: Layer[] };
	/** Watari draws this itself when the source game would use its own art. */
	shape?: Shape;
	colour?: Colour;
	/** Degrees clockwise. The picture keeps its box. */
	turn?: number;
	/** Top and bottom swapped, after the turn. */
	flip?: boolean;
	/** 2 for an @2x picture of osu!, which is drawn at half its size. */
	density: number;
}

export type Shape = 'fill' | 'bar' | 'circle' | 'arrow';

/** A list with at least one entry. */
export type Some<T> = [T, ...T[]];

export function mapSome<T, U>([first, ...rest]: Some<T>, change: (value: T) => U): Some<U> {
	return [change(first), ...rest.map(change)];
}

/** Frames of an animation, or a single picture. */
export interface Strip {
	frames: Some<Art>;
	/** Milliseconds per frame. */
	ms: number;
}

/** A picture as wide as its column. */
export interface Placed {
	art: Art;
	height: number;
	/** Its lower edge. */
	bottom: number;
}

/**
 * The note values a rhythm-coloured skin tells apart, in the order Quaver and Etterna share. A skin
 * coloured by column has only the first.
 */
export const RHYTHMS = [
	'4th',
	'8th',
	'12th',
	'16th',
	'24th',
	'32nd',
	'48th',
	'64th',
	'192nd'
] as const;

export interface Column {
	width: number;
	/** Space to the next column. */
	gap: number;
	/** One entry, or one for each of RHYTHMS. Drawn as wide as the column. */
	note: Some<Strip>;
	head: Some<Strip>;
	/** Drawn from the middle of the head to the middle of the end. */
	body: Strip;
	/** Height of the whole picture of the body, if it is far longer than a hold. Its top is at the end. */
	bodyHeight?: number | undefined;
	/** The way up it is drawn when notes fall down. Null if holds have no end. */
	tail: Art | null;
	/** The picture starts above its middle, where the body ends. */
	halfTail?: boolean;
	/** How far below the middle of the end the body stops, if the hold ends early. */
	drop?: number;
	/** A picture that is drawn on the end of the body then. */
	cap?: { art: Art; height: number } | null;
	receptor: Placed;
	pressed: Placed;
	/** Units per pixel of the hit lighting. */
	tapScale: number;
	holdScale: number;
	/** What lies behind the notes. */
	background: Colour | null;
	/** Tint of the column light, null if it does not light up. */
	light: Colour | null;
}

export interface Layout {
	keys: number;
	columns: Column[];
	/** Middle of the stage, from the middle of the screen. */
	centre: number;
	/** Where the lower edge of a note is when it should be hit. */
	hitY: number;
	/** Notes are as high as if they were this wide. */
	noteBase: number;
	scroll: 'down' | 'up';
	receptorsOnTop: boolean;
	/** Whether pictures are turned over when notes go up. */
	flipNotes: boolean;
	flipTails: boolean;
	/** Bodies repeat their picture instead of stretching it. */
	bodyRepeats: boolean;
	comboY: number;
	judgementY: number;
	barLine: Colour | null;
	/** Lines at the edges of the columns, one more than there are columns. */
	lines: { widths: number[]; colour: Colour } | null;
	/** A picture across the stage behind the notes. */
	backdrop: { art: Art; alpha: number } | null;
	/** Pictures beside the stage, as high as the screen. */
	left: { art: Art; width: number } | null;
	right: { art: Art; width: number } | null;
	/** Space between the outer columns and those pictures. */
	padding: number;
	/** A picture across the stage at the hit position. y is its middle, from the hit position. */
	hint: { art: Art; height: number; y: number } | null;
	/** A thin line at the hit position. */
	hitLine: Colour | null;
	light: { art: Art; height: number; bottom: number } | null;
	/** Hit lighting. Its middle is at these offsets from the middle of the column at the hit line. */
	tap: Strip | null;
	hold: Strip | null;
	glow: { x: number; y: number };
}

/** From best to worst. Malody has four, the other games six. */
export const RANKS = ['marvellous', 'perfect', 'great', 'good', 'okay', 'miss'] as const;
export type Rank = (typeof RANKS)[number];

export interface Digits {
	/** 0 to 9, `percent` and `dot`. */
	glyphs: Map<string, { art: Art; height: number }>;
	/** How far each picture reaches over the next. */
	overlap: number;
}

export type Extra =
	| 'cursor'
	| 'pause-continue'
	| 'pause-retry'
	| 'pause-back'
	| 'pause-background'
	| 'health-background'
	| 'health-foreground'
	| 'grade-x'
	| 'grade-ss'
	| 'grade-s'
	| 'grade-a'
	| 'grade-b'
	| 'grade-c'
	| 'grade-d';

export const HIT_SOUNDS = ['hit', 'clap', 'whistle', 'finish'] as const;
export type HitSound = (typeof HIT_SOUNDS)[number];
export type Sound = HitSound | 'miss';
export type Sounds = Map<Sound, { file: Blob; extension: string }>;
/** osu! has three of each hit sound, and the map says which one a note takes. */
export const SOUND_SETS = ['normal', 'soft', 'drum'] as const;
export type SoundSet = (typeof SOUND_SETS)[number];

/**
 * Judgements, digits and extras belong to the whole skin. In Etterna they are part of a theme
 * rather than of a noteskin, so a reader may leave them empty.
 */
export interface Skin {
	game: Game;
	name: string;
	author: string;
	layouts: Layout[];
	judgements: Map<Rank, { strip: Strip; height: number }>;
	combo: Digits | null;
	score: Digits | null;
	extras: Map<Extra, Art>;
	sounds: Sounds;
	/** The hit sounds of osu! by set, for those that the skin has. `sounds` is a choice from them. */
	soundSets?: Map<SoundSet, Sounds>;
	cursorCentred: boolean;
}

export function stageWidth({ columns }: Layout): number {
	return columns.reduce(
		(sum, { width, gap }, i) => sum + width + (i < columns.length - 1 ? gap : 0),
		0
	);
}

/** Left edges of the columns, from the left edge of the first. */
export function columnEdges({ columns }: Layout): number[] {
	let x = 0;
	return columns.map(({ width, gap }) => {
		const left = x;
		x += width + gap;
		return left;
	});
}

export const top = ({ height, bottom }: Placed): number => bottom - height;

/** What can be changed per key count. */
export interface Tuning {
	hitY: number;
	/** Mean width of the columns. */
	columnWidth: number;
	judgementY: number;
	comboY: number;
	/** Mean space between the columns. */
	spacing: number;
	/** Middle of the stage, from the middle of the screen. */
	centre: number;
	scroll: Layout['scroll'];
	receptorsOnTop: boolean;
}

/** The hit positions osu! accepts, and what is sensible for the others. */
export const TUNING_LIMITS = {
	hitY: [384, 768],
	columnWidth: [24, 160],
	judgementY: [0, 768],
	comboY: [0, 768],
	spacing: [0, 40],
	centre: [-480, 480]
} as const;
/** The sliders among them. */
export const TUNABLE = [
	'hitY',
	'columnWidth',
	'judgementY',
	'comboY',
	'spacing',
	'centre'
] as const;

/** Sizes of the judgements and the combo in percent of their own, for all key counts. */
export interface Sizes {
	judgement: number;
	combo: number;
}
export const OWN_SIZES: Sizes = { judgement: 100, combo: 100 };
export const SIZE_LIMITS = [50, 200] as const;
/** Height of the largest judgement that Quaver draws. */
export const QUAVER_JUDGEMENT = 255;

export function resized(skin: Skin, sizes: Sizes): Skin {
	const [judgement, combo] = [sizes.judgement / 100, sizes.combo / 100];
	return {
		...skin,
		judgements: new Map(
			[...skin.judgements].map(([rank, { strip, height }]) => [
				rank,
				{ strip, height: height * judgement }
			])
		),
		combo: skin.combo && {
			overlap: skin.combo.overlap * combo,
			glyphs: new Map(
				[...skin.combo.glyphs].map(([glyph, { art, height }]) => [
					glyph,
					{ art, height: height * combo }
				])
			)
		}
	};
}

export function meanWidth({ columns }: Layout): number {
	return columns.reduce((sum, { width }) => sum + width, 0) / columns.length;
}

/** The space after the last column does not count. */
function meanGap({ columns }: Layout): number {
	const gaps = columns.slice(0, -1).map(({ gap }) => gap);
	return gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
}

export function tuningOf(layout: Layout): Tuning {
	const { hitY, judgementY, comboY, centre, scroll, receptorsOnTop } = layout;
	return {
		...{ hitY, columnWidth: meanWidth(layout), judgementY, comboY },
		...{ spacing: meanGap(layout), centre, scroll, receptorsOnTop }
	};
}

/** Gaps of different widths keep their proportions, so that columns side by side stay so. */
export function spaced(gap: number, mean: number, spacing: number): number {
	if (spacing === mean) return gap;
	return mean > 0 ? (gap * spacing) / mean : spacing;
}

/** Wider columns get larger receptors, which grow from the hit line so that they stay on it. */
export function grow<Box extends { height: number; bottom: number }>(
	box: Box,
	hitY: number,
	factor: number
): Box {
	return { ...box, height: box.height * factor, bottom: hitY + (box.bottom - hitY) * factor };
}

export function tune(layout: Layout, tuning: Tuning): Layout {
	const { hitY, columnWidth, judgementY, comboY, spacing, centre, scroll, receptorsOnTop } = tuning;
	const factor = columnWidth / meanWidth(layout);
	const gap = meanGap(layout);
	return {
		...layout,
		...{ hitY, judgementY, comboY, centre, scroll, receptorsOnTop },
		noteBase: layout.noteBase * factor,
		light: layout.light && { ...layout.light, bottom: layout.light.bottom + hitY - layout.hitY },
		columns: layout.columns.map((column, i) => ({
			...column,
			gap: i < layout.columns.length - 1 ? spaced(column.gap, gap, spacing) : column.gap,
			width: column.width * factor,
			tapScale: column.tapScale * factor,
			holdScale: column.holdScale * factor,
			receptor: grow(column.receptor, layout.hitY, factor),
			pressed: grow(column.pressed, layout.hitY, factor)
		}))
	};
}
