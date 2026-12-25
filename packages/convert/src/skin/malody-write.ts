/** Skins for the Key mode of Malody 4.3.7: one layout script for each key count. */
import { drawn, type Layer } from './image.ts';
import {
	columnEdges,
	mapSome,
	RHYTHMS,
	stageWidth,
	top,
	type Art,
	type Colour,
	type Column,
	type Digits,
	type Layout,
	type Placed,
	type Rank,
	type Skin,
	type Some,
	type Strip
} from './model.ts';
import { centred, first, look, retimed, type Output } from './output.ts';

/** Levels of what is drawn, from the back to the front. Notes are at 10. */
const Z = { stage: 1, lines: 2, hint: 3, light: 4, below: 5, bar: 9, above: 20, glow: 30 };
/** The judgements of Malody, from best to worst, and which of six they show. */
const GRADES: [Rank, instead: Rank][] = [
	['marvellous', 'perfect'],
	['great', 'great'],
	['good', 'okay'],
	['miss', 'miss']
];
const HEIGHT = 768;

type Values = Record<string, string | number | undefined>;
type Say = (level: 'converted' | 'approximated' | 'dropped', what: string, why?: string) => void;

const round = (value: number): number => Math.round(value * 1000) / 1000;
/** From the middle, so that the stage stays there on a screen of another shape. */
const across = (x: number): string => `50%${x < 0 ? '-' : '+'}${round(Math.abs(x))}`;
/** Percent, undefined for what is opaque. */
const opacity = (alpha: number): number | undefined => (alpha < 1 ? round(alpha * 100) : undefined);
const node = (name: string, values: Values): string =>
	[
		name,
		...Object.entries(values).flatMap(([key, value]) =>
			value === undefined ? [] : [`\t${key}=${value}`]
		)
	].join('\r\n');

/** `Judgements, combo and score`. */
export function listed(names: string[]): string {
	const all = [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and ');
	return all.charAt(0).toUpperCase() + all.slice(1);
}

/** osu! draws white lines if a skin says nothing, Etterna draws none. */
export function withBarLine({ game }: Skin, layout: Layout): Layout {
	return game === 'osu' ? { ...layout, barLine: layout.barLine ?? [255, 255, 255, 255] } : layout;
}

export function reportExtras({ extras }: Skin, { report }: Output): void {
	if (extras.size > 0)
		report.add(
			'dropped',
			'Cursor, pause screen and grades',
			`They are not part of a skin for the Key mode: ${[...extras.keys()].join(', ')}.`
		);
}

export async function writeMalody(
	skin: Skin,
	name: string,
	author: string,
	rhythm: number,
	out: Output
): Promise<void> {
	const pictures = new Pictures(out);
	const sounds: string[] = [];
	const lost: string[] = [];
	for (const [sound, { file, extension }] of skin.sounds) {
		if (sound !== 'hit' && sound !== 'miss') {
			lost.push(sound);
			continue;
		}
		out.files.set(`${sound}.${extension}`, file);
		for (const grade of sound === 'hit' ? ['best', 'cool', 'good'] : ['miss'])
			sounds.push(`@${grade} ${sound}.${extension}`);
	}
	if (sounds.length > 0) out.report.add('converted', 'Sounds', '');
	if (lost.length > 0)
		out.report.add('dropped', 'Other sounds', `Malody has no place for them: ${lost.join(', ')}.`);

	const judgements = await judgementsOf(skin, out);
	const combo = skin.combo && (await digits(skin.combo, 'combo', SIGNS, out));
	const score = skin.score && (await digits(skin.score, 'score', SIGNS, out));
	if (combo || score) out.report.add('converted', 'Score and combo digits', '');
	const missing = [
		...(judgements ? [] : ['judgements']),
		...(combo ? [] : ['combo']),
		...(score ? [] : ['score'])
	];
	if (missing.length > 0)
		out.report.add(
			'dropped',
			listed(missing),
			'The skin has no pictures for them, and Malody shows only what is in a skin.'
		);
	reportExtras(skin, out);

	for (const layout of skin.layouts) {
		const nodes = await new Writer(withBarLine(skin, layout), rhythm, pictures, out).nodes();
		const middle = across(layout.centre);
		const height = (y: number) => round(layout.scroll === 'up' ? y : HEIGHT - y);
		if (judgements)
			nodes.push(
				node('judge-1', {
					zindex: 40,
					anchor: 4,
					pos: `${middle},${height(layout.judgementY)}`,
					...judgements
				})
			);
		if (combo)
			nodes.push(
				node('score-combo', {
					zindex: 45,
					anchor: 4,
					pos: `${middle},${height(layout.comboY)}`,
					...digitValues('combo', combo)
				})
			);
		if (score) {
			nodes.push(
				node('score-score', {
					...{ zindex: 45, anchor: 2, pos: '100%-10,758' },
					...digitValues('score', score)
				})
			);
			// osu! shows the accuracy at 0.6 of the score.
			if (score.signs)
				nodes.push(
					node('score-acc', {
						zindex: 45,
						anchor: 2,
						pos: `100%-10,${round(748 - score.height)}`,
						...digitValues('score', score),
						frame: 'score/0-11',
						fsize: round(score.height * 0.6)
					})
				);
		}
		out.files.set(
			`script-key-${layout.keys}K.mui`,
			[`#Made by ${author}`, '@version 4.3.7', '@unit 768', ...sounds, ...nodes, ''].join('\r\n')
		);
	}

	await cover(skin, out);
	const about = {
		title: name,
		creator: author,
		desc: skin.layouts.map(({ keys }) => `${keys}K`).join(', '),
		cover: 'cover.png',
		version: 1,
		mode: 0
	};
	out.files.set('preview.json', JSON.stringify(about, null, '\t'));
}

/** The notes of the first key count, for the list of skins. */
export async function cover({ layouts: [layout] }: Skin, out: Output): Promise<void> {
	if (!layout) return;
	const side = 256;
	const scale = (side * 0.9) / stageWidth(layout);
	const edges = columnEdges(layout);
	const layers = layout.columns.map(({ note: [note], width }, i): Layer => {
		const art = first(note);
		const height = (art.height / art.width) * layout.noteBase * scale;
		const x = side * 0.05 + (edges[i] ?? 0) * scale;
		return { art, x, y: (side - height) / 2, width: width * scale, height };
	});
	const back = { art: drawn('cover', 'fill', [20, 20, 24, 255], 1, 1), x: 0, y: 0 };
	await out.paint('cover.png', side, side, [{ ...back, width: side, height: side }, ...layers]);
}

/** Pictures that several nodes or key counts share are written once. */
export class Pictures {
	#out: Output;
	#names = new Map<string, string>();

	constructor(out: Output) {
		this.#out = out;
	}

	async #once(key: unknown, name: string, write: (name: string) => Promise<void>): Promise<string> {
		const text = JSON.stringify(key);
		const known = this.#names.get(text);
		if (known !== undefined) return known;
		this.#names.set(text, name);
		await write(name);
		return name;
	}

	/** The name of the file. */
	async art(name: string, art: Art): Promise<string> {
		const known = await this.#once(look(art), name, async (name) => {
			await this.#out.copy(`${name}.png`, art);
		});
		return `${known}.png`;
	}

	/** The name that the files of all frames start with, before `-0.png` and so on. */
	frames(name: string, frames: Some<Art>): Promise<string> {
		return this.#once(['frames', frames.map(look)], name, async (name) => {
			for (const [i, art] of frames.entries()) await this.#out.copy(`${name}-${i}.png`, art);
		});
	}
}

/** Frames the way a node names them. */
const framesOf = (name: string, count: number): string => `${name}/0-${count - 1}`;

const flipped = (art: Art): Art => ({ ...art, flip: !art.flip });

/** Pictures on each other as one, in units. It has the pixels of the sharpest of them. */
export function joined(name: string, width: number, height: number, layers: Layer[]): Art {
	const [only] = layers;
	if (
		only &&
		layers.length === 1 &&
		!only.tint &&
		(only.alpha ?? 1) === 1 &&
		Math.abs(only.x) + Math.abs(only.y) < 0.01 &&
		Math.abs(only.width - width) + Math.abs(only.height - height) < 0.01
	)
		return only.art;
	const sharpest = Math.max(
		...layers.map((layer) =>
			Math.max(layer.art.width / layer.width, layer.art.height / layer.height)
		)
	);
	const scale = Math.min(4, Math.max(1, sharpest), 4096 / width, 4096 / height);
	const [w, h] = [width * scale, height * scale].map((side) => Math.max(1, Math.round(side))) as [
		number,
		number
	];
	const parts = layers.map((layer) => ({
		...layer,
		x: (layer.x * w) / width,
		y: (layer.y * h) / height,
		width: (layer.width * w) / width,
		height: (layer.height * h) / height
	}));
	return { name, width: w, height: h, density: 1, parts: { width: w, height: h, layers: parts } };
}

/** Frames that share a box, each in the middle of one of this size. `scale` is that of the first. */
export function boxed(
	{ width: w, height: h, frames }: ReturnType<typeof centred>,
	scale: number,
	width: number,
	height: number
): Some<Art> {
	const [x, y] = [(width - w * scale) / 2, (height - h * scale) / 2];
	return mapSome(frames, (layers) =>
		joined(
			layers[0]?.art.name ?? 'frame',
			width,
			height,
			layers.map((layer) => ({
				...layer,
				x: layer.x * scale + x,
				y: layer.y * scale + y,
				width: layer.width * scale,
				height: layer.height * scale
			}))
		)
	);
}

/** Pictures of a column that Malody draws in one colour and without motion. */
export function stillNotes(
	column: Column,
	rhythm: number,
	say: Say
): Record<'note' | 'head' | 'body', Art> {
	if (column.note.length > 1)
		say(
			'approximated',
			'Note colours',
			`The skin colours notes by rhythm. Malody colours them by column only, so every note gets the colour of ${RHYTHMS[rhythm]} notes.`
		);
	const note = column.note[rhythm] ?? column.note[0];
	const head = column.head[rhythm] ?? column.head[0];
	if ([note, head, column.body].some(({ frames }) => frames.length > 1))
		say('approximated', 'Animated notes', 'Notes and holds stand still in Malody.');
	if (!column.tail)
		say(
			'approximated',
			'Ends of holds',
			'The skin has none. Malody has a place for them that stays empty, so holds reach half a note further.'
		);
	return { note: first(note), head: first(head), body: first(column.body) };
}

/** The picture of a column light in the colour of its column. */
export function lit(art: Art, [r, g, b, a]: Colour): Art {
	if (Math.min(r, g, b, a) === 255) return art;
	const { name, width, height } = art;
	const layer = { art, x: 0, y: 0, width, height, tint: [r, g, b, 255] as const, alpha: a / 255 };
	return joined(name, width, height, [layer]);
}

/** Whether an animation shows more than nothing. */
export const shown = (strip: Strip | null): Strip | null =>
	strip && first(strip).width * first(strip).height > 4 ? strip : null;

class Writer {
	#layout: Layout;
	#rhythm: number;
	#pictures: Pictures;
	#out: Output;
	#nodes: string[] = [];
	#up: boolean;
	/** The left edge of the stage, from the middle of the screen. */
	#left: number;

	constructor(layout: Layout, rhythm: number, pictures: Pictures, out: Output) {
		this.#layout = layout;
		this.#rhythm = rhythm;
		this.#pictures = pictures;
		this.#out = out;
		this.#up = layout.scroll === 'up';
		this.#left = layout.centre - stageWidth(layout) / 2;
	}

	#say(level: 'converted' | 'approximated' | 'dropped', what: string, why = ''): void {
		this.#out.report.add(level, what, why, this.#layout.keys);
	}

	#name(what: string): string {
		return `${this.#layout.keys}k-${what}`;
	}

	/** From the bottom of the screen. */
	#y(y: number): number {
		return round(this.#up ? y : HEIGHT - y);
	}

	/** The way up it is on the screen, for what is turned over with the notes. */
	#seen(art: Art): Art {
		return this.#up ? flipped(art) : art;
	}

	/** A box by its left edge in the stage and its lower edge as if notes fell down. */
	#box(x: number, bottom: number, width: number, height: number): Values {
		return {
			anchor: this.#up ? 0 : 6,
			pos: `${across(this.#left + x)},${this.#y(bottom)}`,
			size: `${round(width)},${round(height)}`
		};
	}

	/** A picture as high as the screen, which is never turned over. */
	#tall(x: number, width: number): Values {
		return {
			anchor: 6,
			pos: `${across(this.#left + x)},0`,
			size: `${round(width)},${HEIGHT}`
		};
	}

	async nodes(): Promise<string[]> {
		const { keys, columns, hitY, barLine } = this.#layout;
		await this.#stage();
		const edges = columnEdges(this.#layout);
		for (const [i, column] of columns.entries()) await this.#column(i + 1, column, edges[i] ?? 0);
		await this.#glow(edges);
		const width = stageWidth(this.#layout);
		if (barLine && barLine[3] > 0) {
			const middle = across(this.#layout.centre);
			this.#nodes.push(
				node('bar', {
					zindex: Z.bar,
					anchor: 4,
					tex: await this.#pictures.art(
						this.#name('bar'),
						drawn('bar line', 'fill', barLine, Math.max(1, Math.round(width)), 2)
					),
					pos: `${middle},${this.#y(0)}`,
					pos2: `${middle},${this.#y(hitY)}`,
					size: `${round(width)},2`,
					size2: `${round(width)},2`
				})
			);
		}
		this.#nodes.push(
			node('touch', {
				type: 1,
				...Object.fromEntries(
					columns.map((column, i) => [
						`rect${i + 1}`,
						`${across(this.#left + (edges[i] ?? 0))},0,${round(column.width)},${HEIGHT}`
					])
				)
			})
		);
		this.#say('converted', 'Notes and holds');
		this.#say('converted', 'Receptors');
		this.#say('converted', 'Stage');
		this.#say(
			'converted',
			'Layout',
			`Stage ${Math.round(width)} wide with ${keys} columns, hit position ${Math.round(hitY)} of 768 from the top.`
		);
		return this.#nodes;
	}

	async #stage(): Promise<void> {
		const { columns, backdrop, padding, lines, left, right, hint, hitLine, hitY } = this.#layout;
		const width = stageWidth(this.#layout);
		const edges = columnEdges(this.#layout);
		// As pictures, since it is not known for sure how the game places a node with only a colour.
		const colour = async (name: string, values: Values, [r, g, b, a]: Colour, alpha = 1) => {
			const shown = (a / 255) * alpha;
			if (shown <= 0) return;
			// In its full size, as a small one gets soft edges when it is stretched.
			const [width = 8, height = 8] = String(values.size)
				.split(',')
				.map((side) => Math.max(1, Math.round(Number(side))));
			const art = drawn('colour', 'fill', [r, g, b, 255], width, height);
			const tex = await this.#pictures.art(this.#name(name.slice(1)), art);
			this.#nodes.push(node(name, { ...values, tex, opacity: opacity(shown) }));
		};
		if (backdrop) {
			const place = { zindex: Z.stage, ...this.#tall(-padding, width + 2 * padding) };
			if (backdrop.art.shape === 'fill' && backdrop.art.colour)
				await colour('_stage', place, backdrop.art.colour, backdrop.alpha);
			else if (backdrop.alpha > 0)
				this.#nodes.push(
					node('_stage', {
						...place,
						tex: await this.#pictures.art(this.#name('stage'), backdrop.art),
						opacity: opacity(backdrop.alpha)
					})
				);
		}
		for (const [i, column] of columns.entries())
			if (column.background)
				await colour(
					`_column-${i + 1}`,
					{ zindex: Z.stage, ...this.#tall(edges[i] ?? 0, column.width) },
					column.background
				);
		for (const [i, line] of (lines?.widths ?? []).entries())
			if (line > 0 && lines)
				await colour(
					`_line-${i + 1}`,
					// The last line is inside the right edge.
					{ zindex: Z.lines, ...this.#tall(edges[i] ?? width - line, line) },
					lines.colour
				);
		for (const [name, side, x] of [
			['left', left, -padding - (left?.width ?? 0)],
			['right', right, width + padding]
		] as const)
			if (side && side.width > 0)
				this.#nodes.push(
					node(`_${name}`, {
						zindex: Z.stage,
						...this.#tall(x, side.width),
						tex: await this.#pictures.art(this.#name(name), side.art)
					})
				);
		if (hint && hint.height >= 0.5)
			this.#nodes.push(
				node('_hint', {
					zindex: Z.hint,
					...this.#box(-padding, hitY + hint.y + hint.height / 2, width + 2 * padding, hint.height),
					tex: await this.#pictures.art(this.#name('hint'), this.#seen(hint.art))
				})
			);
		if (hitLine)
			await colour('_hitline', { zindex: Z.hint, ...this.#box(0, hitY + 0.5, width, 1) }, hitLine);
	}

	async #column(n: number, column: Layout['columns'][number], x: number): Promise<void> {
		const { hitY, noteBase, flipNotes, flipTails, bodyRepeats, light, receptorsOnTop } =
			this.#layout;
		const { width } = column;
		const { note, head, body } = stillNotes(column, this.#rhythm, (...line) => this.#say(...line));
		const turned = (art: Art, turns: boolean) => (this.#up && turns ? flipped(art) : art);
		const arts = {
			tex: turned(note, flipNotes),
			tex5: turned(head, flipNotes),
			tex3: column.tail && turned(column.tail, flipTails)
		};
		const heights = Object.values(arts).flatMap((art) =>
			art ? [(art.height / art.width) * noteBase] : []
		);
		const height = Math.max(1, ...heights);
		if (heights.some((other) => Math.abs(other - height) > 0.5))
			this.#say(
				'approximated',
				'Heights of notes and ends',
				'Malody has one height for both. The lower one gets empty space, and holds end in the middle of that.'
			);
		// A note has one size for all of its pictures, which start at the hit line.
		const fit = (art: Art) => {
			const own = (art.height / art.width) * noteBase;
			if (Math.abs(own - height) < 0.5) return art;
			const layer = { art, x: 0, y: this.#up ? 0 : height - own, width, height: own };
			return joined(art.name, width, height, [layer]);
		};
		const [, , , alpha] = await this.#out.painter.average(body).catch(() => [0, 0, 0, 255]);
		if (!bodyRepeats && alpha > 0 && alpha < 250)
			this.#say(
				'approximated',
				'Hold bodies',
				'They are partly transparent. Malody draws those a little fainter.'
			);
		const blank = drawn('blank', 'fill', [0, 0, 0, 0], 8, Math.max(1, (8 * height) / width));
		const size = `${round(width)},${round(height)}`;
		const middle = across(this.#left + x + width / 2);
		const anchor = this.#up ? 1 : 7;
		this.#nodes.push(
			node(`note-${n}`, {
				type: bodyRepeats ? 3 : 2,
				type2: bodyRepeats ? undefined : 1,
				anchor,
				tex: await this.#pictures.art(this.#name(`note-${n}`), fit(arts.tex)),
				tex5: await this.#pictures.art(this.#name(`head-${n}`), fit(arts.tex5)),
				tex2: await this.#pictures.art(this.#name(`body-${n}`), body),
				tex3: await this.#pictures.art(this.#name(`end-${n}`), arts.tex3 ? fit(arts.tex3) : blank),
				pos: `${middle},${this.#y(0)}`,
				pos2: `${middle},${this.#y(hitY)}`,
				size,
				size2: size,
				toggle: 3
			})
		);

		// Both states have one box.
		const { receptor, pressed } = column;
		const bottom = Math.max(receptor.bottom, pressed.bottom);
		const upper = Math.min(top(receptor), top(pressed));
		const box = Math.max(1, bottom - upper);
		const state = (name: string, placed: Placed) => {
			const { art, height } = placed;
			const layer = { art, x: 0, y: top(placed) - upper, width, height: Math.max(0.01, height) };
			return this.#pictures.art(
				this.#name(name),
				this.#seen(joined(art.name, width, box, [layer]))
			);
		};
		this.#nodes.push(
			node(`key-${n}`, {
				zindex: receptorsOnTop ? Z.above : Z.below,
				...this.#box(x, bottom, width, box),
				tex: await state(`key-${n}`, receptor),
				tex2: await state(`key-${n}-down`, pressed)
			})
		);

		if (light && column.light && column.light[3] > 0 && light.height >= 1) {
			const art = this.#seen(lit(light.art, column.light));
			this.#nodes.push(
				node(`press-${n}`, {
					zindex: Z.light,
					...this.#box(x, light.bottom, width, light.height),
					frame: framesOf(await this.#pictures.frames(this.#name(`light-${n}`), [art]), 1)
				})
			);
			this.#say('converted', 'Column lights');
		}
	}

	/** Light of hits. One node has it for notes and for holds, so both get the same box. */
	async #glow(edges: number[]): Promise<void> {
		const { tap, hold, columns, glow, hitY } = this.#layout;
		const strips = [shown(tap), shown(hold)] as const;
		const ms = Math.max(1, (strips[0] ?? strips[1])?.ms ?? 1);
		if (strips[0] && strips[1] && retimed(strips[1], ms))
			this.#say(
				'approximated',
				'Hold lighting animation',
				'Malody has one speed for the light of notes and of holds.'
			);
		const written = [false, false];
		for (const [i, column] of columns.entries()) {
			const boxes = strips.map((strip, kind) => {
				const scale = kind === 0 ? column.tapScale : column.holdScale;
				if (!strip || scale <= 0) return null;
				const box = centred(strip.frames);
				return { box, scale, width: box.width * scale, height: box.height * scale };
			});
			const width = Math.max(...boxes.map((box) => box?.width ?? 0));
			const height = Math.max(...boxes.map((box) => box?.height ?? 0));
			if (width < 1 || height < 1) continue;
			const names = await Promise.all(
				boxes.map(async (own, kind) => {
					if (!own) return undefined;
					written[kind] = true;
					const arts = boxed(own.box, own.scale, width, height);
					const frames = mapSome(arts, (art) => this.#seen(art));
					const name = this.#name(`${kind === 0 ? 'hit' : 'hold'}-${i + 1}`);
					return framesOf(await this.#pictures.frames(name, frames), frames.length);
				})
			);
			const middle = this.#left + (edges[i] ?? 0) + column.width / 2 + glow.x;
			this.#nodes.push(
				node(`hit-${i + 1}`, {
					zindex: Z.glow,
					anchor: 4,
					pos: `${across(middle)},${this.#y(hitY + glow.y)}`,
					size: `${round(width)},${round(height)}`,
					frame: names[0],
					frame2: names[1],
					interval: round(ms),
					// It is added to what is behind it, as in the other games.
					blend: 1
				})
			);
		}
		if (written[0]) this.#say('converted', 'Hit lighting');
		if (written[1]) this.#say('converted', 'Hold lighting');
	}
}

/** The four judgements from best to worst, each with as many frames. Null if the skin has none. */
export function gradesOf(
	skin: Skin,
	{ report }: Output
): { grades: Some<Art>[]; width: number; height: number; ms: number } | null {
	const found = GRADES.map(([rank, instead]) => {
		const judgement = skin.judgements.get(rank) ?? skin.judgements.get(instead);
		if (!judgement || judgement.height < 0.5) return null;
		const { strip } = judgement;
		const scale = judgement.height / first(strip).height;
		return { strip, scale, box: centred(strip.frames) };
	});
	if (found.every((judgement) => !judgement)) return null;
	const width = Math.max(...found.map((own) => (own ? own.box.width * own.scale : 0)));
	const height = Math.max(...found.map((own) => (own ? own.box.height * own.scale : 0)));
	const longest = Math.max(...found.map((own) => own?.strip.frames.length ?? 1));
	const ms = found.find((own) => own && own.strip.frames.length > 1)?.strip.ms ?? 50;
	if (found.some((own) => own && retimed(own.strip, ms)))
		report.add('approximated', 'Judgement animations', 'Malody has one speed for all judgements.');
	if (found.some((own) => !own))
		report.add(
			'dropped',
			'Some judgements',
			'The skin has no pictures for them, so they stay empty.'
		);
	const blank = drawn('blank', 'fill', [0, 0, 0, 0], 8, Math.max(1, (8 * height) / width));
	const grades = found.map((own) => {
		const [start, ...rest] = own ? boxed(own.box, own.scale, width, height) : [blank];
		// A shorter one waits on its last frame.
		while (rest.length < longest - 1) rest.push(rest.at(-1) ?? start);
		return [start, ...rest] as Some<Art>;
	});
	report.add('converted', 'Judgements', '');
	if (skin.judgements.has('marvellous') && skin.judgements.has('perfect'))
		report.add(
			'dropped',
			'Perfect and okay judgements',
			'Malody has four judgements. They get the pictures of marvellous, great, good and miss.'
		);
	return { grades, width, height, ms };
}

/** The values of the node, null if the skin has none. */
async function judgementsOf(skin: Skin, out: Output): Promise<Values | null> {
	const found = gradesOf(skin, out);
	if (!found) return null;
	const { grades, width, height, ms } = found;
	const last = Math.max(...grades.map((frames) => frames.length)) - 1;
	const moving = last > 0;
	for (const [grade, arts] of grades.entries())
		for (const [i, art] of arts.entries())
			await out.copy(moving ? `judge${grade + 1}-${i}.png` : `judge-${grade}.png`, art);
	const size = `${round(width)},${round(height)}`;
	if (!moving) return { type: 1, frame: 'judge/0-3', size };
	return {
		type: 3,
		frame: `judge1/0-${last}`,
		frame2: `judge2/0-${last}`,
		frame3: `judge3/0-${last}`,
		frame4: `judge4/0-${last}`,
		interval: round(ms),
		size
	};
}

/** What follows the digits in a set of pictures. */
const SIGNS = ['percent', 'dot'];

/** Digits of one height, since a node has only one. `width` is that of the 0. */
export async function digits(font: Digits, name: string, signs: string[], out: Output) {
	const height = Math.max(...[...font.glyphs.values()].map((glyph) => glyph.height));
	const names = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ...signs];
	const has = names.map((glyph) => font.glyphs.has(glyph));
	if (has.slice(0, 10).includes(false) || height < 0.5) return null;
	for (const [i, key] of names.entries()) {
		const glyph = font.glyphs.get(key);
		if (!glyph) continue;
		const width = (glyph.art.width / glyph.art.height) * glyph.height;
		const layer = { art: glyph.art, x: 0, y: (height - glyph.height) / 2, width };
		await out.copy(
			`${name}-${i}.png`,
			joined(glyph.art.name, width, height, [{ ...layer, height: glyph.height }])
		);
	}
	const zero = font.glyphs.get('0') as { art: Art; height: number };
	const width = (zero.art.width / zero.art.height) * zero.height;
	return { height, width, overlap: font.overlap, signs: !has.includes(false) };
}

const digitValues = (
	name: string,
	{ height, width, overlap }: { height: number; width: number; overlap: number }
): Values => ({
	frame: `${name}/0-9`,
	fsize: round(height),
	// The distance to the next digit, in parts of its width.
	pos2: `${round(1 - overlap / width)}px,0`
});
