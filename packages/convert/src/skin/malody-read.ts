/** Skins for the Key mode of Malody 4.3.7: one layout script for each key count. */
import { decodeChinese } from '../archive.ts';
import { nameOf } from '../paths.ts';
import { InputError } from '../types.ts';
import { parsePlist, type Frame } from './atlas.ts';
import { MOST_FRAMES, reportUnused, type Folder, type Report } from './folder.ts';
import { checkSize, drawn, shrink, stretched, type Layer } from './image.ts';
import { plain } from './ini.ts';
import {
	mapSome,
	SCREEN_WIDTH,
	stageWidth,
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
import { parseMui, TO_UNITS, type Mui, type MuiNode, type Point } from './mui.ts';

const SCRIPT = /^script-key-(\d+)k\.mui$/;
/** Notes are drawn at this level. */
const NOTES = 10;
/** Pictures made of several nodes have the pixels of a screen this high. */
const SHARP = 1080 / 768;
/** A picture across the stage that is no higher than this, and as near to the hit line, belongs to it. */
const THIN = 64;
const WHITE: Colour = [255, 255, 255, 255];
const NOTHING: Colour = [0, 0, 0, 0];
/** Places of the combo and the judgements in osu!, for a skin that has none. */
const COMBO = 178;
const JUDGEMENTS = 480;
/** Malody has four judgements: Best, Cool, Good and Miss. */
const GRADES: [Rank, grade: number][] = [
	['marvellous', 0],
	['perfect', 0],
	['great', 1],
	['good', 2],
	['okay', 2],
	['miss', 3]
];

/** In units, from the left and from the bottom of the screen. */
interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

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
	report: Report,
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
	for (const keys of keyCounts) {
		const mui = await parseMui(text, scripts.get(keys) ?? '', keys);
		for (const problem of mui.problems) report.add('dropped', 'Layout script', problem, keys);
		const pictures = new Pictures(folder, report, keys);
		for (const path of folder.paths())
			if (/^[^/]+\.plist$/.test(path)) await pictures.addAtlas(path);
		for (const path of mui.atlases) await pictures.addAtlas(path);
		const reader = new Reader(mui, keys, pictures, report);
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
			sounds: await sounds(folder, mui, report),
			cursorCentred: true
		};
		skin.layouts.push(layout);
	}
	return { skin, refused };
}

async function script(folder: Folder, path: string): Promise<string | undefined> {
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

async function sounds(folder: Folder, mui: Mui, report: Report): Promise<Skin['sounds']> {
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
	if (new Set(paths.filter(Boolean)).size > 1)
		report.add(
			'dropped',
			'Sounds of judgements',
			'The other games have one hit sound for all judgements, so only the best is kept.'
		);
	return found;
}

/** The pictures of a skin, loose or in an atlas. */
class Pictures {
	#folder: Folder;
	#report: Report;
	#keys: number;
	#frames = new Map<string, Art>();
	#atlases = new Set<string>();

	constructor(folder: Folder, report: Report, keys: number) {
		this.#folder = folder;
		this.#report = report;
		this.#keys = keys;
	}

	async addAtlas(path: string): Promise<void> {
		if (this.#atlases.has(path.toLowerCase())) return;
		this.#atlases.add(path.toLowerCase());
		const text = await this.#folder.text(path);
		if (text === undefined) {
			this.#report.add('dropped', path, 'The skin names this atlas but does not have it.');
			return;
		}
		const { image, frames } = parsePlist(text);
		const beside = image && path.slice(0, path.length - nameOf(path).length) + image;
		const sheet =
			(await this.#folder.art(path.replace(/plist$/i, 'png'))) ??
			(beside ? await this.#folder.art(beside) : null);
		if (!sheet) {
			this.#report.add('dropped', path, 'The picture of this atlas is missing.');
			return;
		}
		for (const [name, frame] of frames) {
			const art = cut(sheet, name, frame);
			if (art) this.#frames.set(name.toLowerCase(), art);
			else this.#report.add('dropped', name, 'It lies outside of the picture of its atlas.');
		}
	}

	async #find(path: string | undefined, text: string): Promise<Art | null> {
		const name = text.toLowerCase();
		// Loose files go before the frames of an atlas.
		for (const file of [path, text])
			if (file !== undefined && this.#folder.has(file)) return this.#folder.art(file);
		return this.#frames.get(name) ?? this.#frames.get(nameOf(name)) ?? null;
	}

	#missing(text: string): void {
		const why = 'The skin names it but does not have it, or it is damaged.';
		this.#report.add('dropped', `Picture ${text.slice(0, 200)}`, why, this.#keys);
	}

	async art(node: MuiNode | undefined, key: string): Promise<Art | null> {
		const text = node?.get(key);
		if (!text) return null;
		const art = await this.#find(node?.path(key), text);
		if (!art) this.#missing(text);
		return art;
	}

	/** `name/0-9` stands for `name-0.png` to `name-9.png`. */
	async frames(node: MuiNode | undefined, key: string): Promise<(Art | null)[]> {
		const text = node?.get(key) ?? '';
		const [, name, from = '', to = from] = /^(.*)\/(\d+)(?:-(\d+))?$/.exec(text) ?? [];
		const start = node?.path(key)?.replace(/\/[\d-]+$/, '');
		if (name === undefined) {
			if (text) this.#missing(text);
			return [];
		}
		const found: (Art | null)[] = [];
		const last = Math.min(Number(to), Number(from) + MOST_FRAMES - 1);
		for (let n = Number(from); n <= last; n++) {
			let art: Art | null = null;
			// The numbers of the files may be filled up with zeros or not.
			for (const digits of new Set([String(n), String(n).padStart(from.length, '0')]))
				art ??= await this.#find(start && `${start}-${digits}.png`, `${name}-${digits}.png`);
			found.push(art);
		}
		if (found.includes(null)) this.#missing(text);
		return found;
	}

	/** The frames, or the single picture of a node. */
	async strip(node: MuiNode | undefined, key: string, ms: number): Promise<Strip | null> {
		const frames = (await this.frames(node, key)).filter((art) => art !== null);
		const [first = key === 'frame' ? await this.art(node, 'tex') : null, ...rest] = frames;
		return first && { frames: [first, ...rest], ms };
	}
}

/** The part of the sheet with its transparent edges, null if there is no such part. */
function cut(sheet: Art, frame: string, place: Frame): Art | null {
	const { x, y, rotated, offset, source } = place;
	const [width, height] = rotated ? [place.height, place.width] : [place.width, place.height];
	const name = `${sheet.name}: ${frame}`;
	if (x < 0 || y < 0 || x + width > sheet.width || y + height > sheet.height) return null;
	try {
		checkSize(name, Math.round(source.width), Math.round(source.height));
	} catch (error) {
		if (error instanceof InputError) return null;
		throw error;
	}
	const art: Art = { ...sheet, name, width, height, crop: { x, y } };
	if (!rotated && source.width === width && source.height === height) return art;
	const layer: Layer = {
		art: rotated ? { ...art, turn: 270 } : art,
		x: (source.width - width) / 2 + offset.x,
		y: (source.height - height) / 2 - offset.y,
		width,
		height
	};
	return { name, ...source, density: 1, parts: { ...source, layers: [layer] } };
}

/** From 0 to 1. */
function visible(node: MuiNode): number {
	return Math.min(100, Math.max(0, node.number('opacity', 100))) / 100;
}

function colourOf(node: MuiNode): Colour | null {
	const hex = /^#?([\da-f]{6})$/i.exec(node.get('color') ?? '')?.[1];
	if (hex === undefined) return null;
	const value = parseInt(hex, 16);
	return [value >> 16, (value >> 8) & 255, value & 255, 255];
}

/** Whether a node shows its picture in another way than it is. */
function changed(node: MuiNode): boolean {
	const colour = colourOf(node);
	return (
		Math.trunc(node.number('rotate', 0)) % 360 !== 0 ||
		// The game itself does not turn over notes, and shows judgements in full.
		(!node.name.startsWith('note-') && [0, 1].includes(node.number('flip', -1))) ||
		(node.name !== 'judge-1' && visible(node) < 1) ||
		(colour?.some((part) => part !== 255) ?? false)
	);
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
	const height = Math.max(1, Math.round(end - start));
	const layers = [{ art, x: 0, y: -start, width, height: art.height }];
	return { name, width, height, density: 1, parts: { width, height, layers } };
}

/** Lies on its place in a picture of the whole screen or of a part of it. */
interface Decoration {
	node: MuiNode;
	box: Box;
	z: number;
	art: Art;
}

class Reader {
	#mui: Mui;
	#keys: number;
	#pictures: Pictures;
	#report: Report;
	/** The factor that a tilted stage has at its hit line, and what is there. */
	#tilt = { scale: 1, from: 0, to: 0 };
	#up = false;

	constructor(mui: Mui, keys: number, pictures: Pictures, report: Report) {
		this.#mui = mui;
		this.#keys = keys;
		this.#pictures = pictures;
		this.#report = report;
	}

	#say(level: 'approximated' | 'dropped', what: string, why: string): void {
		this.#report.add(level, what, why, this.#keys);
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
		const degrees = Math.trunc(node.number('rotate', 0)) % 360;
		const flip = node.number('flip', -1);
		const alpha = visible(node);
		// A colour of its own has it already, and white changes nothing.
		const colour = art.shape ? null : colourOf(node);
		const tint = colour?.some((part) => part !== 255) ? colour : null;
		if (node.number('blend', 0) !== 0 && !node.name.startsWith('hit-'))
			this.#say(
				'approximated',
				'Pictures that glow',
				'Malody adds their light to what is behind them. Here they cover it.'
			);
		if (!degrees && flip !== 0 && flip !== 1 && alpha === 1 && !tint) return { art, box: own };
		const { pivot } = own;
		const angle = (degrees * Math.PI) / 180;
		const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
		const [dx, dy] = [own.x + own.width / 2 - pivot.x, own.y + own.height / 2 - pivot.y];
		const width = Math.abs(own.width * cos) + Math.abs(own.height * sin);
		const height = Math.abs(own.width * sin) + Math.abs(own.height * cos);
		const box = {
			x: pivot.x + dx * cos + dy * sin - width / 2,
			y: pivot.y + dy * cos - dx * sin - height / 2,
			width,
			height
		};
		const fine = Math.min(8, Math.max(art.width / own.width, SHARP));
		const scale = fine * shrink(width * fine, height * fine);
		const [w, h] = [width, height].map((side) => Math.max(1, Math.round(side * scale))) as [
			number,
			number
		];
		// Art is turned over after its turn, a node before.
		const turn = flip === 0 ? 180 - degrees : flip === 1 ? -degrees : degrees;
		const layer: Layer = {
			art: { ...art, turn: (turn + 360) % 360, flip: flip === 0 || flip === 1 },
			x: (w - own.width * scale) / 2,
			y: (h - own.height * scale) / 2,
			width: own.width * scale,
			height: own.height * scale,
			alpha,
			...(tint ? { tint } : {})
		};
		const parts = { width: w, height: h, layers: [layer] };
		return { art: { name: art.name, width: w, height: h, density: 1, parts }, box };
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

	/** Heights from the top, as if notes fell down. */
	#place(box: Box): { bottom: number; middle: number } {
		const bottom = this.#up ? box.y + box.height : 768 - box.y;
		return { bottom, middle: bottom - box.height / 2 };
	}

	/** The middle of something that is no part of the columns. */
	#middle(node: MuiNode, box: Box): { y: number; scale: number } {
		if (!this.#tilted(node)) return { y: this.#place(box).middle, scale: 1 };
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
				(await this.#pictures.strip(node, 'frame', 0))?.frames[0] ??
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
		if (Math.max(...edges) - Math.min(...edges) > 2)
			this.#say(
				'approximated',
				'Hit line',
				'It is not the same for all columns, so they get the mean.'
			);
		const { y: to, scale } = this.#mui.tilt === null ? { y: from, scale: 1 } : this.#seen(from);
		this.#tilt = { scale, from, to };
		if (this.#mui.tilt !== null)
			this.#say(
				'approximated',
				'Tilted stage',
				'The other games have none, so it stands straight, as wide as it is at the hit line.'
			);
		else if (notes.some(({ near, far }) => Math.abs(middle(far) - middle(near)) > 4))
			this.#say(
				'approximated',
				'Fanned columns',
				'The other games have straight ones, so they are as wide as at the hit line.'
			);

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
		if (layout.barLine === WHITE)
			this.#say(
				'approximated',
				'Bar line',
				'The other games draw a plain line and no picture, so it is white.'
			);
		await this.#lights(layout, boxes);
		await this.#stage(layout, left);
		const judge = nodes.get('judge-1');
		const burst =
			judge &&
			this.#box(judge, (await this.#pictures.strip(judge, 'frame', 0))?.frames[0] ?? null, 6);
		if (judge && burst) layout.judgementY = this.#middle(judge, burst).y;
		const combo = nodes.get('score-combo');
		if (combo) {
			const box = this.#box(combo, null, 0, 'pos', 'fsize');
			layout.comboY = this.#middle(combo, box).y;
			const apart = burst ? (burst.height + box.height) / 2 : 0;
			const beside = burst && Math.abs(middle(burst) - middle(box)) > apart;
			if (beside && Math.abs(layout.comboY - layout.judgementY) < apart) {
				layout.comboY = layout.judgementY - apart;
				this.#say(
					'approximated',
					'Combo position',
					'The skin has it beside the judgement. The other games have both in the middle, so it is above.'
				);
			}
		}
		this.#leftOver();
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
		if (!tap)
			this.#say(
				'approximated',
				'Notes',
				'The skin has no picture for some columns, so Watari drew a plain one.'
			);
		const shape = drawn('Notes', 'bar', [235, 238, 242, 255], 256, 256 * (box.height / box.width));
		// Both sizes of a long note are those of the column, so the head and the end follow the note.
		const size = (art: Art) => {
			const flat = node.point('size2') ?? node.point('size');
			const height = flat?.x && flat.y ? box.height : (box.width * art.height) / art.width;
			// In the other games the picture itself has these proportions.
			return stretched(art, height / noteBase);
		};
		const note = size(tap ?? shape);
		if (single)
			this.#say(
				'approximated',
				'Holds of one picture',
				'Malody stretches the middle of the note. Here that is the body, between two whole notes.'
			);
		if (node.get('tex4'))
			this.#say(
				'dropped',
				'Notes hit together',
				'The other games have no picture of their own for them.'
			);
		const headArt = await read('tex5');
		const head = headArt ? size(headArt) : note;
		const tailArt = await read('tex3');
		const body = single ? tap && middleOf(node, tap) : await read('tex2');
		if (type === 2 && node.get('part'))
			this.#say(
				'approximated',
				'Ends of hold bodies',
				'Malody keeps their size. The other games stretch or repeat the whole picture.'
			);
		if (!body)
			this.#say(
				'approximated',
				'Hold bodies',
				'The skin has no picture for some columns, so they stay empty.'
			);
		const still = (art: Art): Some<Strip> => [{ frames: [art], ms: 60 }];
		return {
			note: still(note),
			head: still(head),
			body: { frames: [body ?? drawn('blank', 'fill', NOTHING, 256, 64)], ms: 30 },
			tail: tailArt ? size(tailArt) : head
		};
	}

	/** A picture on the column, cut to its width. */
	#onColumn(art: Art, box: Box, column: Box): Placed {
		const { bottom } = this.#place(box);
		const same = Math.abs(box.x - column.x) < 0.5 && Math.abs(box.width - column.width) < 0.5;
		const turned = this.#up ? { flip: true } : {};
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
		if (shared < column.width / 4) {
			this.#say(
				'dropped',
				'Keys beside the columns',
				'The other games draw keys inside of their column only.'
			);
			return { receptor: none(), pressed: none() };
		}
		if (box.width > column.width + 1)
			this.#say(
				'approximated',
				'Receptors',
				'Some are wider than their column. The other games keep them inside, so their sides are cut off.'
			);
		const place = (art: Art) => this.#onColumn(this.#posed(node, art, own).art, box, column);
		const receptor = up ? place(up) : { ...place(art), art: none().art };
		return { receptor, pressed: down ? place(down) : receptor };
	}

	/** The light of pressed columns and of hits. */
	async #lights(layout: Layout, columns: Box[]): Promise<void> {
		const { nodes } = this.#mui;
		const turned = this.#up ? { flip: true } : {};
		const names = new Set<string>();
		for (const [i, column] of columns.entries()) {
			const node = nodes.get(`press-${i + 1}`);
			const frames = (await this.#pictures.strip(node, 'frame', 0))?.frames;
			const own = layout.columns[i];
			if (!node || !frames || !own) continue;
			if (frames.length > 1) this.#motion();
			names.add(frames[0].name);
			own.light = WHITE;
			const { art, box: posed } = this.#posed(node, frames[0], this.#box(node, frames[0]));
			const box = this.#tilted(node) ? this.#straight(posed) : posed;
			layout.light ??= this.#onColumn(art, box, column);
		}
		if (names.size > 1)
			this.#say(
				'approximated',
				'Column lights',
				'The other games have one picture for all columns, so they get that of the first.'
			);
		const differ = new Set<string>();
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
				const strip = await this.#pictures.strip(node, key, ms);
				if (!strip) continue;
				const [start] = strip.frames;
				const plainBox = this.#box(node, start);
				const { art, box: posed } = this.#posed(node, start, plainBox);
				const box = this.#tilted(node) ? this.#straight(posed) : posed;
				own[scale] = box.width / art.width;
				differ.add(`${kind} ${start.name}`);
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
					y: this.#place(box).middle - layout.hitY
				};
			}
			if (node.get('frame3'))
				this.#say(
					'dropped',
					'Light at the end of holds',
					'The other games have no picture for it.'
				);
		}
		for (const scale of ['tapScale', 'holdScale'] as const) {
			const some = layout.columns.find((column) => column[scale] > 0)?.[scale];
			for (const column of layout.columns)
				if (some !== undefined && column[scale] === 0) {
					column[scale] = some;
					this.#say(
						'approximated',
						'Hit lighting of some columns',
						'The skin has none there. The other games have one picture for all columns, so all light up.'
					);
				}
		}
		if (differ.size > 2)
			this.#say(
				'approximated',
				'Hit lighting',
				'The other games have one picture for all columns, so they get that of the first.'
			);
	}

	async #decoration(node: MuiNode): Promise<Decoration | null> {
		const type = node.number('type', 0);
		if (visible(node) === 0) return null;
		if (type === 1 || type > 5) {
			this.#say('dropped', 'Texts and videos', 'The other games have no place for them in a skin.');
			return null;
		}
		let art: Art | null;
		if (type === 2) {
			const colour = colourOf(node);
			if (!colour) return null;
			art = drawn(node.name, 'fill', colour, 1, 1);
		} else {
			const frames = (await this.#pictures.strip(node, 'frame', 0))?.frames;
			if (frames && frames.length > 1) this.#motion();
			art = frames?.[0] ?? null;
		}
		if (!art) return null;
		const own = this.#box(node, art, type === 2 ? 0 : 4);
		const posed = this.#posed(node, type === 4 ? this.#sliced(node, art, own) : art, own);
		const box = this.#tilted(node) ? this.#straight(posed.box) : posed.box;
		return { node, box, z: node.number('zindex', 0), art: posed.art };
	}

	/** A picture whose middle is stretched while its sides keep their size. */
	#sliced(node: MuiNode, art: Art, box: Box): Art {
		const [start = NaN, end = NaN] = partOf(node);
		if (!art.file || !(start >= 0 && start < end && end <= art.width)) return art;
		if (node.number('type2', 0) !== 0 || box.width <= 0 || box.height <= 0) return art;
		const scale = SHARP * shrink(box.width * SHARP, box.height * SHARP);
		const [width, height] = [box.width, box.height].map((side) =>
			Math.max(1, Math.round(side * scale))
		) as [number, number];
		const side = (pixels: number) => Math.min(width / 2, pixels * TO_UNITS * scale);
		const [left, right] = [side(start), side(art.width - end)];
		const piece = (from: number, to: number, x: number, across: number): Layer[] => {
			if (to - from < 1 || across <= 0) return [];
			const crop = { x: (art.crop?.x ?? 0) + from, y: art.crop?.y ?? 0 };
			return [{ art: { ...art, width: to - from, crop }, x, y: 0, width: across, height }];
		};
		const layers = [
			...piece(0, start, 0, left),
			...piece(start, end, left, width - left - right),
			...piece(end, art.width, width - right, right)
		];
		return { name: art.name, width, height, density: 1, parts: { width, height, layers } };
	}

	/** Everything the skin draws around the notes, as one picture for each place the other games have. */
	async #stage(layout: Layout, left: number): Promise<void> {
		const right = left + stageWidth(layout);
		const all: Decoration[] = [];
		for (const node of this.#mui.nodes.values()) {
			if (!node.name.startsWith('_')) continue;
			const found = await this.#decoration(node);
			if (found && found.box.width > 0 && found.box.height > 0) all.push(found);
		}
		all.sort((a, b) => a.z - b.z);

		const behind: Decoration[] = [];
		const line: Decoration[] = [];
		for (const item of all) {
			const { box, z } = item;
			const covered = Math.min(right, box.x + box.width) - Math.max(left, box.x);
			if (covered <= 0.5) continue;
			const { bottom, middle } = this.#place(box);
			const thin = box.height <= THIN && Math.abs(middle - layout.hitY) <= THIN;
			if (thin && covered >= (right - left) * 0.8) line.push(item);
			else {
				behind.push(item);
				// Below the hit line there are no notes that it could cover.
				if (z >= NOTES && bottom - box.height < layout.hitY - 2)
					this.#say(
						'approximated',
						'Pictures in front of the notes',
						'The other games have no place for them, so they are behind the notes.'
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
			const name = `${this.#keys}K ${what}`;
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
				const turned = this.#up ? { ...hint, flip: true } : hint;
				layout.hint = { art: turned, height, y: this.#place(area).middle - layout.hitY };
			}
		}
	}

	#motion(): void {
		this.#say(
			'dropped',
			'Motion',
			'Lights of columns and pictures of the stage stand still in the other games.'
		);
	}

	/** Says what the script has besides. */
	#leftOver(): void {
		const all = [...this.#mui.nodes.values()];
		// Nodes that others are placed in show nothing themselves.
		const parents = new Set(all.map((node) => node.get('parent')?.toLowerCase()));
		const others = new Set<string>();
		for (const node of all) {
			const { name } = node;
			const own = /^(_|(note|key|press|hit)-\d+$|judge-1$|score-(combo|score|acc)$|bar$)/.exec(
				name
			);
			if (/^(_|key-|press-)/.test(name) && node.get('motion')) this.#motion();
			if (own && node.get('skew'))
				this.#say('dropped', 'Slanted parts', 'The other games have none, so they stand straight.');
			if (/^(note-|judge-1$|score-(combo|score|acc)$)/.test(name) && changed(node))
				this.#say(
					'dropped',
					'Turned or coloured parts',
					'Watari takes over the turn, colour and opacity of keys, lights and pictures of the stage only. Notes, judgements and digits look like their pictures.'
				);
			if (/^score-(score|acc)$/.test(name))
				this.#say(
					'dropped',
					'Places of score and accuracy',
					'The other games have them in a place of their own.'
				);
			else if (/^(score-hp|hp)/.test(name))
				this.#say('dropped', 'Health bar', 'The other games place and turn it differently.');
			else if (/^hit-(fast|slow)/.test(name))
				this.#say(
					'dropped',
					'Marks for early and late hits',
					'The other games have none in a skin.'
				);
			else if (/^(musicbar|progress|bga|pause|skip)/.test(name))
				this.#say(
					'dropped',
					'Progress, buttons and other parts of the screen',
					'The other games have them in a place of their own.'
				);
			else if (!own && !parents.has(name)) others.add(name.replace(/-\d+$/, '').slice(0, 60));
		}
		if (others.size === 0) return;
		const named = [...others].slice(0, 5).join(', ');
		const more = others.size > 5 ? ` and ${others.size - 5} more` : '';
		this.#say(
			'dropped',
			'Other parts of the layout',
			`The other games have nothing that stands for them (${named}${more}).`
		);
	}

	/** Judgements and digits, which are the same for all key counts elsewhere. */
	async shared(): Promise<Pick<Skin, 'judgements' | 'combo' | 'score'>> {
		const { nodes } = this.#mui;
		const judgements: Skin['judgements'] = new Map();
		const judge = nodes.get('judge-1');
		if (judge) {
			const moving = judge.number('type', judge.get('frame2') ? 3 : 1) === 3;
			const ms = moving ? Math.max(1, judge.number('interval', 10)) : 50;
			const single = moving ? [] : await this.#pictures.frames(judge, 'frame');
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
				const height = (box.height * own.height) / (scaler ?? own).height;
				judgements.set(rank, { strip, height: height * this.#middle(judge, box).scale });
			}
			if (judgements.size > 0)
				this.#report.add(
					'approximated',
					'Judgements',
					'Malody has four. Best is used for the two highest, Good also for the one below it.'
				);
		}
		const combo = await this.#digits(nodes.get('score-combo'));
		const accuracy = await this.#digits(nodes.get('score-acc'));
		const score = (await this.#digits(nodes.get('score-score'))) ?? accuracy;
		if (score && accuracy && score !== accuracy) {
			const factor = (score.glyphs.get('0')?.height ?? 1) / (accuracy.glyphs.get('0')?.height ?? 1);
			for (const name of ['percent', 'dot']) {
				const glyph = accuracy.glyphs.get(name);
				if (glyph) score.glyphs.set(name, { ...glyph, height: glyph.height * factor });
			}
		}
		return { judgements, combo, score };
	}

	async #digits(node: MuiNode | undefined): Promise<Digits | null> {
		const frames = await this.#pictures.frames(node, 'frame');
		const [zero] = frames;
		if (!node || !zero || frames.slice(0, 10).filter(Boolean).length < 10) return null;
		const size = node.point('fsize')?.y || zero.height * TO_UNITS;
		// All digits have the scale of the 0.
		const scale =
			(size * this.#middle(node, this.#box(node, zero, 0, 'pos', 'fsize')).scale) / zero.height;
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

export function reportUnusedMalody(folder: Folder, report: Report): void {
	for (const path of folder.paths()) if (/(^|\/)preview\.json$/.test(path)) folder.use(path);
	reportUnused(folder, report, [
		[/\.(mui|bak)$/, 'Other scripts', 'They are for other modes, or no script uses them.'],
		[
			/^(cover|preview|main)\.(png|jpe?g)$/,
			'Preview picture',
			'The other games show none in their list of skins.'
		],
		[/\.(wav|mp3|ogg)$/, 'Other sounds', 'The other games have no matching sound in a skin.']
	]);
}
