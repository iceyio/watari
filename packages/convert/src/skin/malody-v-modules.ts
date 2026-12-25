/** What a skin for Malody V is made of: the modules in its `info.asm`, and what its script changes. */
import { LuaError, readInit, Table, UNKNOWN, type Value } from './lua.ts';
import { hexColour } from './malody-stage.ts';
import type { Colour } from './model.ts';
import { Message } from './protobuf.ts';

/** The track is 1680 wide and 20000 long. A unit is 1/1080 of that, and of the height of the screen. */
export const TRACK_UNIT = 20000 / 1080;
export const TRACK_WIDTH = 1680 / TRACK_UNIT;
export const V_SCREEN = { width: 1920, height: 1080 };
/** Units of the model for one of the screen. */
export const TO_UNITS = 768 / V_SCREEN.height;
/** Heights on a stage of scale 1, in units of the screen: the hit line, and a note. */
export const HIT_LINE = 160;
export const NOTE_HEIGHT = 150;
/** Numbers beyond this are nonsense and would only break the arithmetic later. */
const HUGE = 100_000;
/** Longer names of pictures are cut, and then not found. Every frame would be looked up with all of it. */
const LONGEST_NAME = 1000;
/** What the script may cost. Real ones take under 25,000. */
const MOST_WORK = 1_000_000;

export const NOTE = 7;
export const HOLD = 6;
export const JUDGEMENT = 4800;
export const IMAGE = 5000;
export const FRAMES = 5002;
export const DIGITS = 5003;

/** A comparison with something that the game knows. */
interface Rule {
	source: number;
	flag: number;
	value: number;
}

/** A picture, or the frames of one. */
export interface Picture {
	file: string;
	/** Frames are called this and a number. */
	base: string;
	start: number;
	count: number;
	fps: number;
	/** In units. Null follows from the picture. */
	width: number | null;
	height: number | null;
	flipX: boolean;
	flipY: boolean;
	/** Edges that keep their size, in pixels: left, top, right, bottom. */
	slice: number[];
	colour: Colour | null;
	glows: boolean;
	/** One of the pictures of the game itself, which are in no file. */
	builtIn: boolean;
}

const NO_PICTURE: Picture = {
	...{ file: '', base: '', start: 0, count: 0, fps: 0, width: null, height: null },
	...{ flipX: false, flipY: false, slice: [], colour: null, glows: false, builtIn: false }
};

/** Lengths are in units, and y goes up. */
export interface Module {
	usage: number;
	type: number;
	name: string;
	conditions: Rule[];
	triggers: Rule[];
	layer: number;
	order: number;
	/** From the top left to the bottom right. */
	pivot: number;
	/** Against the clock. */
	degrees: number;
	/** From 0 to 100. */
	alpha: number;
	x: number;
	y: number;
	dx: number;
	dy: number;
	/** x is the middle of the column. */
	anchored: boolean;
	moves: boolean;
	pictures: Picture[];
	/** What the digits show, and the space between them. */
	text: string;
	padding: number;
	/** Of a variable for the script. */
	value: number | string | boolean | null;
}

export interface SkinFile {
	name: string;
	author: string;
	cover: string;
	script: string;
	/** For another mode than Key. */
	foreign: boolean;
	/** 0 if the file does not say it. */
	keys: number;
	angle: number;
	tilted: boolean;
	scale: number;
	judgePos: number;
	/** The parts of the game that are switched off. */
	disabled: Set<number>;
	modules: Module[];
}

export const onTrack = ({ layer }: Module): boolean => layer === 2 || layer === 3;

const sane = (value: number): number => (Math.abs(value) <= HUGE ? value : 0);

/** Throws a ProtoError if the file is damaged. All of it is read here. */
export function parseSkinFile(data: Uint8Array): SkinFile {
	const file = new Message(data);
	const meta = file.message(1);
	const stage = meta.message(7);
	const scale = sane(stage.float(5));
	const angle = sane(stage.int(2));
	return {
		name: meta.text(1),
		author: meta.text(3),
		cover: meta.text(4),
		script: meta.text(23),
		foreign: meta.int(5) !== 0 || meta.has(8) || meta.has(9),
		keys: stage.int(4),
		angle,
		tilted: stage.int(3) !== 0 && angle !== 0,
		scale: scale > 0 ? scale : 1,
		judgePos: sane(stage.int(8)),
		disabled: new Set(file.ints(2)),
		modules: file
			.messages(3)
			// Switched off in the editor.
			.filter((module) => module.message(3).int(6) === 0)
			.map(readModule)
	};
}

function readModule(module: Message): Module {
	const type = module.int(2);
	const place = module.message(6);
	const layer = place.int(7) >= 1 && place.int(7) <= 4 ? place.int(7) : 4;
	const track = layer === 2 || layer === 3;
	const pixel = track ? 1 / TRACK_UNIT : 1;
	/** A length in units. It is in percent of the screen or track, in units, or in pixels. */
	const length = (of: Message, value: number, unit: number, whole: number) =>
		sane(of.float(value) * ([whole / 100, 1, pixel][of.int(unit)] ?? 0));
	const across = (of: Message, value: number, unit: number) =>
		length(of, value, unit, track ? TRACK_WIDTH : V_SCREEN.width);
	const up = (of: Message, value: number, unit: number) => length(of, value, unit, V_SCREEN.height);
	const rules = (field: number): Rule[] =>
		module.messages(field).map((rule) => ({
			source: rule.int(1),
			flag: rule.int(2),
			value: rule.has(5) ? NaN : rule.has(4) ? rule.float(4) : rule.int(3)
		}));
	const fileName = (of: Message, field: number) => of.text(field).slice(0, LONGEST_NAME);
	const picture = (image: Message): Picture => ({
		file: fileName(image, 1),
		base: fileName(image, 11),
		start: image.int(12),
		count: image.int(3),
		fps: image.int(4),
		width: across(image, 6, 17) || null,
		// That of a note is a factor.
		height: (type === NOTE || type === HOLD ? sane(image.float(7)) : up(image, 7, 18)) || null,
		flipX: image.int(8) !== 0,
		flipY: image.int(9) !== 0,
		slice: image.ints(10).slice(0, 4),
		colour: hexColour(image.text(15)),
		glows: image.int(19) === 1,
		// A file of its own goes first.
		builtIn: image.int(2) !== 0 && image.text(1) === '' && image.text(11) === ''
	});
	const number = module.message(10);
	const value = module.message(12);
	const pictures = () => {
		if (type === NOTE || type === HOLD) return module.message(11).messages(1).map(picture);
		if (type === JUDGEMENT) return module.message(9).messages(1).map(picture);
		if (type !== DIGITS) return [picture(module.message(7))];
		const height = sane((number.float(3) * V_SCREEN.height) / 100) || null;
		const names = { file: fileName(number, 1), base: fileName(number, 5), start: number.int(6) };
		return [{ ...NO_PICTURE, ...names, height }];
	};
	return {
		usage: module.int(1),
		type,
		name: module.message(3).text(3),
		conditions: rules(4),
		triggers: rules(5),
		layer,
		order: place.int(8),
		pivot: Math.min(8, Math.max(0, place.int(2))),
		degrees: place.int(3) % 360,
		alpha: Math.min(100, Math.max(0, place.int(6))),
		x: across(place, 4, 9),
		y: up(place, 5, 10),
		dx: across(place, 11, 13),
		dy: up(place, 12, 14),
		anchored: place.int(15) !== 0,
		moves: module.has(20),
		pictures: pictures(),
		text: number.text(2),
		padding: sane(number.float(4)),
		value:
			{ 4700: sane(value.float(1)), 4701: value.text(2), 4702: value.int(3) !== 0 }[type] ?? null
	};
}

function holds({ flag, value }: Rule, actual: number): boolean {
	const apart = Math.abs(actual - value);
	if (flag === 1) return apart > 1e-4;
	if (flag === 2) return actual > value;
	if (flag === 3) return actual < value;
	return apart <= 1e-4;
}

/** Whether all conditions of a module are met for a column, on Windows at 1920 x 1080. */
export function conditionsOf(skin: SkinFile): (module: Module, column: number) => boolean {
	const answers = new Map([
		[3, V_SCREEN.width],
		[4, V_SCREEN.height],
		[5, V_SCREEN.width / V_SCREEN.height],
		// Windows.
		[6, 1],
		[8, skin.tilted ? skin.angle : 0],
		[9, skin.scale],
		// One player without mods, judged by C.
		[12, 1],
		[13, 0],
		[14, 2]
	]);
	// Others are for special notes, or nobody knows what they are.
	return ({ conditions }, column) =>
		conditions.every((rule) => {
			const actual = rule.source === 1 ? column : answers.get(rule.source);
			return actual !== undefined && holds(rule, actual);
		});
}

/** Whether a module shows when this happens. The event has values by the source of a trigger. */
export function shows({ triggers }: Module, event: Record<number, number>): boolean {
	return (
		triggers.length > 0 &&
		triggers.every((rule) => {
			const actual = event[rule.source];
			return actual !== undefined && holds(rule, actual);
		})
	);
}

/**
 * Takes over the sizes and places that the script sets when the skin starts, and returns how many.
 * Throws if the script cannot be read, and changes nothing then.
 */
export function readScript(source: string, skin: SkinFile, modules: Module[]): number {
	// The game finds the last one of a name.
	const named = new Map(modules.map((module) => [module.name, module]));
	const tables = new Map<string, Table>();
	const copies = new Map<string, Table>();
	const answer = (object: string, method: string, args: Value[]): Value => {
		const name = args[method === 'Clone' ? 1 : 0];
		if (typeof name !== 'string')
			return object === 'Game' && method === 'Width' ? V_SCREEN.width : UNKNOWN;
		if (object === 'Game' && method === 'FieldMeta')
			return name === 'Angle' ? skin.angle : name === 'Scale' ? skin.scale : UNKNOWN;
		if (object !== 'Module') return UNKNOWN;
		const module = named.get(name);
		const value = module?.value;
		if (method === 'GetNumber') return typeof value === 'number' ? value : 0;
		if (method === 'GetBool') return value === true;
		if (method === 'GetString') return typeof value === 'string' ? value : '';
		if (method === 'Clone') {
			const copy = copies.get(name) ?? new Table();
			copies.set(name, copy);
			return copy;
		}
		if (method !== 'Find') return UNKNOWN;
		const known = copies.get(name) ?? tables.get(name);
		if (known || !module) return known ?? null;
		const table = new Table();
		for (const [key, value] of settings(module)) if (value !== null) table.entries.set(key, value);
		tables.set(name, table);
		return table;
	};
	let work = 0;
	readInit(source, {
		vars: {},
		metric: () => undefined,
		unsure: () => {},
		spend(more) {
			work += more;
			if (work > MOST_WORK) throw new LuaError('It takes too many steps.');
		},
		ask: answer
	});
	let taken = 0;
	for (const [name, { entries }] of tables) {
		const module = named.get(name) as Module;
		const [picture] = sizable(module);
		for (const [key, before] of settings(module)) {
			const value = entries.get(key);
			if (typeof value !== 'number' || !(Math.abs(value) <= HUGE) || value === before) continue;
			taken++;
			if (key === 'X') module.dx = value;
			else if (key === 'Y') module.dy = value;
			else if (key === 'Alpha') module.alpha = Math.min(100, Math.max(0, value));
			else if (picture) picture[key === 'Width' ? 'width' : 'height'] = value;
		}
	}
	return taken;
}

/** The pictures of a module that a width and a height are for. Those of a note follow its column. */
const sizable = ({ type, pictures }: Module): Picture[] =>
	type === NOTE || type === HOLD ? [] : pictures;

/** What a script can change. The lengths are in units there, whatever the file has them in. */
function settings(module: Module) {
	const [picture] = sizable(module);
	return [
		['Width', picture?.width ?? null],
		['Height', picture?.height ?? null],
		['X', module.dx],
		['Y', module.dy],
		['Alpha', module.alpha]
	] as const;
}
