/**
 * Skins for the Key mode of Malody V, one key count each. Their layout is a list of modules in
 * `info.asm`. Lengths here are in units of the model unless they say otherwise, and y goes up.
 */
import { type Folder } from './folder.ts';
import { drawn, shrink, stretched } from './image.ts';
import { plain } from './ini.ts';
import { LuaError } from './lua.ts';
import { script } from './malody-read.ts';
import {
	COMBO,
	decorate,
	fromTop,
	GRADES,
	JUDGEMENTS,
	lightAll,
	NOTHING,
	onColumn,
	posed,
	sliced,
	stack,
	WHITE,
	withSigns,
	type Box,
	type Decoration
} from './malody-stage.ts';
import {
	conditionsOf,
	DIGITS,
	FRAMES,
	HIT_LINE,
	HOLD,
	IMAGE,
	JUDGEMENT,
	NOTE,
	NOTE_HEIGHT,
	onTrack,
	parseSkinFile,
	readScript,
	shows,
	TO_UNITS,
	TRACK_UNIT,
	TRACK_WIDTH,
	type Module,
	type Picture,
	type SkinFile
} from './malody-v-modules.ts';
import { frameOf, Pictures } from './malody-v-pictures.ts';
import {
	mapSome,
	SCREEN_WIDTH,
	type Art,
	type Colour,
	type Column,
	type Digits,
	type Layout,
	type Placed,
	type Skin,
	type Strip
} from './model.ts';
import { ProtoError } from './protobuf.ts';

const INFO = 'info.asm';
const INFO_BYTES = 1024 * 1024;
const MOST_MODULES = 6000;
/** Pictures around the notes. The samples have fewer than 20. */
const MOST_DECORATIONS = 1000;
const PLAIN: Colour = [235, 238, 242, 255];

const FILL = 5004;

/** What modules can wait for, by the source of their triggers: 7 is a key. */
const PRESSED = { 7: 1 };
const HIT = { 8: 1, 15: 1 };
const HELD = { 8: 5, 15: 2 };

export function isMalodyV(folder: Folder): boolean {
	return folder.has(INFO);
}

/** The skin, or why there is none. */
export async function readMalodyV(folder: Folder): Promise<Skin | string> {
	const data = await (await folder.file(INFO, INFO_BYTES))?.arrayBuffer();
	if (!data) return `Its ${INFO} is damaged or too large.`;
	let file: SkinFile;
	try {
		file = parseSkinFile(new Uint8Array(data));
	} catch (error) {
		if (!(error instanceof ProtoError)) throw error;
		return `Its ${INFO} is damaged. ${error.message}`;
	}
	if (file.foreign) return 'It is for another mode of Malody. Watari converts those for Key.';
	file.keys ||= await keysBeside(folder);
	const { keys } = file;
	if (keys === 0) return 'It does not say for how many keys it is.';
	if (keys < 1 || keys > 10) return `It is for ${keys} keys. Watari converts 1K to 10K.`;
	if (file.modules.length > MOST_MODULES)
		return `It has too many parts (${file.modules.length}, the most is ${MOST_MODULES}).`;
	const fits = conditionsOf(file);
	const columns = Array.from({ length: keys }, (_, i) => i + 1);
	const modules = file.modules.filter((module) => columns.some((n) => fits(module, n)));
	if (!modules.some(({ type }) => type === NOTE || type === HOLD))
		return 'Its notes are drawn by a script, which Watari does not run.';
	if (file.script) await takeSizes(folder, file, modules);

	const reader = new Reader(file, modules, fits, folder);
	const layout = await reader.layout();
	if (typeof layout === 'string') return layout;
	return {
		game: 'malody',
		name: plain(file.name),
		author: plain(file.author),
		layouts: [layout],
		...(await reader.shared()),
		extras: new Map(),
		sounds: new Map(),
		cursorCentred: true
	};
}

/** The key count in the index beside the skin, 0 if there is none. */
async function keysBeside(folder: Folder): Promise<number> {
	try {
		const { key } = JSON.parse((await script(folder, 'info.json')) ?? '') as { key?: unknown };
		return Number.isInteger(key) ? (key as number) : 0;
	} catch {
		return 0;
	}
}

async function takeSizes(folder: Folder, file: SkinFile, modules: Module[]): Promise<void> {
	const source = await script(folder, file.script);
	if (source === undefined) return;
	try {
		readScript(source, file, modules);
	} catch (error) {
		// A script that is nested too deeply gives a RangeError.
		if (!(error instanceof LuaError) && !(error instanceof RangeError)) throw error;
	}
}

/** Where the hit line is on the screen, and how large things on the track are there. */
function hitLine({ angle, tilted, scale, judgePos }: SkinFile): { y: number; near: number } {
	// The camera of Malody V, on a screen that is 720 high.
	const foot = (HIT_LINE * scale) / 1.5;
	const along = (judgePos * scale) / 1.5;
	const turn = tilted ? (angle * Math.PI) / 180 : 0;
	const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
	const far = 1 + (along * sin) / 500;
	const seen = (foot + along * (cos + (360 * sin) / 500)) / far;
	// Stages that lie almost flat have no sensible place for it.
	const [y, near] = far > 0.2 && far < 5 ? [seen, 1 / far] : [foot + along, 1];
	return { y: (y * 768) / 720, near };
}

/** The digits for one of the texts that the game fills in. */
const counterOf = (modules: Module[], text: string): Module | undefined =>
	modules.find(
		(module) => module.type === DIGITS && module.alpha > 0 && module.text.includes(text)
	);

/** A picture that has the shape of its box, about as wide as another one. */
function fitted(art: Art, like: Art, box: Box): Art {
	const tall = (like.width * box.height) / box.width;
	const scale = shrink(like.width, tall);
	const [width, height] = [like.width * scale, tall * scale].map((side) =>
		Math.max(1, Math.round(side))
	) as [number, number];
	if (art.width === width) return stretched(art, height / width);
	const layers = [{ art, x: 0, y: 0, width, height }];
	return { name: art.name, width, height, density: 1, parts: { width, height, layers } };
}

const middleOf = ({ x, width }: Box): number => x + width / 2;

/** Lights and pressed keys often start at 0, and a script lets them appear. */
const alphaOf = ({ alpha, triggers }: Module): number => alpha || (triggers.length > 0 ? 100 : 0);

const isPicture = ({ type }: Module): boolean => type === IMAGE || type === FRAMES || type === FILL;

/** Not a note, a button, a bar or another part that the game has a use of its own for. */
const isFree = ({ usage }: Module): boolean => ![1, 2, 3, 4, 5, 6, 9, 10, 98].includes(usage);

const isHit = ({ triggers }: Module): boolean => triggers.some(({ source }) => source === 15);

type Sides = Pick<Picture, 'width' | 'height'>;

interface Shown {
	module: Module;
	art: Art;
	box: Box;
}

/** Whether a picture belongs to one column, and is not across several. */
function isOver({ box }: Shown, column: Box): boolean {
	const apart = Math.abs(middleOf(box) - middleOf(column));
	const columns = box.width / column.width;
	return apart <= column.width / 4 && columns >= 0.25 && columns <= 2.5;
}

class Reader {
	#file: SkinFile;
	#keys: number;
	/** Those whose conditions are met for at least one column. */
	#modules: Module[];
	#fits: (module: Module, column: number) => boolean;
	#pictures: Pictures;
	/** Those that something was made of. */
	#used = new Set<Module>();
	/** Units of the model for one of the 1680 across the track, at the hit line. */
	#track: number;
	/** The columns at the hit line, without a height. */
	#columns: Box[];

	constructor(
		file: SkinFile,
		modules: Module[],
		fits: (module: Module, column: number) => boolean,
		folder: Folder
	) {
		this.#file = file;
		this.#keys = file.keys;
		this.#modules = modules;
		this.#fits = fits;
		this.#pictures = new Pictures(folder);
		const { y, near } = hitLine(file);
		this.#track = file.scale * near * TO_UNITS;
		const width = (TRACK_WIDTH * TRACK_UNIT * this.#track) / file.keys;
		const left = (SCREEN_WIDTH - width * file.keys) / 2;
		this.#columns = Array.from({ length: file.keys }, (_, i) => {
			return { x: left + i * width, y, width, height: 0 };
		});
	}

	/** The size of a unit and of a pixel of a picture, and where x and y of a module start. */
	#plane(module: Module): { unit: number; pixel: number; x: number; y: number } {
		if (!onTrack(module)) return { unit: TO_UNITS, pixel: TO_UNITS, x: 0, y: 0 };
		const [first] = this.#columns as [Box];
		return { unit: TRACK_UNIT * this.#track, pixel: this.#track, x: first.x, y: first.y };
	}

	/** The point a module is placed by. */
	#pivot(module: Module, column: number): { x: number; y: number } {
		const { unit, x, y } = this.#plane(module);
		const start = module.anchored
			? middleOf(this.#columns[column - 1] as Box)
			: x + module.x * unit;
		return { x: start + module.dx * unit, y: y + (module.y + module.dy) * unit };
	}

	#box(module: Module, column: number, width: number, height: number): Box {
		const { x, y } = this.#pivot(module, column);
		const [right, down] = [(module.pivot % 3) / 2, Math.floor(module.pivot / 3) / 2];
		return { x: x - right * width, y: y - (1 - down) * height, width, height };
	}

	/** A missing side follows from the picture. */
	#sized(module: Module, column: number, { width, height }: Sides, art: Art): Box {
		const { unit, pixel } = this.#plane(module);
		const w = width === null ? null : Math.abs(width) * unit;
		const h = height === null ? null : Math.abs(height) * unit;
		if (w !== null) return this.#box(module, column, w, h ?? (w * art.height) / art.width);
		if (h !== null) return this.#box(module, column, (h * art.width) / art.height, h);
		return this.#box(module, column, art.width * pixel, art.height * pixel);
	}

	/** The picture as the module shows it: cut in nine, turned over, turned, coloured and see-through. */
	#posed(module: Module, column: number, picture: Picture, art: Art, box: Box): Shown {
		const edges = picture.slice.some((edge) => edge !== 0);
		const whole = edges ? sliced(art, box, picture.slice, this.#plane(module).pixel) : art;
		const shown = posed(whole, box, this.#pivot(module, column), {
			// Against the clock there.
			degrees: -module.degrees,
			flipX: picture.flipX,
			flipY: picture.flipY,
			alpha: alphaOf(module) / 100,
			tint: picture.colour
		});
		return { module, ...shown };
	}

	/** A picture that stands still, null if there is nothing to see. */
	async #still(module: Module, column: number): Promise<Shown | null> {
		const [picture] = module.pictures;
		if (!picture || alphaOf(module) === 0) return null;
		const art =
			module.type === FILL
				? drawn('fill', 'fill', picture.colour ?? WHITE, 1, 1)
				: (await this.#pictures.strip({ ...picture, count: 1 }))?.frames[0];
		if (!art) return null;
		const box = this.#sized(module, column, picture, art);
		return box.width > 0 && box.height > 0 ? this.#posed(module, column, picture, art, box) : null;
	}

	/** The layout, or why there is none. */
	async layout(): Promise<Layout | string> {
		const [first] = this.#columns as [Box];
		if (first.width < 1) return 'Its stage has a size that is not possible.';
		const notes = [];
		for (let n = 1; n <= this.#keys; n++) notes.push(await this.#notes(n));
		const [height = 0] = notes.flatMap(({ heights }) => heights);
		const hitY = 768 - first.y + height / 2;
		const blank = (): Placed => ({
			art: drawn('blank', 'fill', NOTHING, 256, 64),
			height: first.width / 4,
			bottom: hitY
		});
		const layout: Layout = {
			keys: this.#keys,
			columns: notes.map(({ column }): Column => ({
				...{ width: first.width, gap: 0, ...column, receptor: blank(), pressed: blank() },
				...{ tapScale: 0, holdScale: 0, background: null, light: null }
			})),
			centre: 0,
			hitY,
			noteBase: first.width,
			scroll: 'down',
			receptorsOnTop: false,
			// Malody never turns a picture over.
			flipNotes: false,
			flipTails: false,
			bodyRepeats: false,
			comboY: COMBO,
			judgementY: JUDGEMENTS,
			barLine: NOTHING,
			lines: null,
			backdrop: null,
			left: null,
			right: null,
			padding: 0,
			hint: null,
			hitLine: null,
			light: null,
			tap: null,
			hold: null,
			glow: { x: 0, y: 0 }
		};
		const bar = this.#modules.find(({ usage, alpha }) => usage === 9 && alpha > 0);
		if (bar) {
			this.#used.add(bar);
			layout.barLine = WHITE;
		}
		await this.#receptors(layout, height);
		await this.#hits(layout);
		const judge = this.#judge();
		if (judge) this.#used.add(judge);
		const burst = judge && (await this.#grade(judge, 0))?.box;
		if (burst) layout.judgementY = fromTop(burst, false).middle;
		for (const text of ['{combo}', '{score}', '{acc}']) {
			const counter = counterOf(this.#modules, text);
			if (counter) this.#used.add(counter);
		}
		const combo = counterOf(this.#modules, '{combo}');
		if (combo) {
			const size = Math.max(0, combo.pictures[0]?.height ?? 0) * TO_UNITS;
			const box = this.#box(combo, 1, 0, size);
			layout.comboY = fromTop(box, false).middle;
			if (burst) stack(layout, burst, box);
		}
		decorate(layout, first.x, await this.#rest());
		return layout;
	}

	async #notes(n: number): Promise<{
		column: Pick<Column, 'note' | 'head' | 'body' | 'tail'>;
		/** Of the note and the head. */
		heights: number[];
	}> {
		const of = (type: number) =>
			this.#modules.find((module) => module.type === type && this.#fits(module, n));
		const [tap] = of(NOTE)?.pictures ?? [];
		const hold = of(HOLD);
		const [start, middle, end] = hold?.pictures ?? [];
		const { width } = this.#columns[n - 1] as Box;
		const heightOf = (picture: Picture | undefined) => {
			const factor = picture?.height ?? 1;
			return NOTE_HEIGHT * this.#track * (factor >= 0.5 && factor <= 3 ? factor : 1);
		};
		const shown = (picture: Picture, art: Art, height: number) => {
			const { flipX, flipY, colour: tint } = picture;
			const box = { x: 0, y: 0, width, height };
			const pose = { degrees: 0, flipX, flipY, alpha: 1, tint };
			return posed(art, box, box, pose).art;
		};
		const read = async (picture: Picture | undefined): Promise<Strip | null> => {
			// An empty slot means that there is none.
			const strip = picture && (await this.#pictures.strip(picture));
			if (!strip) return null;
			const height = heightOf(picture);
			// In the other games the picture itself has these proportions.
			const size = (art: Art) => stretched(shown(picture, art, height), height / width);
			return { ...strip, frames: mapSome(strip.frames, size) };
		};
		let note = await read(tap);
		if (!note) {
			const art = drawn('Notes', 'bar', PLAIN, 256, (256 * heightOf(tap ?? start)) / width);
			note = { frames: [art], ms: 60 };
		}
		const body = middle && (await this.#pictures.strip(middle));
		const tail = await read(end);
		const nothing: Strip = { frames: [drawn('blank', 'fill', NOTHING, 256, 64)], ms: 30 };
		return {
			column: {
				note: [note],
				head: [(await read(start)) ?? note],
				body:
					body && middle
						? {
								...body,
								frames: mapSome(body.frames, (art) =>
									shown(middle, art, (width * art.height) / art.width)
								)
							}
						: nothing,
				tail: tail?.frames[0] ?? null
			},
			heights: [heightOf(tap ?? start), ...(start ? [heightOf(start)] : [])]
		};
	}

	/** Keys as they are and pressed, and the light of columns. */
	async #receptors(layout: Layout, noteHeight: number): Promise<void> {
		const pictures = this.#modules.filter(
			(module) => isPicture(module) && isFree(module) && onTrack(module)
		);
		const over = async (n: number, wanted: (module: Module) => boolean): Promise<Shown[]> => {
			const found: Shown[] = [];
			for (const module of pictures) {
				if (!wanted(module) || !this.#fits(module, n)) continue;
				const shown = await this.#still(module, n);
				if (shown && isOver(shown, this.#columns[n - 1] as Box)) found.push(shown);
			}
			return found;
		};
		// What notes touch when they should be hit. Many keys end below the line itself.
		const touches = ({ box }: Shown, { y }: Box) =>
			box.y <= y + noteHeight / 2 + 1 && box.y + box.height >= y - noteHeight / 2 - 1;
		// What lies below the upper one becomes a part of the stage, which is behind it here too.
		const upper = (found: Shown[]) => found.sort((a, b) => b.module.order - a.module.order)[0];
		const keysOn = async (layer: number) => {
			const keys: { reached: Shown | undefined; beneath: Shown | undefined }[] = [];
			for (const [i, column] of this.#columns.entries()) {
				const found = await over(
					i + 1,
					({ triggers, type, ...module }) =>
						module.layer === layer && type !== FILL && triggers.length === 0
				);
				// One that starts below the notes is a key if it has a pressed one over it.
				const pressed = await over(
					i + 1,
					(module) => module.layer === layer && shows(module, PRESSED)
				);
				const beneath = found.filter(({ box }) => {
					const end = box.y + box.height;
					return (
						end < column.y &&
						pressed.some((on) => on.box.y < end && on.box.y + on.box.height > box.y)
					);
				});
				keys.push({
					reached: upper(found.filter((shown) => touches(shown, column))),
					beneath: upper(beneath)
				});
			}
			return { layer, keys };
		};
		// One layer for all columns. That of keys that notes reach comes first.
		const layers = [await keysOn(2), await keysOn(3)] as const;
		const { layer, keys: found } =
			layers.find(({ keys }) => keys.some(({ reached }) => reached)) ??
			layers.find(({ keys }) => keys.some(({ beneath }) => beneath)) ??
			layers[0];
		const keys = found.map(({ reached, beneath }) => reached ?? beneath);
		layout.receptorsOnTop = layer === 3;

		for (const [i, column] of this.#columns.entries()) {
			const own = layout.columns[i] as Column;
			const key = keys[i];
			const pressed = await over(i + 1, (module) => shows(module, PRESSED));
			const beside = pressed.filter(({ module }) => module.layer === layer);
			const light =
				beside.length > 1
					? beside.reduce((a, b) => (b.box.height > a.box.height ? b : a))
					: pressed.find(({ module }) => module.layer !== layer);
			const down = beside.find((shown) => shown !== light);
			const place = ({ module, art, box }: Shown): Placed => {
				this.#used.add(module);
				return onColumn(art, box, column, false);
			};
			if (down) own.pressed = place(down);
			if (key) own.receptor = place(key);
			else if (down) own.receptor = { ...own.pressed, art: own.receptor.art };
			if (key && !down) own.pressed = own.receptor;
			if (!light) continue;
			this.#used.add(light.module);
			own.light = WHITE;
			layout.light ??= onColumn(light.art, light.box, column, false);
		}
	}

	/** Hit lighting. */
	async #hits(layout: Layout): Promise<void> {
		for (const [kind, scale, event] of [
			['tap', 'tapScale', HIT],
			['hold', 'holdScale', HELD]
		] as const) {
			const modules = this.#modules.filter(
				(module) => isPicture(module) && isFree(module) && isHit(module) && shows(module, event)
			);
			for (const [i, column] of this.#columns.entries()) {
				const own = layout.columns[i] as Column;
				for (const module of modules) {
					const [picture] = module.pictures;
					const near = Math.abs(this.#pivot(module, i + 1).x - middleOf(column)) < column.width / 2;
					if (own[scale] > 0 || !picture || !near || !this.#fits(module, i + 1)) continue;
					const strip = await this.#pictures.strip(picture);
					if (!strip) continue;
					const box = this.#sized(module, i + 1, picture, strip.frames[0]);
					if (!(box.width > 0 && box.height > 0)) continue;
					this.#used.add(module);
					// The game shows all frames in one box.
					const shown = mapSome(strip.frames, (art) =>
						this.#posed(module, i + 1, picture, art, box)
					);
					const [start] = shown;
					const first = layout[kind];
					const frames = mapSome(shown, ({ art }) => fitted(art, start.art, start.box));
					// The scale is for the picture that all columns get.
					own[scale] = start.box.width / (first ?? { frames }).frames[0].width;
					if (first) continue;
					layout[kind] = { frames, ms: strip.ms };
					layout.glow = {
						x: middleOf(start.box) - middleOf(column),
						y: fromTop(start.box, false).middle - layout.hitY
					};
				}
			}
		}
		lightAll(layout);
	}

	/** Everything that is not used yet: pictures of the stage. */
	async #rest(): Promise<Decoration[]> {
		const found: Decoration[] = [];
		for (const module of this.#modules) {
			const { usage, type, layer, order, triggers } = module;
			// Areas to touch, variables and notes, which are read above.
			if (this.#used.has(module) || [10, 98].includes(usage)) continue;
			if ([NOTE, HOLD, 4500, 4700, 4701, 4702, 5006].includes(type)) continue;
			if ([2, 3, 4, 5, 6].includes(usage) || triggers.length > 0 || module.alpha === 0) continue;
			if (!isPicture(module) || (layer === 1 && this.#file.tilted)) continue;
			const all = this.#columns.map((_, i) => i + 1).filter((n) => this.#fits(module, n));
			for (const n of module.anchored ? all : all.slice(0, 1)) {
				if (found.length === MOST_DECORATIONS) break;
				const shown = await this.#still(module, n);
				if (!shown) continue;
				this.#used.add(module);
				const { art, box } = shown;
				found.push({ art, box, z: layer * 2 ** 33 + order });
			}
		}
		return found;
	}

	#judge(): Module | undefined {
		return this.#modules.find(({ type, alpha }) => type === JUDGEMENT && alpha > 0);
	}

	/** One of the four judgements. */
	async #grade(judge: Module, grade: number): Promise<{ strip: Strip; box: Box } | null> {
		const [first] = judge.pictures;
		const picture = judge.pictures[grade];
		if (!first || !picture) return null;
		const strip = await this.#pictures.strip(picture);
		if (!strip) return null;
		// What a judgement does not say is that of the first.
		const sides = { width: picture.width ?? first.width, height: picture.height ?? first.height };
		const box = this.#sized(judge, 1, sides, strip.frames[0]);
		if (!(
			box.width > 0 &&
			box.height > 0 &&
			Number.isFinite(box.width) &&
			Number.isFinite(box.height)
		))
			return null;
		const shown = mapSome(strip.frames, (art) => this.#posed(judge, 1, picture, art, box));
		const [start] = shown;
		if (!(start.box.height > 0 && Number.isFinite(start.box.height))) return null;
		const frames = mapSome(shown, ({ art }) => fitted(art, start.art, start.box));
		return { strip: { ...strip, frames }, box: start.box };
	}

	/** Judgements and digits, which are the same for all key counts elsewhere. */
	async shared(): Promise<Pick<Skin, 'judgements' | 'combo' | 'score'>> {
		const judgements: Skin['judgements'] = new Map();
		const judge = this.#judge();
		for (const [rank, grade] of GRADES) {
			const found = judge && (await this.#grade(judge, grade));
			if (found) judgements.set(rank, { strip: found.strip, height: found.box.height });
		}
		const combo = await this.#digits('{combo}');
		const accuracy = await this.#digits('{acc}');
		const score = withSigns(await this.#digits('{score}'), accuracy);
		return { judgements, combo, score };
	}

	async #digits(text: string): Promise<Digits | null> {
		const module = counterOf(this.#modules, text);
		const [picture] = module?.pictures ?? [];
		if (!module || !picture) return null;
		const { file, base, start, height } = picture;
		if (file === '' && base === '') return null;
		const names = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'dot', 'percent'];
		const arts: Art[] = [];
		for (const i of names.keys()) {
			const name = frameOf(file, base, start + i);
			const art = await this.#pictures.art(name);
			if (art) arts.push(art);
			else if (i < 10) return null;
			else break;
		}
		const [zero] = arts as [Art];
		// All digits have the scale of the 0.
		const size = height ?? zero.height;
		if (!(size > 0 && Number.isFinite(size))) return null;
		const scale = (size * TO_UNITS) / zero.height;
		if (!(scale > 0 && Number.isFinite(scale))) return null;
		const glyphs: Digits['glyphs'] = new Map();
		for (const [i, art] of arts.entries())
			glyphs.set(names[i] as string, { art, height: art.height * scale });
		return { glyphs, overlap: -module.padding * TO_UNITS };
	}
}
