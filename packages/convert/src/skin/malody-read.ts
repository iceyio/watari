/** Skins for the Key mode of Malody 4.3.7: one layout script for each key count. */
import { decodeChinese } from '../archive.ts';
import { nameOf } from '../paths.ts';
import { InputError } from '../types.ts';
import { parsePlist, type Frame } from './atlas.ts';
import { MOST_FRAMES, type Folder } from './folder.ts';
import { checkSize, drawn, shrink, stretched, type Layer } from './image.ts';
import { plain } from './ini.ts';
import {
	COMBO,
	decorate,
	fromTop,
	GRADES,
	hexColour,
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
	mapSome,
	SCREEN_WIDTH,
	stageWidth,
	type Art,
	type Column,
	type Digits,
	type Layout,
	type Placed,
	type Skin,
	type Some,
	type Strip
} from './model.ts';
import { parseMui, TO_UNITS, type Mui, type MuiNode, type Point } from './mui.ts';

const SCRIPT = /^script-key-(\d+)k\.mui$/;
/** Notes are drawn at this level. */
const NOTES = 10;
const MOST_LOOKUPS = 20_000;
const MOST_DECORATIONS = 1_000;
const MOST_DIGITS = 16;
/** The box of a node, and the point that it is placed by and turns around. */
interface Pivoted extends Box {
	pivot: Point;
}

/** The key counts a folder has scripts for. */
export function malodyScripts(folder: Folder): Map<number, string> {
	const found = folder.paths().flatMap((path): [number, string][] => {
		const keys = SCRIPT.exec(path)?.[1];
		return keys === undefined ? [] : [[Number(keys), path]];
	});
	return new Map(found.sort(([a], [b]) => a - b));
}

export async function readMalody(
	folder: Folder,
	keyCounts: Some<number>
): Promise<{ skin: Skin | null; refused: { keys: number; reason: string }[] }> {
	const scripts = malodyScripts(folder);
	const about = await preview(folder);
	const refused: { keys: number; reason: string }[] = [];
	// Each is unpacked once, since a script can include another many times.
	const texts = new Map<string, Promise<string | undefined>>();
	const text = (path: string) => {
		const known = texts.get(path.toLowerCase()) ?? script(folder, path);
		texts.set(path.toLowerCase(), known);
		return known;
	};
	let skin: Skin | null = null;
	const lookups = { count: 0 };
	const root = new Pictures(folder, lookups);
	for (const path of folder.paths()) if (/^[^/]+\.plist$/.test(path)) await root.addAtlas(path);
	for (const keys of keyCounts) {
		const mui = await parseMui(text, scripts.get(keys) ?? '', keys);
		const pictures = root.clone();
		for (const path of mui.atlases) await pictures.addAtlas(path);
		const reader = new Reader(mui, keys, pictures);
		const layout = await reader.layout();
		if (typeof layout === 'string') {
			refused.push({ keys, reason: layout });
			continue;
		}
		// What belongs to the whole skin comes from the first key count, as for osu!.
		skin ??= {
			game: 'malody',
			name: about.name,
			author: about.author || plain(mui.author),
			layouts: [],
			...(await reader.shared()),
			extras: new Map(),
			sounds: await sounds(folder, mui),
			cursorCentred: true
		};
		skin.layouts.push(layout);
	}
	return { skin, refused };
}

/** The text of a script, in UTF-8 or GBK. */
export async function script(folder: Folder, path: string): Promise<string | undefined> {
	const data = await (await folder.file(path, 1024 * 1024))?.arrayBuffer();
	return data && decodeChinese(data);
}

async function preview(folder: Folder): Promise<{ name: string; author: string }> {
	let about: unknown;
	try {
		about = JSON.parse((await script(folder, 'preview.json')) ?? '');
	} catch {
		// Many skins have none, or one with a comma too much.
	}
	const text = (key: string) => {
		const value = (about as Record<string, unknown> | null | undefined)?.[key];
		return typeof value === 'string' ? plain(value) : '';
	};
	return { name: text('title'), author: text('creator') };
}

async function sounds(folder: Folder, mui: Mui): Promise<Skin['sounds']> {
	const found: Skin['sounds'] = new Map();
	const paths = ['best', 'cool', 'good'].map((grade) => mui.sounds.get(grade));
	for (const [sound, path] of [
		['hit', paths.find(Boolean)],
		['miss', mui.sounds.get('miss')]
	] as const) {
		const extension = /\.(wav|mp3|ogg)$/i.exec(path ?? '')?.[1]?.toLowerCase();
		const file = path && extension && (await folder.file(path));
		if (file) found.set(sound, { file, extension });
	}
	return found;
}

/** The pictures of a skin, loose or in an atlas. */
class Pictures {
	#folder: Folder;
	#frames = new Map<string, Art>();
	#atlases = new Set<string>();
	#budget: { count: number };
	#framesCache = new Map<string, (Art | null)[]>();
	#firstCache = new Map<string, Art | null>();

	constructor(folder: Folder, budget: { count: number }) {
		this.#folder = folder;
		this.#budget = budget;
	}

	clone(): Pictures {
		const copy = new Pictures(this.#folder, this.#budget);
		copy.#frames = new Map(this.#frames);
		copy.#atlases = new Set(this.#atlases);
		return copy;
	}

	async addAtlas(path: string): Promise<void> {
		if (this.#atlases.has(path.toLowerCase())) return;
		this.#atlases.add(path.toLowerCase());
		const text = await this.#folder.text(path);
		if (text === undefined) return;
		const { image, frames } = parsePlist(text);
		const beside = image && path.slice(0, path.length - nameOf(path).length) + image;
		const sheet =
			(await this.#folder.art(path.replace(/plist$/i, 'png'))) ??
			(beside ? await this.#folder.art(beside) : null);
		if (!sheet) return;
		let loaded = false;
		for (const [name, frame] of frames) {
			const art = cut(sheet, name, frame);
			if (art) {
				this.#frames.set(name.toLowerCase(), art);
				loaded = true;
			}
		}
		if (loaded) {
			this.#framesCache.clear();
			this.#firstCache.clear();
		}
	}

	async #find(path: string | undefined, text: string): Promise<Art | null> {
		const name = text.toLowerCase();
		// Loose files go before the frames of an atlas.
		for (const file of [path, text])
			if (file !== undefined && this.#folder.has(file)) return this.#folder.art(file);
		return this.#frames.get(name) ?? this.#frames.get(nameOf(name)) ?? null;
	}

	async art(node: MuiNode | undefined, key: string): Promise<Art | null> {
		const text = node?.get(key);
		return text ? this.#find(node?.path(key), text) : null;
	}

	#range(node: MuiNode | undefined, key: string) {
		const text = node?.get(key) ?? '';
		const [, name, from = '', to = from] = /^(.*)\/(\d+)(?:-(\d+))?$/.exec(text) ?? [];
		if (name === undefined || from.length > MOST_DIGITS || to.length > MOST_DIGITS) return null;
		const first = Number(from);
		const end = Number(to);
		if (!Number.isSafeInteger(first) || !Number.isSafeInteger(end) || first > end) return null;
		const start = node?.path(key)?.replace(/\/[\d-]+$/, '');
		return { name, start, from, first, end };
	}

	async #frameAt(
		start: string | undefined,
		name: string,
		from: string,
		n: number
	): Promise<Art | null> {
		let art: Art | null = null;
		// The numbers of the files may be filled up with zeros or not.
		for (const digits of new Set([String(n), String(n).padStart(from.length, '0')]))
			art ??= await this.#find(start && `${start}-${digits}.png`, `${name}-${digits}.png`);
		return art;
	}

	/** `name/0-9` stands for `name-0.png` to `name-9.png`. */
	async frames(
		node: MuiNode | undefined,
		key: string,
		limit = MOST_FRAMES
	): Promise<(Art | null)[]> {
		const range = this.#range(node, key);
		if (!range) return [];
		const { name, start, from, first, end } = range;
		const count = Math.min(end - first + 1, limit);
		const cacheKey = JSON.stringify([start ?? '', node?.get(key) ?? '', count]);
		const cached = this.#framesCache.get(cacheKey);
		if (cached) return cached;
		if (this.#budget.count + count > MOST_LOOKUPS) {
			this.#budget.count = MOST_LOOKUPS + 1;
			return [];
		}
		this.#budget.count += count;
		const found: (Art | null)[] = [];
		for (let i = 0; i < count; i++) found.push(await this.#frameAt(start, name, from, first + i));
		this.#framesCache.set(cacheKey, found);
		return found;
	}

	/** The frames, or the single picture of a node. */
	async strip(
		node: MuiNode | undefined,
		key: string,
		ms: number,
		firstOnly = false
	): Promise<Strip | null> {
		if (!firstOnly) {
			const frames = (await this.frames(node, key)).filter((art) => art !== null);
			const [first = key === 'frame' ? await this.art(node, 'tex') : null, ...rest] = frames;
			return first && { frames: [first, ...rest], ms };
		}
		const range = this.#range(node, key);
		let first: Art | null = null;
		if (range) {
			const { name, start, from, first: startIndex, end } = range;
			const cacheKey = JSON.stringify([start ?? '', node?.get(key) ?? '']);
			const cached = this.#firstCache.get(cacheKey);
			if (cached !== undefined) {
				first = cached;
			} else {
				const count = Math.min(end - startIndex + 1, MOST_FRAMES);
				let exhausted = false;
				for (let i = 0; i < count; i++) {
					if (++this.#budget.count > MOST_LOOKUPS) {
						exhausted = true;
						break;
					}
					first = await this.#frameAt(start, name, from, startIndex + i);
					if (first) break;
				}
				if (!exhausted) this.#firstCache.set(cacheKey, first);
			}
		}
		if (!first && key === 'frame') first = await this.art(node, 'tex');
		return first && { frames: [first], ms };
	}
}

/** The part of the sheet with its transparent edges, null if there is no such part. */
function cut(sheet: Art, frame: string, place: Frame): Art | null {
	const { x, y, rotated, offset, source } = place;
	const [width, height] = rotated ? [place.height, place.width] : [place.width, place.height];
	const name = `${sheet.name}: ${frame}`;
	if (
		x < 0 ||
		y < 0 ||
		width < 1 ||
		height < 1 ||
		source.width < 1 ||
		source.height < 1 ||
		x + width > sheet.width ||
		y + height > sheet.height
	)
		return null;
	try {
		checkSize(name, Math.round(source.width), Math.round(source.height));
	} catch (error) {
		if (error instanceof InputError) return null;
		throw error;
	}
	const art: Art = { ...sheet, name, width, height, crop: { x, y } };
	if (!rotated && source.width === width && source.height === height) return art;
	const factor = shrink(source.width, source.height);
	const [sw, sh] = [
		Math.max(1, Math.round(source.width * factor)),
		Math.max(1, Math.round(source.height * factor))
	];
	const [sx, sy] = [sw / source.width, sh / source.height];
	const layer: Layer = {
		art: rotated ? { ...art, turn: 270 } : art,
		x: ((source.width - width) / 2 + offset.x) * sx,
		y: ((source.height - height) / 2 - offset.y) * sy,
		width: width * sx,
		height: height * sy
	};
	return {
		name,
		width: sw,
		height: sh,
		density: 1,
		parts: { width: sw, height: sh, layers: [layer] }
	};
}

/** From 0 to 1. */
function visible(node: MuiNode): number {
	return Math.min(100, Math.max(0, node.number('opacity', 100))) / 100;
}

function colourOf(node: MuiNode) {
	return hexColour(node.get('color') ?? '');
}

/** Where the middle of a picture in three parts starts and ends, in pixels. */
function partOf(node: MuiNode): number[] {
	return (node.get('part') ?? '').split(',').map((n) => parseFloat(n));
}

/** The part of a note that its hold is made of. */
function middleOf(node: MuiNode, art: Art): Art {
	let [start = NaN, end = NaN] = partOf(node);
	// What the game takes without that setting, and for 0,0.
	if (Number.isNaN(start) || Number.isNaN(end)) [start, end] = [0, 1];
	else if (start === 0 && end === 0) [start, end] = [art.width / 3, (art.width * 2) / 3];
	if (!(start >= 0 && start < end && end <= art.height)) [start, end] = [0, art.height];
	const { name, width } = art;
	const rawHeight = Math.max(1, Math.round(end - start));
	const factor = shrink(width, rawHeight);
	const [w, h] = [
		Math.max(1, Math.round(width * factor)),
		Math.max(1, Math.round(rawHeight * factor))
	];
	const [sx, sy] = [w / width, h / rawHeight];
	const layers = [{ art, x: 0, y: -start * sy, width: width * sx, height: art.height * sy }];
	return { name, width: w, height: h, density: 1, parts: { width: w, height: h, layers } };
}

class Reader {
	#mui: Mui;
	#keys: number;
	#pictures: Pictures;
	/** The factor that a tilted stage has at its hit line, and what is there. */
	#tilt = { scale: 1, from: 0, to: 0 };
	#up = false;

	constructor(mui: Mui, keys: number, pictures: Pictures) {
		this.#mui = mui;
		this.#keys = keys;
		this.#pictures = pictures;
	}

	#box(node: MuiNode, art: Art | null, anchor = 4, pos = 'pos', size = 'size'): Pivoted {
		const given = node.point(size) ?? node.point('size') ?? { x: 0, y: 0 };
		let [width, height] = [Math.abs(given.x), Math.abs(given.y)];
		// A side of 0 follows from the picture.
		if (art && !width && !height) [width, height] = [art.width * TO_UNITS, art.height * TO_UNITS];
		else if (art && !width) width = (height * art.width) / art.height;
		else if (art && !height) height = (width * art.height) / art.width;
		const own = (node.get('anchor') ?? '').split(',').map((part) => parseInt(part, 10));
		const [first = NaN, second] = own;
		const place = Math.min(8, Math.max(0, Number.isNaN(first) ? anchor : first));
		// From the top left to the bottom right, or in pixels of the picture from its lower left.
		const [ax, ay] =
			second !== undefined && art
				? [first / art.width || 0, second / art.height || 0]
				: [(place % 3) / 2, 1 - Math.floor(place / 3) / 2];
		const at = node.point(pos) ?? { x: 0, y: 0 };
		const parent = this.#mui.nodes.get(node.get('parent')?.toLowerCase() ?? '');
		const start =
			parent && parent !== node && !parent.get('parent') ? this.#box(parent, null) : null;
		const pivot = { x: (start?.x ?? 0) + at.x, y: (start?.y ?? 0) + at.y };
		return { x: pivot.x - ax * width, y: pivot.y - ay * height, width, height, pivot };
	}

	/** The picture as the node shows it: turned over, turned around its anchor, coloured and see-through. */
	#posed(node: MuiNode, art: Art, own: Pivoted): { art: Art; box: Box } {
		const flip = node.number('flip', -1);
		return posed(art, own, own.pivot, {
			degrees: Math.trunc(node.number('rotate', 0)) % 360,
			flipX: flip === 0,
			flipY: flip === 1,
			alpha: visible(node),
			tint: colourOf(node)
		});
	}

	/** Malody tilts its notes, and what has a level from 1 to 98. */
	#tilted(node: MuiNode): boolean {
		const z = node.number('zindex', 0);
		return this.#mui.tilt !== null && z >= 1 && z <= 98;
	}

	/** On a stage that stands straight, everything keeps its place to the hit line. */
	#straight(box: Box): Box {
		const { scale, from, to } = this.#tilt;
		return {
			x: SCREEN_WIDTH / 2 + (box.x - SCREEN_WIDTH / 2) * scale,
			y: to + (box.y - from) * scale,
			width: box.width * scale,
			height: box.height * scale
		};
	}

	/** Where the camera of Malody shows a height of its tilted stage, and how large. */
	#seen(y: number): { y: number; scale: number } {
		const angle = ((this.#mui.tilt ?? 0) * Math.PI) / 180;
		const middle = 768 / 2;
		const eye = 768 / 1.1566;
		const view = Math.atan(middle / eye);
		const stretch = Math.cos(view) / Math.cos(view + angle);
		const scale = 1 / (1 + (y * stretch * Math.sin(angle)) / eye);
		const seen = middle + (stretch * y * Math.cos(angle) - middle) * scale;
		// Stages that lie almost flat have no sensible place for this.
		return scale > 0.2 && scale < 5 && Math.abs(seen) < 2000 ? { y: seen, scale } : { y, scale: 1 };
	}

	/** The middle of something that is no part of the columns. */
	#middle(node: MuiNode, box: Box): { y: number; scale: number } {
		if (!this.#tilted(node)) return { y: fromTop(box, this.#up).middle, scale: 1 };
		const { y, scale } = this.#seen(box.y + box.height / 2);
		return { y: this.#up ? y : 768 - y, scale };
	}

	/** The layout, or why there is none. */
	async layout(): Promise<Layout | string> {
		const { nodes } = this.#mui;
		const keys = this.#keys;
		const notes: { node: MuiNode; tap: Art | null; near: Box; far: Box }[] = [];
		for (let n = 1; n <= keys; n++) {
			const node = nodes.get(`note-${n}`);
			if (!node?.point('pos') || !node.point('pos2'))
				return `Its script has no place for the notes of column ${n}.`;
			const tap =
				(await this.#pictures.art(node, 'tex')) ??
				(await this.#pictures.strip(node, 'frame', 0, true))?.frames[0] ??
				null;
			const near = this.#box(node, tap, 4, 'pos2', 'size2');
			if (near.width < 1 || near.height < 1)
				return `The notes of column ${n} have no size in its script.`;
			notes.push({ node, tap, near, far: this.#box(node, tap) });
		}
		const middle = ({ x, width }: Box) => x + width / 2;
		const ups = notes.filter(({ near, far }) => far.y < near.y);
		const sideways = notes.some(
			({ near, far }) => Math.abs(middle(far) - middle(near)) >= Math.abs(far.y - near.y)
		);
		if (sideways || (ups.length > 0 && ups.length < keys))
			return 'Its notes come from several directions. The other games have straight columns only.';
		this.#up = ups.length > 0;

		const edge = ({ y, height }: Box) => (this.#up ? y + height : y);
		const edges = notes.map(({ near }) => edge(near));
		const from = edges.reduce((a, b) => a + b, 0) / keys;
		const { y: to, scale } = this.#mui.tilt === null ? { y: from, scale: 1 } : this.#seen(from);
		this.#tilt = { scale, from, to };

		const boxes = notes.map(({ near }) => this.#straight(near));
		const lefts = boxes.map(({ x }) => x);
		const rights = boxes.map(({ x, width }) => x + width);
		if (
			lefts.some((left, i) => i > 0 && left < (lefts[i - 1] ?? 0) + (boxes[i - 1]?.width ?? 0) / 2)
		)
			return 'Its columns lie on top of each other, or are not in order from left to right.';
		const hitY = this.#up ? to : 768 - to;
		const noteBase = boxes[0]?.width ?? 1;
		const columns: Column[] = [];
		for (const [i, { node, tap }] of notes.entries()) {
			const box = boxes[i] as Box;
			columns.push({
				width: box.width,
				gap: i < keys - 1 ? (lefts[i + 1] ?? 0) - (rights[i] ?? 0) : 0,
				...(await this.#note(node, tap, box, noteBase)),
				...(await this.#receptor(i + 1, box, hitY)),
				tapScale: 0,
				holdScale: 0,
				background: null,
				light: null
			});
		}
		const left = lefts[0] ?? 0;
		const layout: Layout = {
			keys,
			columns,
			centre: 0,
			hitY,
			noteBase,
			scroll: this.#up ? 'up' : 'down',
			receptorsOnTop: (nodes.get('key-1')?.number('zindex', 0) ?? 0) > NOTES,
			// Malody never turns a picture over.
			flipNotes: false,
			flipTails: false,
			bodyRepeats: notes[0]?.node.number('type', 1) === 3,
			comboY: COMBO,
			judgementY: JUDGEMENTS,
			barLine: nodes.get('bar')?.get('tex') ? WHITE : NOTHING,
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
		layout.centre = left + stageWidth(layout) / 2 - SCREEN_WIDTH / 2;
		await this.#lights(layout, boxes);
		await this.#stage(layout, left);
		const judge = nodes.get('judge-1');
		const burst =
			judge &&
			this.#box(judge, (await this.#pictures.strip(judge, 'frame', 0, true))?.frames[0] ?? null, 6);
		if (judge && burst) layout.judgementY = this.#middle(judge, burst).y;
		const combo = nodes.get('score-combo');
		if (combo) {
			const box = this.#box(combo, null, 0, 'pos', 'fsize');
			layout.comboY = this.#middle(combo, box).y;
			if (burst) stack(layout, burst, box);
		}
		return layout;
	}

	async #note(
		node: MuiNode,
		tap: Art | null,
		box: Box,
		noteBase: number
	): Promise<Pick<Column, 'note' | 'head' | 'body' | 'tail'>> {
		const type = node.number('type', 1);
		// Any other type makes the whole hold out of the picture of the note.
		const single = type !== 2 && type !== 3;
		const read = async (key: string) => (single ? null : this.#pictures.art(node, key));
		const shape = drawn('Notes', 'bar', [235, 238, 242, 255], 256, 256 * (box.height / box.width));
		// Both sizes of a long note are those of the column, so the head and the end follow the note.
		const size = (art: Art) => {
			const flat = node.point('size2') ?? node.point('size');
			const height = flat?.x && flat.y ? box.height : (box.width * art.height) / art.width;
			// In the other games the picture itself has these proportions.
			return stretched(art, height / noteBase);
		};
		const note = size(tap ?? shape);
		const headArt = await read('tex5');
		const head = headArt ? size(headArt) : note;
		const tailArt = await read('tex3');
		const body = single ? tap && middleOf(node, tap) : await read('tex2');
		const still = (art: Art): Some<Strip> => [{ frames: [art], ms: 60 }];
		return {
			note: still(note),
			head: still(head),
			body: { frames: [body ?? drawn('blank', 'fill', NOTHING, 256, 64)], ms: 30 },
			tail: tailArt ? size(tailArt) : head
		};
	}

	async #receptor(
		n: number,
		column: Box,
		hitY: number
	): Promise<Pick<Column, 'receptor' | 'pressed'>> {
		const node = this.#mui.nodes.get(`key-${n}`);
		const up = await this.#pictures.art(node, 'tex');
		const down = await this.#pictures.art(node, 'tex2');
		const art = up ?? down;
		const none = (): Placed => ({
			art: drawn('blank', 'fill', NOTHING, 256, 64),
			height: column.width / 4,
			bottom: hitY
		});
		if (!node || !art) return { receptor: none(), pressed: none() };
		const own = this.#box(node, art);
		const posed = this.#posed(node, art, own).box;
		const box = this.#tilted(node) ? this.#straight(posed) : posed;
		const shared = Math.min(box.x + box.width, column.x + column.width) - Math.max(box.x, column.x);
		if (shared < column.width / 4) return { receptor: none(), pressed: none() };
		const place = (art: Art) => onColumn(this.#posed(node, art, own).art, box, column, this.#up);
		const receptor = up ? place(up) : { ...place(art), art: none().art };
		return { receptor, pressed: down ? place(down) : receptor };
	}

	/** The light of pressed columns and of hits. */
	async #lights(layout: Layout, columns: Box[]): Promise<void> {
		const { nodes } = this.#mui;
		const turned = this.#up ? { flip: true } : {};
		for (const [i, column] of columns.entries()) {
			const node = nodes.get(`press-${i + 1}`);
			const frames = (await this.#pictures.strip(node, 'frame', 0))?.frames;
			const own = layout.columns[i];
			if (!node || !frames || !own) continue;
			own.light = WHITE;
			const { art, box: posed } = this.#posed(node, frames[0], this.#box(node, frames[0]));
			const box = this.#tilted(node) ? this.#straight(posed) : posed;
			layout.light ??= onColumn(art, box, column, this.#up);
		}
		for (const [i, column] of columns.entries()) {
			const node = nodes.get(`hit-${i + 1}`);
			const own = layout.columns[i];
			if (!node || !own) continue;
			// Without a time of its own a frame stays for 10 ms.
			const ms = Math.max(1, node.number('interval', 10));
			for (const [kind, key, scale] of [
				['tap', 'frame', 'tapScale'],
				['hold', 'frame2', 'holdScale']
			] as const) {
				const strip = await this.#pictures.strip(node, key, ms, Boolean(layout[kind]));
				if (!strip) continue;
				const [start] = strip.frames;
				const plainBox = this.#box(node, start);
				const { art, box: posed } = this.#posed(node, start, plainBox);
				const box = this.#tilted(node) ? this.#straight(posed) : posed;
				own[scale] = box.width / (layout[kind]?.frames[0] ?? art).width;
				if (layout[kind]) continue;
				const frames = mapSome(strip.frames, (frame) => {
					// All frames have the scale of the first.
					const [width, height] = [
						(plainBox.width * frame.width) / start.width,
						(plainBox.height * frame.height) / start.height
					];
					const { art } = this.#posed(node, frame, { ...plainBox, width, height });
					return { ...art, ...turned };
				});
				layout[kind] = { frames, ms };
				layout.glow = {
					x: box.x + box.width / 2 - (column.x + column.width / 2),
					y: fromTop(box, this.#up).middle - layout.hitY
				};
			}
		}
		lightAll(layout);
	}

	async #decoration(node: MuiNode): Promise<Decoration | null> {
		const type = node.number('type', 0);
		if (visible(node) === 0 || type === 1 || type > 5) return null;
		let art: Art | null;
		if (type === 2) {
			const colour = colourOf(node);
			if (!colour) return null;
			art = drawn(node.name, 'fill', colour, 1, 1);
		} else {
			const frames = (await this.#pictures.strip(node, 'frame', 0, true))?.frames;
			art = frames?.[0] ?? null;
		}
		if (!art) return null;
		const own = this.#box(node, art, type === 2 ? 0 : 4);
		const posed = this.#posed(node, type === 4 ? this.#sliced(node, art, own) : art, own);
		const box = this.#tilted(node) ? this.#straight(posed.box) : posed.box;
		const z = node.number('zindex', 0);
		return { box, z, art: posed.art };
	}

	/** A picture whose middle is stretched while its sides keep their size. */
	#sliced(node: MuiNode, art: Art, box: Box): Art {
		const [start = NaN, end = NaN] = partOf(node);
		if (node.number('type2', 0) !== 0) return art;
		return sliced(art, box, [start, 0, art.width - end, 0], TO_UNITS, 0.5);
	}

	/** Everything the skin draws around the notes. */
	async #stage(layout: Layout, left: number): Promise<void> {
		const all: Decoration[] = [];
		for (const node of this.#mui.nodes.values()) {
			const found = node.name.startsWith('_') && (await this.#decoration(node));
			if (found) {
				all.push(found);
				if (all.length >= MOST_DECORATIONS) break;
			}
		}
		decorate(layout, left, all);
	}

	/** Judgements and digits, which are the same for all key counts elsewhere. */
	async shared(): Promise<Pick<Skin, 'judgements' | 'combo' | 'score'>> {
		const { nodes } = this.#mui;
		const judgements: Skin['judgements'] = new Map();
		const judge = nodes.get('judge-1');
		if (judge) {
			const moving = judge.number('type', judge.get('frame2') ? 3 : 1) === 3;
			const ms = moving ? Math.max(1, judge.number('interval', 10)) : 50;
			const single = moving ? [] : await this.#pictures.frames(judge, 'frame', 4);
			const [scaler] = single;
			for (const [rank, grade] of GRADES) {
				const still = single[grade];
				const strip: Strip | null = moving
					? await this.#pictures.strip(judge, grade ? `frame${grade + 1}` : 'frame', ms)
					: still
						? { frames: [still], ms }
						: null;
				if (!strip) continue;
				// Single pictures all have the scale of the first.
				const own = strip.frames[0];
				const box = this.#box(judge, scaler ?? own, 6);
				const height =
					((box.height * own.height) / (scaler ?? own).height) * this.#middle(judge, box).scale;
				if (height > 0 && Number.isFinite(height)) judgements.set(rank, { strip, height });
			}
		}
		const combo = await this.#digits(nodes.get('score-combo'));
		const accuracy = await this.#digits(nodes.get('score-acc'));
		const score = withSigns(await this.#digits(nodes.get('score-score')), accuracy);
		return { judgements, combo, score };
	}

	async #digits(node: MuiNode | undefined): Promise<Digits | null> {
		const frames = await this.#pictures.frames(node, 'frame', 12);
		const [zero] = frames;
		if (!node || !zero || frames.slice(0, 10).filter(Boolean).length < 10) return null;
		const fsize = node.point('fsize')?.y;
		const size = fsize === undefined || fsize === 0 ? zero.height * TO_UNITS : fsize;
		if (!(size > 0 && Number.isFinite(size))) return null;
		// All digits have the scale of the 0.
		const scale =
			(size * this.#middle(node, this.#box(node, zero, 0, 'pos', 'fsize')).scale) / zero.height;
		if (!(scale > 0 && Number.isFinite(scale))) return null;
		const names = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'percent', 'dot'];
		const glyphs: Digits['glyphs'] = new Map();
		for (const [i, name] of names.entries()) {
			const art = frames[i];
			if (art) glyphs.set(name, { art, height: art.height * scale });
		}
		const step = node.point('pos2');
		const advance = step ? step.x / TO_UNITS : 1;
		return { glyphs, overlap: (1 - advance) * zero.width * scale };
	}
}
