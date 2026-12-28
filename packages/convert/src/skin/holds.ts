import { InputError } from '../types.ts';
import { drawn, emptyRows, topOf, type Painter } from './image.ts';
import { joined } from './malody-write.ts';
import type { Art, Column, Layout } from './model.ts';
import { first, look } from './output.ts';
import { stretchedBody } from './quaver-write.ts';

/**
 * Percy skins of osu! let holds end early: the top of a very long body is empty, and often the end of
 * the hold is drawn below that, with no picture of the end or one in the colour of the lane.
 *
 * `lazer` and `stable` are for games that can show that, as osu!lazer and osu!stable do. `tail` is for
 * the others, which get such an end as a picture of its own. `full` gives holds the length they have
 * in other skins.
 */
export type Holds = 'lazer' | 'stable' | 'tail' | 'full';

interface Cap {
	art: Art;
	height: number;
}

/** What is at the top of a long body, in units as it was drawn. */
interface Top {
	empty: number;
	/** The end that is drawn there. */
	cap: Cap | null;
	/** Whether nothing shows through the body below it. */
	solid: boolean;
	/** Whether the picture of the end shows nothing, or a rectangle in the colour of the lane. */
	tail: 'seen' | 'empty' | 'lane';
	/** How many times as high osu!lazer shows it. */
	stretch: number;
}
/** The same column in several key counts is looked at once. */
export type Tops = Map<string, Promise<Top | null>>;

/** Colours that differ by no more than this look the same. */
const NEAR = 8;

/** How many rows below the empty ones show the end of the hold. */
async function capRows(
	art: Art,
	data: Uint8ClampedArray,
	empty: number,
	most: number,
	painter: Painter
): Promise<number> {
	const { width, height } = art;
	const { x = 0, y = 0 } = art.crop ?? {};
	const crop = { x, y: y + Math.round(height / 2) };
	const body = await painter.pixels({ ...art, height: 1, crop });
	const plain = (row: number): boolean => {
		const at = row * width * 4;
		return body.every((value, i) => Math.abs(value - (data[at + i] ?? 0)) <= NEAR);
	};
	let end = empty + most;
	// Without a row as in the middle there is no telling where the end stops.
	if ((end + 1) * width * 4 > data.length || !plain(end)) return 0;
	while (end > empty && plain(end - 1)) end--;
	return end - empty;
}

async function tailOf({ tail, background }: Column, painter: Painter): Promise<Top['tail']> {
	if (!tail) return 'seen';
	const data = await painter.pixels(topOf(tail));
	if (data.every((value, i) => i % 4 !== 3 || value === 0)) return 'empty';
	// Below half, a lane is no colour that something could hide in.
	if (!background || background[3] < 128) return 'seen';
	const lane = [background[0], background[1], background[2], 255];
	const same = data.every((value, i) => Math.abs(value - (lane[i % 4] ?? 0)) <= NEAR);
	return same ? 'lane' : 'seen';
}

async function topOfBody(column: Column, painter: Painter): Promise<Top | null> {
	const { bodyHeight } = column;
	const tail = await tailOf(column, painter);
	// A body of the usual height has nothing at its top, but its end can hide some of it.
	if (!bodyHeight)
		return tail === 'lane' ? { empty: 0, cap: null, solid: false, tail, stretch: 1 } : null;
	const body = first(column.body);
	const unit = 1 / body.density;
	const stretch = bodyHeight / (body.height * unit);
	const data = await painter.pixels(topOf(body));
	const empty = emptyRows(data, body.width);
	const most = Math.max(1, Math.round(column.width / unit));
	const rows = tail === 'seen' ? 0 : await capRows(body, data, empty, most, painter);
	const { x = 0, y = 0 } = body.crop ?? {};
	const art = { ...body, height: rows, crop: { x, y: y + empty } };
	return {
		empty: empty * unit,
		cap: rows > 0 ? { art, height: rows * unit } : null,
		solid: data[Math.floor((empty + rows + 0.5) * body.width) * 4 + 3] === 255,
		tail,
		stretch
	};
}

/** Null for a column whose holds are as long as they look, or with damaged pictures. */
function topOfColumn(column: Column, painter: Painter, tops: Tops): Promise<Top | null> {
	const { bodyHeight, tail, width, background } = column;
	const seen = [look(first(column.body)), tail && look(tail), bodyHeight, width, background];
	const key = JSON.stringify(seen);
	const known = tops.get(key);
	if (known) return known;
	const top = topOfBody(column, painter).catch((error) => {
		if (error instanceof InputError) return null;
		// Such as too little memory, which can be there the next time.
		tops.delete(key);
		throw error;
	});
	tops.set(key, top);
	return top;
}

const tallOf = ({ tail }: Column, { noteBase }: Layout): number =>
	tail ? (tail.height / tail.width) * noteBase : 0;

/**
 * The end of the body as the picture of an end. Its lower half is empty, since bodies reach its middle.
 * Quaver leaves up to a pixel between them, so an end goes on for half a unit over a solid body.
 */
function tailFrom({ cap, solid }: Top & { cap: Cap }, least: number, width: number): Art {
	const { art, height } = cap;
	const row = height / art.height;
	const more = solid ? Math.max(1, Math.round(0.5 / row)) : 0;
	const half = Math.max(height, least);
	const over = { ...art, height: art.height + more };
	const place = { x: 0, y: half - height, width, height: height + more * row };
	return joined(art.name, width, half * 2, [{ art: over, ...place }]);
}

const blankTail = (size: { width: number; height: number } | null): Art | null =>
	size && drawn('blank', 'fill', [0, 0, 0, 0], size.width, size.height);

/** Where osu! shows it: how far the body starts below the middle of the end, and the heights at its top. */
function shown(top: Top, column: Column, layout: Layout, holds: Holds): Pick<Top, 'empty' | 'cap'> {
	const { cap, stretch } = top;
	if (holds !== 'stable')
		return {
			empty: top.empty * stretch,
			cap: cap && { ...cap, height: cap.height * stretch }
		};
	// osu!stable starts it half a note above the beat, osu!lazer half an end.
	const head = first(column.head[0]);
	const note = (head.height / head.width) * layout.noteBase;
	return { empty: top.empty + (tallOf(column, layout) - note) / 2, cap };
}

/** Whether holds end earlier than they would with `full`. */
export async function isPercy(layout: Layout, painter: Painter, tops: Tops): Promise<boolean> {
	for (const column of layout.columns) {
		const top = await topOfColumn(column, painter, tops);
		if (!top) continue;
		const { empty, cap } = shown(top, column, layout, 'lazer');
		// From the end of the body to where it would be.
		const early = cap ? empty + 2 * cap.height - tallOf(column, layout) / 2 : empty;
		if (top.tail === 'lane' || Math.max(empty, early) >= 1) return true;
	}
	return false;
}

export async function withHolds(
	layout: Layout,
	holds: Holds,
	painter: Painter,
	tops: Tops,
	/** Whether the game shows the colours of the lanes. */
	lanes = true
): Promise<Layout> {
	let turned = layout.flipTails;
	const changed = async (column: Column): Promise<Column> => {
		const top = await topOfColumn(column, painter, tops);
		if (!top) return column;
		const lane = top.tail === 'lane';
		const full = holds === 'full';
		const middle = tallOf(column, layout) / 2;
		const { empty, cap } = shown(top, column, layout, holds);
		// An end in the colour of the lane hides what is below its middle.
		const covered = lane && empty + (cap?.height ?? 0) / 2 < middle;
		if (holds === 'lazer' || holds === 'stable') {
			if (!lane || lanes) return { ...column, cap, drop: empty + (cap?.height ?? 0) };
			const drop = covered ? Math.max(empty, middle) : empty + (cap?.height ?? 0);
			return { ...column, tail: blankTail(column.tail), cap: covered ? null : cap, drop };
		}
		const own = {
			...column,
			body: stretchedBody(column.body, layout),
			bodyHeight: undefined
		};
		if (top.cap && (full || !covered)) {
			turned = true;
			const { height } = top.cap;
			const least = full ? (lane ? 0 : middle - height) : middle - height - empty;
			return {
				...own,
				tail: tailFrom({ ...top, cap: top.cap }, least, layout.noteBase),
				halfTail: true
			};
		}
		return full && lane ? { ...own, tail: blankTail({ width: 64, height: 1 }) } : own;
	};
	const columns = await Promise.all(layout.columns.map(changed));
	// osu! turns bodies over when notes go up, whatever the skin says about ends.
	return { ...layout, columns, flipTails: turned };
}
