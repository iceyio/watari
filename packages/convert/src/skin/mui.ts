/**
 * The layout scripts of Malody 4.3.7. They only name nodes and their values, so there is nothing to
 * run. Conditions are answered for a computer with a screen of 16:9.
 */
import { folderOf, safePath } from '../paths.ts';
import { SCREEN_WIDTH } from './model.ts';

/** y counts up from the bottom. Units of a screen 768 high and SCREEN_WIDTH wide. */
export interface Point {
	x: number;
	y: number;
}

/** Malody lays everything out on this, whatever the size of the window. */
const HEIGHT = 720;
/** Units per pixel of that. */
export const TO_UNITS = 768 / HEIGHT;
const WIDTH = SCREEN_WIDTH / TO_UNITS;
const ASPECT = 16 / 9;
const CLIENT = [4, 3, 7];
/** The angle of a tilted stage that gives none. */
const TILT = 30;

/** A line counts once for every node that it changes. */
const MOST_LINES = 200_000;
/** So many letters count as a line, however many there are in each. */
const LETTERS = 100;
const LONGEST_LINE = 16_384;
const MOST_IN_GROUP = 1000;
const MOST_NODES = 6000;
const DEEPEST = 32;

/** What can be in front of the name of a file, which may have spaces too. */
const CONDITION =
	/^([<>]?(?:\d+(?:\.\d+)?|\.\d+)|\d+k|windows|pc|desktop|phonex?|touch|ios|mac|android|true|false)\s+(.+)$/i;

/** Keys that hold two lengths, across and up. */
const POINT = /^(pos|size|fsize)\d?$/;
const STEPPED = /^(tag|zindex|rotate|opacity)$/;

interface Value {
	text: string;
	/** The folder of the script, since files are named from there. */
	folder: string;
	point?: Point | undefined;
}

export class MuiNode {
	readonly name: string;
	#values = new Map<string, Value>();

	constructor(name: string) {
		this.name = name;
	}

	set(key: string, value: Value): void {
		this.#values.set(key, value);
	}

	get(key: string): string | undefined {
		return this.#values.get(key)?.text;
	}

	number(key: string, otherwise: number): number {
		// Malody reads as far as it is a number.
		const value = parseFloat(this.get(key) ?? '');
		return Number.isFinite(value) ? value : otherwise;
	}

	/** Of pos, pos2, size, size2 and fsize, worked out where the line was read. */
	point(key: string): Point | undefined {
		return this.#values.get(key)?.point;
	}

	/** The path in the skin that a value stands for. */
	path(key: string): string | undefined {
		const value = this.#values.get(key);
		return value && resolve(value.folder, value.text);
	}
}

export interface Mui {
	/** In the order they were made. */
	nodes: Map<string, MuiNode>;
	atlases: string[];
	/** By judgement: best, cool, good and miss. */
	sounds: Map<string, string>;
	/** Degrees, null for a flat stage. */
	tilt: number | null;
	author: string;
	/** What could not be read, for the report. */
	problems: string[];
}

/** Undefined if it would be outside of the skin. */
function resolve(folder: string, path: string): string | undefined {
	const parts = folder === '' ? [] : folder.split('/');
	for (const part of path.replaceAll('\\', '/').split('/'))
		if (part === '..') {
			if (parts.pop() === undefined) return undefined;
		} else parts.push(part);
	return safePath(parts.join('/')) ?? undefined;
}

export async function parseMui(
	read: (path: string) => Promise<string | undefined>,
	entry: string,
	keys: number
): Promise<Mui> {
	const parser = new Parser(read, keys);
	await parser.run(entry);
	return parser.result();
}

class Parser {
	#read: (path: string) => Promise<string | undefined>;
	#keys: number;
	#nodes = new Map<string, MuiNode>();
	#atlases = new Set<string>();
	#sounds = new Map<string, string>();
	#problems = new Set<string>();
	#definitions = new Map<string, string>();
	/** The scripts that are being read, one inside of the other. */
	#open = new Set<string>();
	#author = '';
	#unit = HEIGHT;
	#angle = TILT;
	#tilted = false;
	#lines = 0;

	constructor(read: (path: string) => Promise<string | undefined>, keys: number) {
		this.#read = read;
		this.#keys = keys;
	}

	result(): Mui {
		return {
			nodes: this.#nodes,
			atlases: [...this.#atlases],
			sounds: this.#sounds,
			tilt: this.#tilted ? this.#angle : null,
			author: this.#author,
			problems: [...this.#problems]
		};
	}

	async run(path: string): Promise<void> {
		if (this.#open.has(path) || this.#open.size === DEEPEST) {
			this.#problems.add(`${path} is included by itself.`);
			return;
		}
		const text = await this.#read(path);
		if (text === undefined) {
			this.#problems.add(`${path} is missing.`);
			return;
		}
		this.#open.add(path);
		await this.#script(text, folderOf(path));
		this.#open.delete(path);
	}

	async #script(text: string, folder: string): Promise<void> {
		let targets: MuiNode[] = [];
		let base = { width: WIDTH, height: HEIGHT };
		// One flag and no levels, as in Malody: the first @endif ends it.
		let skipping = false;
		this.#lines += Math.floor(text.length / LETTERS);
		if (this.#tooLong()) return;
		for (const raw of text.split(/\r\n?|\n/)) {
			this.#lines += Math.max(1, targets.length);
			if (this.#tooLong()) return;
			const line = raw.trim();
			if (line === '' || line.startsWith('//')) continue;
			if (line.length > LONGEST_LINE) {
				this.#problems.add('A line is too long and is left out.');
				continue;
			}
			if (line.startsWith('#')) {
				this.#author ||=
					/^#\s*(?:made\s+by|author\s*[:：]|作者\s*[:：])\s*(.+)$/i.exec(line)?.[1] ?? '';
				continue;
			}
			if (line.startsWith('@')) {
				const [, name = '', argument = ''] = /^@(\S*)\s*(.*)$/.exec(line) ?? [];
				const directive = name.toLowerCase();
				if (directive === 'endif') skipping = false;
				else if (skipping) continue;
				else if (directive === 'if') skipping = !this.#holds(argument);
				else if (await this.#directive(directive, argument.trim(), folder, base.height)) return;
				continue;
			}
			// A line with + names a group for modes that are not converted.
			if (skipping || line.startsWith('+')) continue;
			const equals = line.indexOf('=');
			if (equals < 0) {
				base = { width: WIDTH, height: HEIGHT };
				targets = line.startsWith(':') ? [] : this.#group(line.toLowerCase());
				continue;
			}
			const key = line.slice(0, equals).trim().toLowerCase();
			const value = line.slice(equals + 1).trim();
			// A colour starts with the sign of a comment.
			const comment = key === 'color' ? -1 : value.indexOf('#');
			const plain = comment < 0 ? value : value.slice(0, comment).trimEnd();
			if (key === 'parent') {
				const size = this.#nodes.get(plain.toLowerCase())?.point('size');
				if (size) base = { width: size.x / TO_UNITS, height: size.y / TO_UNITS };
			}
			for (const [i, node] of targets.entries())
				node.set(key, {
					text: STEPPED.test(key) ? stepped(plain, i) : plain,
					folder,
					point: POINT.test(key) ? this.#point(node, key, plain, i, base) : undefined
				});
		}
	}

	#tooLong(): boolean {
		if (this.#lines <= MOST_LINES) return false;
		this.#problems.add('The script is too long, so only its start is read.');
		return true;
	}

	/** Whether the script ends here. */
	async #directive(
		name: string,
		argument: string,
		folder: string,
		height: number
	): Promise<boolean> {
		switch (name) {
			case 'include':
			case 'includex': {
				const [, condition, file = argument] = CONDITION.exec(argument) ?? [];
				if (condition !== undefined && !this.#holds(condition)) return false;
				const path = resolve(folder, file);
				if (path === undefined) this.#problems.add(`${file} is outside of the skin.`);
				else await this.run(path);
				return name === 'includex';
			}
			case 'del':
				this.#nodes.delete(argument.toLowerCase());
				return false;
			case 'best':
			case 'cool':
			case 'good':
			case 'miss': {
				const path = resolve(folder, argument);
				if (path !== undefined) this.#sounds.set(name, path);
				return false;
			}
			case 'texpack': {
				const path = resolve(folder, argument.replace(/^["']|["']$/g, ''));
				if (path !== undefined) this.#atlases.add(/\.plist$/i.test(path) ? path : `${path}.plist`);
				return false;
			}
			case 'unit': {
				const unit = parseInt(argument, 10);
				if (unit > 0) this.#unit = unit;
				return false;
			}
			case 'angle':
				this.#angle = parseInt(argument, 10) || this.#angle;
				return false;
			case 'apply':
				if (argument.toLowerCase() === '3d') this.#tilted = true;
				return false;
			case 'define': {
				const [, key = '', text = ''] = /^(\S+)\s+(.+)$/.exec(argument) ?? [];
				const value = this.#length(text, height);
				if (value === undefined) this.#problems.add(`@define ${argument} is not understood.`);
				// It is worked out once, with the units that count here.
				else this.#definitions.set(key.replace(/^\{|\}$/g, ''), `${value.toFixed(6)}px`);
				return false;
			}
			case 'version': {
				const parts = argument.split('.').map((part) => parseInt(part, 10));
				const at = CLIENT.findIndex((own, i) => (parts[i] ?? 0) !== own);
				if (at < 0 || (parts[at] ?? 0) < (CLIENT[at] ?? 0)) return false;
				this.#problems.add(
					`A script is for version ${argument} of Malody. Watari reads those up to ${CLIENT.join('.')}.`
				);
				return true;
			}
		}
		return false;
	}

	#holds(condition: string): boolean {
		const text = condition.trim().toLowerCase();
		if (['windows', 'pc', 'desktop', 'true'].includes(text)) return true;
		const keys = /^(\d+)k$/.exec(text);
		if (keys) return Number(keys[1]) === this.#keys;
		const [, sign, number] = /^([<>]?)(\d+(?:\.\d+)?|\.\d+)$/.exec(text) ?? [];
		if (number === undefined) return false;
		return sign === '<' ? ASPECT <= Number(number) : ASPECT > Number(number);
	}

	/** The nodes of `name` or `name-[1,3-5]`, which are made if they are new. */
	#group(line: string): MuiNode[] {
		const [, start = line, ranges] = /^(.*)\[([\d,\s-]+)\]$/.exec(line) ?? [];
		const names: string[] = ranges === undefined ? [line] : [];
		for (const range of ranges?.split(',') ?? []) {
			const [from = NaN, to = from] = range.split('-').map(Number);
			if (!(from <= to) || to - from + names.length >= MOST_IN_GROUP) {
				this.#problems.add(`The group ${line} is not understood.`);
				return [];
			}
			for (let n = from; n <= to; n++) names.push(`${start}${n}`);
		}
		const nodes: MuiNode[] = [];
		for (const name of names) {
			let node = this.#nodes.get(name);
			if (!node) {
				if (this.#nodes.size === MOST_NODES) {
					this.#problems.add(`Only the first ${MOST_NODES} parts of the layout are read.`);
					break;
				}
				node = new MuiNode(name);
				this.#nodes.set(name, node);
			}
			nodes.push(node);
		}
		return nodes;
	}

	#point(
		node: MuiNode,
		key: string,
		text: string,
		step: number,
		base: { width: number; height: number }
	): Point | undefined {
		// `pos=other 10,5` counts from the same value of another node.
		const [, other, rest = text] = /^([a-z_][\w./-]*)\s+(.*)$/i.exec(text) ?? [];
		const from = other === undefined ? undefined : this.#nodes.get(other.toLowerCase());
		const start = from?.point(key) ?? from?.point(key.replace(/\d$/, '')) ?? { x: 0, y: 0 };
		const [across = '', up = across] = rest.split(',');
		const length = (part: string, axis: number) => {
			const [first = '', by] = part.split('$');
			const value = this.#length(first, axis);
			const more = by === undefined ? 0 : this.#length(by, axis);
			return value === undefined || more === undefined ? undefined : value + step * more;
		};
		const [x, y] = [length(across, base.width), length(up, base.height)];
		if (x === undefined || y === undefined) {
			this.#problems.add(`${node.name}: ${key}=${text.slice(0, 60)} is not understood.`);
			return undefined;
		}
		return { x: start.x + x * TO_UNITS, y: start.y + y * TO_UNITS };
	}

	/** A length on a screen 720 high. */
	#length(text: string, axis: number): number | undefined {
		// A definition is one number already, so nothing has to be filled in twice.
		const filled = text.replace(/\{(\w+)\}/g, (all, name) => this.#definitions.get(name) ?? all);
		const value = calculate(filled.replace(/\s+/g, ''), HEIGHT / this.#unit, axis);
		return value !== undefined && Math.abs(value) <= 100_000 ? value : undefined;
	}
}

function stepped(text: string, step: number): string {
	const [first, by] = text.split('$').map(Number);
	return first === undefined || by === undefined || Number.isNaN(first + by)
		? text
		: String(first + step * by);
}

/** A sum of numbers with `%`, `px`, `w` or no unit. A bare number is `unit` high. */
function calculate(text: string, unit: number, axis: number): number | undefined {
	if (text === '') return 0;
	const tokens = text.match(/\d*\.?\d+(?:%|px|x|w)?|\d+\.|[-+*/()]/g) ?? [];
	if (tokens.join('') !== text) return undefined;
	let at = 0;
	const eat = (token: string) => tokens[at] === token && ++at > 0;
	// NaN stands for what makes no sense, and spreads by itself.
	const atom = (depth: number): number => {
		if (depth > 40) return NaN;
		if (eat('-')) return -atom(depth + 1);
		if (eat('+')) return atom(depth + 1);
		if (eat('(')) {
			const inner = sum(depth + 1);
			return eat(')') ? inner : NaN;
		}
		const token = tokens[at++] ?? '';
		const number = parseFloat(token);
		// Counted in bare numbers, so that a factor stays a factor.
		if (token.endsWith('%')) return (number * axis) / 100 / unit;
		if (/[xw]$/.test(token)) return number / unit;
		return number;
	};
	const product = (depth: number): number => {
		let value = atom(depth);
		for (;;)
			if (eat('*')) value *= atom(depth);
			else if (eat('/')) value /= atom(depth);
			else return value;
	};
	const sum = (depth: number): number => {
		let value = product(depth);
		for (;;)
			if (eat('+')) value += product(depth);
			else if (eat('-')) value -= product(depth);
			else return value;
	};
	const value = sum(0) * unit;
	return at === tokens.length && Number.isFinite(value) ? value : undefined;
}
