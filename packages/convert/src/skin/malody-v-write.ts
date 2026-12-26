/**
 * Skins for the Key mode of Malody V, one key count each. The layout is a list of modules in
 * `info.asm`. Lengths are in units of the model unless they say otherwise.
 */
import { drawn } from './image.ts';
import {
	boxed,
	cover,
	digits,
	gradesOf,
	joined,
	listed,
	lit,
	Pictures,
	reportExtras,
	shown,
	stillNotes,
	withBarLine
} from './malody-write.ts';
import {
	DIGITS,
	FRAMES,
	HIT_LINE,
	HOLD,
	IMAGE,
	JUDGEMENT,
	NOTE,
	NOTE_HEIGHT,
	TO_UNITS,
	TRACK_UNIT,
	TRACK_WIDTH
} from './malody-v-modules.ts';
import {
	meanWidth,
	top,
	tune,
	tuningOf,
	type Art,
	type Colour,
	type Column,
	type Layout,
	type Skin
} from './model.ts';
import { centred, retimed, type Output } from './output.ts';
import { write, type Field } from './protobuf.ts';
import { stretchedBody } from './quaver-write.ts';

/** The version of the game that the files say they are from, and the oldest that opens them. */
const CLIENT = 393216;
const OLDEST = 328450;
/** The size of the stage is locked. */
const FEATURE = 1;
/** Every module needs a time of its own, which the game tells it by. */
const FIRST_TIME = 1650000000;
/** What the editor of the game offers. */
const SCALE = [0.1, 1.2] as const;
const FACTOR = [0.5, 3] as const;
const JUDGE_POS = [-160, 1500] as const;
/** Width of a stage of scale 1. */
const WIDTH = TRACK_WIDTH * TRACK_UNIT * TO_UNITS;

const TOUCH = 4500;
const BAR = 4600;
/** Parts that the game draws itself unless the skin switches them off. */
const PART = { score: 3, combo: 4, accuracy: 5, judgements: 8 };
const ALWAYS_OFF = [11, 12, 13];

/** What a module waits for: the source of the trigger and its value. */
const PRESSED = [7, 1] as const;
const HIT = [15, 1] as const;
const HELD = [15, 2] as const;

/** Behind everything, on the track under and over the notes, and in front of everything. */
const LAYER = { back: 1, under: 2, over: 3, front: 4 };
/** From the back to the front, within a layer. */
const ORDER = {
	...{ stage: 1, column: 2, line: 3, side: 4 },
	...{ hint: 1, hitLine: 2, bar: 3, light: 4, key: 5, pressed: 6 },
	...{ glow: 1, judge: 2, digits: 3 }
};
/** Anchors, from the top left to the bottom right. */
const PIVOT = { rightTop: 2, middle: 4, leftBottom: 6 };

/** x from the middle of the stage and y from the top of the screen, both of the middle of the box. */
interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

type Spot = { layer: number; order: number; alpha?: number };
type Options = { usage?: number; column?: number; trigger?: readonly [number, number] };

const clamp = (value: number, [least, most]: readonly [number, number]): number =>
	Math.min(most, Math.max(least, value));

export async function writeMalodyV(
	skin: Skin,
	layout: Layout,
	name: string,
	author: string,
	rhythm: number,
	out: Output
): Promise<void> {
	const { keys } = layout;
	if (skin.sounds.size > 0)
		out.report.add(
			'dropped',
			'Sounds',
			`Malody V plays those of a skin by a script or for single moments, and Watari writes neither: ${[...skin.sounds.keys()].join(', ')}.`
		);
	reportExtras(skin, out);
	const writer = new Writer(withBarLine(skin, layout), rhythm, out);
	await writer.stage();
	await writer.columns();
	await writer.glow();
	const own = [...(await writer.judgements(skin)), ...(await writer.counters(skin))];
	const missing = (['judgements', 'combo', 'score', 'accuracy'] as const).filter(
		(part) => !own.includes(part)
	);
	if (missing.length > 0)
		out.report.add(
			'approximated',
			listed(missing),
			'The skin has no pictures for them, so Malody V shows its own.'
		);

	const desc = `${keys}K`;
	const meta = write.message(1, [
		...[
			write.text(1, name),
			write.text(2, desc),
			write.text(3, author),
			write.text(4, 'cover.png')
		],
		...[write.int(5, 0), write.int(6, CLIENT), writer.meta()],
		...[write.int(24, OLDEST), write.int(25, FEATURE)]
	]);
	const disabled = write.ints(2, [...ALWAYS_OFF, ...own.map((part) => PART[part])]);
	const asm = write.join([meta, disabled, ...writer.modules]);
	out.files.set('info.asm', new Blob([new Uint8Array(asm)]));
	await cover({ ...skin, layouts: [layout] }, out);
	const about = {
		...{ title: name, desc, cover: 'cover.png', creator: author },
		...{ version: OLDEST, mode: 0, key: keys, feature: FEATURE, special: null }
	};
	out.files.set('info.json', JSON.stringify(about));
}

class Writer {
	readonly modules: Field[] = [];
	#layout: Layout;
	#rhythm: number;
	#out: Output;
	#pictures: Pictures;
	/** The size of the stage, as the file has it. */
	#scale: number;
	#stage: number;
	/** The height of notes, heads and ends. */
	#height: number;
	#judgePos: number;
	/** Units of the model for one on the track. */
	#unit: number;
	/** Where the middle of a note is when it should be hit, and how far the format moves that down. */
	#line: number;
	#shift: number;

	constructor(layout: Layout, rhythm: number, out: Output) {
		this.#layout = layout;
		this.#rhythm = rhythm;
		this.#out = out;
		this.#pictures = new Pictures(out);
		this.#straighten();
		this.#scale = this.#fitStage();
		this.#stage = this.#scale * WIDTH;
		this.#unit = this.#scale * TO_UNITS * TRACK_UNIT;
		this.#height = this.#fitNotes();
		const { hitY } = this.#layout;
		this.#line = hitY - this.#height / 2;
		const one = this.#scale * TO_UNITS;
		const wish = Math.round((768 - this.#line) / one - HIT_LINE);
		this.#judgePos = clamp(wish, JUDGE_POS);
		this.#shift = 768 - (this.#judgePos + HIT_LINE) * one - this.#line;
		if (wish !== this.#judgePos)
			this.#say(
				'approximated',
				'Hit position',
				`Malody V cannot have it at ${Math.round(hitY)} of 768 on a stage this wide. It is at ${Math.round(hitY + this.#shift)}, and the receptors with it.`
			);
	}

	#say(level: 'converted' | 'approximated' | 'dropped', what: string, why = ''): void {
		this.#out.report.add(level, what, why, this.#layout.keys);
	}

	/** Columns of one width without gaps, in the middle of the screen, with notes that fall down. */
	#straighten(): void {
		const { columns, centre, scroll } = this.#layout;
		const width = meanWidth(this.#layout);
		if (columns.some((column) => Math.abs(column.width - width) > 0.5))
			this.#say(
				'approximated',
				'Column widths',
				`In Malody V all columns are as wide, so each gets the average of ${Math.round(width)}.`
			);
		if (columns.slice(0, -1).some(({ gap }) => Math.abs(gap) > 0.5))
			this.#say('approximated', 'Gaps between columns', 'Malody V has none.');
		if (Math.abs(centre) > 0.5)
			this.#say(
				'approximated',
				'Stage position',
				'Malody V always has the stage in the middle of the screen.'
			);
		if (scroll === 'up')
			this.#say(
				'approximated',
				'Notes that go up',
				'No setting for that is known in skins for Malody V, so notes fall down.'
			);
		this.#layout = {
			...this.#layout,
			centre: 0,
			scroll: 'down',
			columns: columns.map((column) => ({ ...column, width, gap: 0 }))
		};
	}

	/** The scale of the stage. Columns that are too narrow or too wide change with all that is on them. */
	#fitStage(): number {
		const { keys } = this.#layout;
		const width = meanWidth(this.#layout) * keys;
		const scale = clamp(width / WIDTH, SCALE);
		// Not for what is only a rounding error.
		if (Math.abs(scale * WIDTH - width) < 0.01) return scale;
		const columnWidth = (scale * WIDTH) / keys;
		this.#layout = tune(this.#layout, { ...tuningOf(this.#layout), columnWidth });
		this.#say(
			'approximated',
			'Stage width',
			`Malody V has stages from ${Math.round(SCALE[0] * WIDTH)} to ${Math.round(SCALE[1] * WIDTH)} wide. Columns are ${Math.round(columnWidth)} wide instead of ${Math.round(width / keys)}.`
		);
		return scale;
	}

	/** One height for all pictures of notes, since half of it is the way from their edge to the hit line. */
	#fitNotes(): number {
		const heights = this.#layout.columns.flatMap((column) => {
			const { note, head } = this.#still(column);
			return [note, head, ...(column.tail ? [column.tail] : [])].map((art) => this.#tall(art));
		});
		const tallest = Math.max(...heights);
		const one = NOTE_HEIGHT * this.#scale * TO_UNITS;
		const height = clamp(tallest / one, FACTOR) * one;
		const isLow = height - tallest > 0.5;
		const { columns } = this.#layout;
		// Bodies run from the middle of the head to the middle of the end.
		const isShort = (art: Art) => height / 2 - this.#tall(art) > 0.5;
		const effects = [
			...(columns.some((column) => isShort(this.#still(column).head))
				? ['heads lower than half of it leave a gap before the body']
				: []),
			...(columns.some(({ tail }) => tail && isShort(tail))
				? ['ends lower than half of it let the body show above them, which makes holds look longer']
				: [])
		];
		const holds = `Holds start and end in the middle of that height${effects.length > 0 ? `, so ${effects.join(', and ')}` : ''}.`;
		if (heights.some((other) => tallest - other > 0.5))
			this.#say(
				'approximated',
				'Heights of notes and ends',
				`All get that of the highest, since Malody V has their middle on the hit line. The lower ones get empty space.${isLow ? '' : ` ${holds}`}`
			);
		if (isLow)
			this.#say(
				'approximated',
				'Low notes',
				`Malody V has notes from ${Math.round(height)} high on a stage this wide, so these get empty space above. ${holds}`
			);
		if (tallest - height > 0.5)
			this.#say(
				'approximated',
				'High notes',
				`Malody V has notes up to ${Math.round(height)} high on a stage this wide. What is above that is cut off.`
			);
		return height;
	}

	#still(column: Column) {
		return stillNotes(column, this.#rhythm, (...line) => this.#say(...line));
	}

	/** The height of a picture that is as wide as a note. */
	#tall(art: Art): number {
		return (art.height / art.width) * this.#layout.noteBase;
	}

	/** What the file says about the stage. It stays as it is, so that the skin looks as converted. */
	meta(): Field {
		return write.message(7, [
			...[write.int(1, 1), write.int(2, 0), write.int(3, 0), write.int(4, this.#layout.keys)],
			...[write.float(5, this.#scale), write.int(6, 1), write.int(7, 1)],
			write.int(8, this.#judgePos)
		]);
	}

	#module(
		name: string,
		type: number,
		place: Field[],
		content: Field,
		{ usage = 99, column, trigger }: Options = {}
	): void {
		const rule = (field: number, source: number, value: number) =>
			write.message(field, [write.int(1, source), write.int(3, value)]);
		const time = FIRST_TIME + this.modules.length;
		this.modules.push(
			write.message(3, [
				...[write.int(1, usage), write.int(2, type)],
				write.message(3, [write.text(3, name), write.int(4, CLIENT), write.int(5, time)]),
				...(column === undefined ? [] : [rule(4, 1, column)]),
				...(trigger ? [rule(5, ...trigger)] : []),
				...[write.message(6, place), content]
			])
		);
	}

	/** Places are in percent, with a distance in units of the screen or of the track. */
	#place(
		pivot: number,
		[x, y]: [x: number, y: number],
		[dx, dy]: [dx: number, dy: number],
		{ layer, order, alpha = 1 }: Spot
	): Field[] {
		return [
			...[write.int(2, pivot), write.float(4, x), write.float(5, y)],
			...[write.int(6, Math.round(alpha * 100)), write.int(7, layer), write.int(8, order)],
			...[write.float(11, dx), write.float(12, dy), write.int(13, 1), write.int(14, 1)]
		];
	}

	/**
	 * The place of a box by its middle, and the sides of its picture. What is on the track goes with
	 * the hit line.
	 */
	#put({ x, y, width, height }: Box, spot: Spot): { place: Field[]; sides: Field[] } {
		if (spot.layer === LAYER.back || spot.layer === LAYER.front)
			return {
				place: this.#place(PIVOT.middle, [50, 0], [x / TO_UNITS, (768 - y) / TO_UNITS], spot),
				sides: [
					...[write.float(6, width / TO_UNITS), write.float(7, height / TO_UNITS)],
					...[write.int(17, 1), write.int(18, 1)]
				]
			};
		const across = (value: number) => (value / this.#stage) * 100;
		return {
			place: this.#place(
				PIVOT.middle,
				[50 + across(x), 0],
				[0, (this.#line - y) / this.#unit],
				spot
			),
			sides: [
				...[write.float(6, across(width)), write.float(7, height / this.#unit)],
				write.int(18, 1)
			]
		};
	}

	/** A picture that stands still. */
	async #image(name: string, art: Art, box: Box, spot: Spot, options: Options = {}): Promise<void> {
		// Without a height it would get that of the picture.
		if (box.width <= 0 || box.height <= 0) return;
		const { place, sides } = this.#put(box, spot);
		const file = write.text(1, await this.#pictures.art(name, art));
		const type = options.usage === 9 ? BAR : IMAGE;
		this.#module(name, type, place, write.message(7, [file, ...sides]), options);
	}

	/** A colour as a picture of its full size, as a small one gets soft edges when it is stretched. */
	async #fill(
		name: string,
		[r, g, b, a]: Colour,
		box: Box,
		spot: Spot,
		options: Options = {}
	): Promise<void> {
		const alpha = (spot.alpha ?? 1) * (a / 255);
		if (alpha <= 0) return;
		const [width, height] = [box.width, box.height].map((side) =>
			Math.max(1, Math.round(side))
		) as [number, number];
		const art = drawn('colour', 'fill', [r, g, b, 255], width, height);
		await this.#image(name, art, box, { ...spot, alpha }, options);
	}

	async stage(): Promise<void> {
		const { columns, backdrop, padding, lines, left, right, hint, hitLine, hitY, barLine } =
			this.#layout;
		const width = this.#stage;
		/** As high as the screen. */
		const full = (x: number, width: number): Box => ({ x, y: 384, width, height: 768 });
		const back = (order: number) => ({ layer: LAYER.back, order });
		if (backdrop) {
			const { art, alpha } = backdrop;
			const box = full(0, width + 2 * padding);
			if (art.shape === 'fill' && art.colour)
				await this.#fill('stage', art.colour, box, { ...back(ORDER.stage), alpha });
			else if (alpha > 0) await this.#image('stage', art, box, { ...back(ORDER.stage), alpha });
		}
		for (const [i, { background, width }] of columns.entries())
			if (background)
				await this.#fill(
					`column-${i + 1}`,
					background,
					full(this.#middle(i), width),
					back(ORDER.column)
				);
		for (const [i, line] of (lines?.widths ?? []).entries()) {
			if (!lines || line <= 0) continue;
			// The last line is inside the right edge.
			const start = Math.min((i * width) / columns.length, width - line) - width / 2;
			await this.#fill(
				`line-${i + 1}`,
				lines.colour,
				full(start + line / 2, line),
				back(ORDER.line)
			);
		}
		for (const [name, side, way] of [
			['left', left, -1],
			['right', right, 1]
		] as const) {
			if (!side) continue;
			const x = way * (width / 2 + padding + side.width / 2);
			await this.#image(name, side.art, full(x, side.width), back(ORDER.side));
		}
		const wide = width + 2 * padding;
		if (hint)
			await this.#image(
				'hint',
				hint.art,
				{ x: 0, y: hitY + hint.y, width: wide, height: hint.height },
				{ layer: LAYER.under, order: ORDER.hint }
			);
		if (hitLine)
			await this.#fill(
				'judgement-line',
				hitLine,
				{ x: 0, y: hitY, width, height: 1 },
				{ layer: LAYER.under, order: ORDER.hitLine }
			);
		if (barLine)
			await this.#fill(
				'bar',
				barLine,
				{ x: 0, y: hitY, width, height: 2 },
				{ layer: LAYER.under, order: ORDER.bar },
				{ usage: 9 }
			);
		this.#say('converted', 'Stage');
		this.#say(
			'converted',
			'Layout',
			`Stage ${Math.round(width)} wide with ${columns.length} columns, hit position ${Math.round(hitY + this.#shift)} of 768 from the top.`
		);
	}

	/** The middle of a column, from the middle of the stage. */
	#middle(i: number): number {
		return ((i + 0.5) / this.#layout.keys - 0.5) * this.#stage;
	}

	async columns(): Promise<void> {
		for (const [i, column] of this.#layout.columns.entries()) {
			await this.#notes(i + 1, column);
			await this.#keys(i, column);
			this.#touch(i);
		}
		this.#say('converted', 'Notes and holds');
		this.#say('converted', 'Receptors');
	}

	async #notes(n: number, column: Column): Promise<void> {
		const { note, head } = this.#still(column);
		const factor = this.#height / (NOTE_HEIGHT * this.#scale * TO_UNITS);
		const { width } = column;
		const picture = async (name: string, art: Art): Promise<Field[]> => {
			const own = this.#tall(art);
			// From the lower edge on, so that it stays where it was. What is too high is cut above.
			const layer = { art, x: 0, y: this.#height - own, width, height: own };
			const same = Math.abs(own - this.#height) < 0.5;
			const fitted = same ? art : joined(art.name, width, this.#height, [layer]);
			return [write.text(1, await this.#pictures.art(name, fitted)), write.float(7, factor)];
		};
		/** The game wants all slots, also those that are empty. */
		const module = (name: string, type: number, slots: Field[][]) =>
			this.#module(
				name,
				type,
				[write.int(2, PIVOT.middle), write.int(6, 100), write.int(7, LAYER.front)],
				write.message(
					11,
					slots.map((slot) => write.message(1, slot))
				),
				{ usage: 1, column: n }
			);
		const { report } = this.#out;
		const { frames } = stretchedBody(column.body, this.#layout, report, 'Malody V');
		module(`note-${n}`, NOTE, [await picture(`note-${n}`, note), []]);
		module(`hold-${n}`, HOLD, [
			await picture(`head-${n}`, head),
			[write.text(1, await this.#pictures.art(`body-${n}`, frames[0]))],
			column.tail ? await picture(`end-${n}`, column.tail) : [],
			[],
			[]
		]);
	}

	/** The receptor, how it looks when it is pressed, and the light of the column. */
	async #keys(i: number, { receptor, pressed, width, light: colour }: Column): Promise<void> {
		const { light, receptorsOnTop } = this.#layout;
		const column = i + 1;
		const box = ({ height, bottom }: { height: number; bottom: number }): Box => {
			return { x: this.#middle(i), y: bottom - height / 2, width, height };
		};
		const lighted = light && colour && light.height >= 1 ? lit(light.art, colour) : null;
		if (light && lighted && (await this.#alpha(lighted)) > 0) {
			const spot = { layer: LAYER.under, order: ORDER.light };
			await this.#image(`light-${column}`, lighted, box(light), spot, { column, trigger: PRESSED });
			this.#say('converted', 'Column lights');
		}
		const layer = receptorsOnTop ? LAYER.over : LAYER.under;
		await this.#image(
			`key-${column}`,
			receptor.art,
			box(receptor),
			{ layer, order: ORDER.key },
			{ column }
		);
		await this.#image(
			`key-down-${column}`,
			pressed.art,
			box(pressed),
			{ layer, order: ORDER.pressed },
			{ column, trigger: PRESSED }
		);
		const covers =
			top(pressed) <= top(receptor) + 1 &&
			pressed.bottom >= receptor.bottom - 1 &&
			(await this.#alpha(pressed.art)) >= 250;
		if (!covers && (await this.#alpha(receptor.art)) > 0)
			this.#say(
				'approximated',
				'Pressed keys',
				'Malody V draws them over the normal ones, which can show through or beside them.'
			);
	}

	/** How much of a picture is solid, from 0 to 255. */
	async #alpha(art: Art): Promise<number> {
		const [, , , alpha] = await this.#out.painter.average(art).catch(() => [0, 0, 0, 255]);
		return alpha;
	}

	/**
	 * Where a touch counts for a column. Nothing is drawn there. The stage grows with the height of the
	 * screen, so percent of the width would miss the columns on another shape.
	 */
	#touch(i: number): void {
		const width = this.#stage / this.#layout.keys / TO_UNITS;
		const left = this.#middle(i) / TO_UNITS - width / 2;
		this.#module(
			`touch-${i + 1}`,
			TOUCH,
			[
				...[write.int(2, PIVOT.leftBottom), write.float(4, 50), write.int(7, LAYER.front)],
				...[write.float(11, left), write.int(13, 1)]
			],
			write.message(7, [
				...[write.float(6, width), write.float(7, 100), write.int(12, i + 1)],
				write.int(17, 1)
			]),
			{ usage: 10 }
		);
	}

	/** Hit lighting. */
	async glow(): Promise<void> {
		const { tap, hold, columns, glow, hitY } = this.#layout;
		for (const [name, what, strip, scaleOf, trigger] of [
			['hit', 'Hit lighting', shown(tap), ({ tapScale }: Column) => tapScale, HIT],
			['hold-light', 'Hold lighting', shown(hold), ({ holdScale }: Column) => holdScale, HELD]
		] as const) {
			if (!strip) continue;
			const box = centred(strip.frames);
			const fps = Math.max(1, Math.round(1000 / strip.ms));
			for (const [i, column] of columns.entries()) {
				const scale = scaleOf(column);
				const [width, height] = [box.width * scale, box.height * scale];
				if (width < 1 || height < 1) continue;
				const frames = boxed(box, scale, width, height);
				const base = await this.#pictures.frames(`${name}-${i + 1}`, frames);
				const { place, sides } = this.#put(
					{ x: this.#middle(i) + glow.x, y: hitY + this.#shift + glow.y, width, height },
					{ layer: LAYER.front, order: ORDER.glow }
				);
				this.#module(
					`${name}-${i + 1}`,
					FRAMES,
					place,
					write.message(7, [
						...[...this.#frames(base, frames.length, fps), ...sides],
						// Hits show it once, holds for as long as they last.
						trigger === HIT ? write.int(16, 1) : write.int(5, 1),
						// It is added to what is behind it, as in the other games.
						write.int(19, 1)
					]),
					{ column: i + 1, trigger }
				);
				this.#say('converted', what);
			}
			if (retimed(strip, 1000 / fps))
				this.#say(
					'approximated',
					`${what} animation`,
					'Malody V has a whole number of pictures in a second.'
				);
		}
	}

	#frames(base: string, count: number, fps: number): Field[] {
		return [
			...[write.text(1, `${base}-0.png`), write.int(3, count), write.int(4, fps)],
			...[write.text(11, `${base}-`), write.int(12, 0)]
		];
	}

	/** Returns the parts of the game that the skin replaces. */
	async judgements(skin: Skin): Promise<'judgements'[]> {
		const found = gradesOf(skin, this.#out);
		if (!found) return [];
		const { grades, width, height, ms } = found;
		const fps = Math.max(1, Math.round(1000 / ms));
		const { place, sides } = this.#put(
			{ x: 0, y: this.#layout.judgementY, width, height },
			{ layer: LAYER.front, order: ORDER.judge }
		);
		const items: Field[] = [];
		for (const [i, frames] of grades.entries()) {
			const base = await this.#pictures.frames(`judge-${i + 1}`, frames);
			items.push(write.message(1, [...this.#frames(base, frames.length, fps), ...sides]));
		}
		this.#module('judge', JUDGEMENT, place, write.message(9, items), { usage: 7 });
		return ['judgements'];
	}

	/** Returns the parts of the game that the skin replaces. */
	async counters(skin: Skin): Promise<('combo' | 'score' | 'accuracy')[]> {
		// Malody V has the point before the percent sign.
		const signs = ['dot', 'percent'];
		const combo = skin.combo && (await digits(skin.combo, 'combo', signs, this.#out));
		const score = skin.score && (await digits(skin.score, 'score', signs, this.#out));
		if (combo || score) this.#out.report.add('converted', 'Score and combo digits', '');
		const spot = { layer: LAYER.front, order: ORDER.digits };
		const add = (
			[name, files, text]: [name: string, files: string, text: string],
			place: Field[],
			{ height, overlap }: { height: number; overlap: number },
			scale = 1
		) =>
			this.#module(
				name,
				DIGITS,
				place,
				write.message(10, [
					...[write.text(1, `${files}-0.png`), write.text(2, text)],
					...[write.float(3, (height * scale * 100) / 768)],
					...[write.float(4, (0 - overlap * scale) / TO_UNITS)],
					...[write.text(5, `${files}-`), write.int(6, 0)]
				])
			);
		/** At the right edge, that far from the top. */
		const corner = (y: number) =>
			this.#place(PIVOT.rightTop, [100, 100], [-10 / TO_UNITS, -y / TO_UNITS], spot);
		if (combo) {
			const y = (768 - this.#layout.comboY) / TO_UNITS;
			add(['combo', 'combo', '{combo}'], this.#place(PIVOT.middle, [50, 0], [0, y], spot), combo);
		}
		if (score) add(['score', 'score', '{score}'], corner(10), score);
		// osu! shows the accuracy at 0.6 of the score.
		if (score?.signs) add(['accuracy', 'score', '{acc}'], corner(20 + score.height), score, 0.6);
		return [
			...(combo ? ['combo' as const] : []),
			...(score ? ['score' as const] : []),
			...(score?.signs ? ['accuracy' as const] : [])
		];
	}
}
