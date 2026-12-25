/** What the readers of both versions of Malody share: pictures on the stage, by their place. */
import type { Report } from './folder.ts';
import { shrink, type Layer } from './image.ts';
import {
	SCREEN_WIDTH,
	stageWidth,
	type Art,
	type Colour,
	type Digits,
	type Layout,
	type Placed,
	type Rank
} from './model.ts';
import type { Point } from './mui.ts';

/** Pictures made of several parts have the pixels of a screen this high. */
const SHARP = 1080 / 768;
/** A picture across the stage that is no higher than this, and as near to the hit line, belongs to it. */
const THIN = 64;
export const WHITE: Colour = [255, 255, 255, 255];
export const NOTHING: Colour = [0, 0, 0, 0];
/** Places of the combo and the judgements in osu!, for a skin that has none. */
export const COMBO = 178;
export const JUDGEMENTS = 480;
/** Malody has four judgements: Best, Cool, Good and Miss. */
export const GRADES: [Rank, grade: number][] = [
	['marvellous', 0],
	['perfect', 0],
	['great', 1],
	['good', 2],
	['okay', 2],
	['miss', 3]
];

/** In units, from the left and from the bottom of the screen. */
export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** How a picture is shown. */
export interface Pose {
	/** Clockwise. */
	degrees: number;
	flipX: boolean;
	flipY: boolean;
	/** From 0 to 1. */
	alpha: number;
	tint: Colour | null;
}

/** Lies on its place in a picture of the whole screen or of a part of it. */
export interface Decoration {
	art: Art;
	box: Box;
	z: number;
	/** Whether it covers the notes. */
	inFront: boolean;
}

/** `#rrggbb`. */
export function hexColour(text: string): Colour | null {
	const hex = /^#?([\da-f]{6})$/i.exec(text)?.[1];
	if (hex === undefined) return null;
	const value = parseInt(hex, 16);
	return [value >> 16, (value >> 8) & 255, value & 255, 255];
}

/** Heights from the top, as if notes fell down. */
export function fromTop(box: Box, up: boolean): { bottom: number; middle: number } {
	const bottom = up ? box.y + box.height : 768 - box.y;
	return { bottom, middle: bottom - box.height / 2 };
}

/** The picture as it is shown: turned over, turned around the pivot, coloured and see-through. */
export function posed(art: Art, box: Box, pivot: Point, pose: Pose): { art: Art; box: Box } {
	const { degrees, flipX, flipY, alpha } = pose;
	// A colour of its own has it already, and white changes nothing.
	const tint = !art.shape && pose.tint?.some((part) => part !== 255) ? pose.tint : null;
	if (!degrees && !flipX && !flipY && alpha === 1 && !tint) return { art, box };
	const angle = (degrees * Math.PI) / 180;
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const [dx, dy] = [box.x + box.width / 2 - pivot.x, box.y + box.height / 2 - pivot.y];
	const width = Math.abs(box.width * cos) + Math.abs(box.height * sin);
	const height = Math.abs(box.width * sin) + Math.abs(box.height * cos);
	const turned = {
		x: pivot.x + dx * cos + dy * sin - width / 2,
		y: pivot.y + dy * cos - dx * sin - height / 2,
		width,
		height
	};
	const fine = Math.min(8, Math.max(art.width / box.width, SHARP));
	const scale = fine * shrink(width * fine, height * fine);
	const [w, h] = [width, height].map((side) => Math.max(1, Math.round(side * scale))) as [
		number,
		number
	];
	// Art is turned over after its turn, here it is before. Both ways together are half a turn.
	const flip = flipX !== flipY;
	const turn = (flipX ? 180 : 0) + (flip ? -degrees : degrees);
	const layer: Layer = {
		art: { ...art, turn: (turn + 360) % 360, flip },
		x: (w - box.width * scale) / 2,
		y: (h - box.height * scale) / 2,
		width: box.width * scale,
		height: box.height * scale,
		alpha,
		...(tint ? { tint } : {})
	};
	const parts = { width: w, height: h, layers: [layer] };
	return { art: { name: art.name, width: w, height: h, density: 1, parts }, box: turned };
}

/** A picture on the column, cut to its width. */
export function onColumn(art: Art, box: Box, column: Box, up: boolean): Placed {
	const { bottom } = fromTop(box, up);
	const same = Math.abs(box.x - column.x) < 0.5 && Math.abs(box.width - column.width) < 0.5;
	const turned = up ? { flip: true } : {};
	if (same) return { art: { ...art, ...turned }, height: box.height, bottom };
	const wish = Math.min(8, art.width / box.width);
	const scale = wish * shrink(column.width * wish, box.height * wish);
	const [width, height] = [column.width * scale, box.height * scale].map((side) =>
		Math.max(1, Math.round(side))
	) as [number, number];
	const layer = { art, x: (box.x - column.x) * scale, y: 0, width: box.width * scale, height };
	const { name } = art;
	return {
		art: {
			name,
			width,
			height,
			density: 1,
			parts: { width, height, layers: [layer] },
			...turned
		},
		height: box.height,
		bottom
	};
}

/**
 * A picture whose middle is stretched while its edges keep their size. They are in pixels: left, top,
 * right, bottom. `unit` is the size of a pixel, and no edge takes more than `share` of its side.
 */
export function sliced(art: Art, box: Box, edges: number[], unit: number, share = 1): Art {
	const [left = 0, top = 0, right = 0, bottom = 0] = edges;
	if (!art.file || !(left >= 0 && right >= 0 && left + right < art.width)) return art;
	if (!(top >= 0 && bottom >= 0 && top + bottom < art.height)) return art;
	if (box.width <= 0 || box.height <= 0) return art;
	const scale = SHARP * shrink(box.width * SHARP, box.height * SHARP);
	const [width, height] = [box.width, box.height].map((side) =>
		Math.max(1, Math.round(side * scale))
	) as [number, number];
	/** Where the three parts of a side come from and go to. */
	const parts = (start: number, end: number, pixels: number, side: number) => {
		const wish = [start, end].map((edge) => Math.min(side * share, edge * unit * scale));
		const fit = Math.min(1, side / wish.reduce((a, b) => a + b, 0));
		const [a, b] = wish.map((edge) => edge * fit) as [number, number];
		return [
			{ from: 0, to: start, at: 0, size: a },
			{ from: start, to: pixels - end, at: a, size: side - a - b },
			{ from: pixels - end, to: pixels, at: side - b, size: b }
		].filter(({ from, to, size }) => to - from >= 1 && size > 0);
	};
	const layers = parts(top, bottom, art.height, height).flatMap((row) =>
		parts(left, right, art.width, width).map((part): Layer => {
			const crop = { x: (art.crop?.x ?? 0) + part.from, y: (art.crop?.y ?? 0) + row.from };
			const piece = { ...art, width: part.to - part.from, height: row.to - row.from, crop };
			return { art: piece, x: part.at, y: row.at, width: part.size, height: row.size };
		})
	);
	return { name: art.name, width, height, density: 1, parts: { width, height, layers } };
}

/** Everything the skin draws around the notes, as one picture for each place the other games have. */
export function decorate(layout: Layout, left: number, items: Decoration[], report: Report): void {
	const up = layout.scroll === 'up';
	const right = left + stageWidth(layout);
	const all = items.filter(({ box }) => box.width > 0 && box.height > 0);
	all.sort((a, b) => a.z - b.z);

	const behind: Decoration[] = [];
	const line: Decoration[] = [];
	for (const item of all) {
		const { box } = item;
		const covered = Math.min(right, box.x + box.width) - Math.max(left, box.x);
		if (covered <= 0.5) continue;
		const { bottom, middle } = fromTop(box, up);
		const thin = box.height <= THIN && Math.abs(middle - layout.hitY) <= THIN;
		if (thin && covered >= (right - left) * 0.8) line.push(item);
		else {
			behind.push(item);
			// Below the hit line there are no notes that it could cover.
			if (item.inFront && bottom - box.height < layout.hitY - 2)
				report.add(
					'approximated',
					'Pictures in front of the notes',
					'The other games have no place for them, so they are behind the notes.',
					layout.keys
				);
		}
	}
	const paint = (what: string, area: Box, items: Decoration[]): Art | null => {
		const sharp = SHARP * shrink(area.width * SHARP, area.height * SHARP);
		const layers = items
			.filter(({ box }) => box.x < area.x + area.width - 0.5 && box.x + box.width > area.x + 0.5)
			.map(({ box, art }) => ({
				art,
				x: (box.x - area.x) * sharp,
				y: (area.y + area.height - box.y - box.height) * sharp,
				width: box.width * sharp,
				height: box.height * sharp
			}));
		if (layers.length === 0) return null;
		const [width, height] = [area.width * sharp, area.height * sharp].map((side) =>
			Math.max(1, Math.round(side))
		) as [number, number];
		const name = `${layout.keys}K ${what}`;
		return { name, width, height, density: 1, parts: { width, height, layers } };
	};
	const art = paint('stage', { x: left, y: 0, width: right - left, height: 768 }, behind);
	if (art) layout.backdrop = { art, alpha: 1 };
	for (const [side, reaches] of [
		['left', (box: Box) => left - Math.max(0, box.x)],
		['right', (box: Box) => Math.min(SCREEN_WIDTH, box.x + box.width) - right]
	] as const) {
		const width = Math.max(0, ...all.map(({ box }) => reaches(box)));
		if (width < 1) continue;
		const x = side === 'left' ? left - width : right;
		const border = paint(side, { x, y: 0, width, height: 768 }, all);
		if (border) layout[side] = { art: border, width };
	}
	if (line.length > 0) {
		const y = Math.min(...line.map(({ box }) => box.y));
		const height = Math.max(...line.map(({ box }) => box.y + box.height)) - y;
		const area = { x: left, y, width: right - left, height };
		const hint = paint('hit line', area, line);
		if (hint) {
			const turned = up ? { ...hint, flip: true } : hint;
			layout.hint = { art: turned, height, y: fromTop(area, up).middle - layout.hitY };
		}
	}
}

/** Only osu! has hit lighting for each column. */
export function lightAll(layout: Layout, report: Report): void {
	for (const scale of ['tapScale', 'holdScale'] as const) {
		const some = layout.columns.find((column) => column[scale] > 0)?.[scale];
		for (const column of layout.columns)
			if (some !== undefined && column[scale] === 0) {
				column[scale] = some;
				report.add(
					'approximated',
					'Hit lighting of some columns',
					'The skin has none there. The other games have one picture for all columns, so all light up.',
					layout.keys
				);
			}
	}
}

/** Puts a combo that is beside the judgement above it. Both have the size and place in the skin. */
export function stack(layout: Layout, burst: Box, combo: Box, report: Report): void {
	const apart = (burst.height + combo.height) / 2;
	const middle = ({ x, width }: Box) => x + width / 2;
	if (Math.abs(middle(burst) - middle(combo)) <= apart) return;
	if (Math.abs(layout.comboY - layout.judgementY) >= apart) return;
	layout.comboY = layout.judgementY - apart;
	report.add(
		'approximated',
		'Combo position',
		'The skin has it beside the judgement. The other games have both in the middle, so it is above.',
		layout.keys
	);
}

/** The digits of the score with the point and the percent sign of the accuracy, in their size. */
export function withSigns(score: Digits | null, accuracy: Digits | null): Digits | null {
	if (!score || !accuracy) return score ?? accuracy;
	const factor = (score.glyphs.get('0')?.height ?? 1) / (accuracy.glyphs.get('0')?.height ?? 1);
	for (const name of ['percent', 'dot']) {
		const glyph = accuracy.glyphs.get(name);
		if (glyph) score.glyphs.set(name, { ...glyph, height: glyph.height * factor });
	}
	return score;
}
