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
	/** The way up it is drawn when notes fall down. Null if holds have no end. */
	tail: Art | null;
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

export type Sound = 'hit' | 'clap' | 'whistle' | 'finish' | 'miss';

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
	sounds: Map<Sound, { file: Blob; extension: string }>;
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

/** What the sliders change, per key count. */
export interface Tuning {
	hitY: number;
	/** Mean width of the columns. */
	columnWidth: number;
	judgementY: number;
	comboY: number;
}

/** The hit positions osu! accepts, and what is sensible for the other two. */
export const TUNING_LIMITS = {
	hitY: [384, 768],
	columnWidth: [24, 160],
	judgementY: [0, 768],
	comboY: [0, 768]
} as const;
export const TUNABLE = ['hitY', 'columnWidth', 'judgementY', 'comboY'] as const;

export function meanWidth({ columns }: Layout): number {
	return columns.reduce((sum, { width }) => sum + width, 0) / columns.length;
}

export function tuningOf(layout: Layout): Tuning {
	const { hitY, judgementY, comboY } = layout;
	return { hitY, columnWidth: meanWidth(layout), judgementY, comboY };
}

/** Wider columns get larger receptors, which grow from the hit line so that they stay on it. */
export function grow<Box extends { height: number; bottom: number }>(
	box: Box,
	hitY: number,
	factor: number
): Box {
	return { ...box, height: box.height * factor, bottom: hitY + (box.bottom - hitY) * factor };
}

export function tune(layout: Layout, { hitY, columnWidth, judgementY, comboY }: Tuning): Layout {
	const factor = columnWidth / meanWidth(layout);
	return {
		...layout,
		hitY,
		judgementY,
		comboY,
		noteBase: layout.noteBase * factor,
		light: layout.light && { ...layout.light, bottom: layout.light.bottom + hitY - layout.hitY },
		columns: layout.columns.map((column) => ({
			...column,
			width: column.width * factor,
			tapScale: column.tapScale * factor,
			holdScale: column.holdScale * factor,
			receptor: grow(column.receptor, layout.hitY, factor),
			pressed: grow(column.pressed, layout.hitY, factor)
		}))
	};
}
