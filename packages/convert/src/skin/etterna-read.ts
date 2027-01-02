import { TooLarge, type Source } from '../archive.ts';
import { InputError } from '../types.ts';
import { Files, Folder, MOST_FRAMES } from './folder.ts';
import { drawn, emptyRows, shrink, topOf, type Layer, type Painter } from './image.ts';
import { number, Section } from './ini.ts';
import {
	callsOf,
	LuaError,
	readLua,
	redirected,
	Script,
	SkinPath,
	Table,
	UNKNOWN,
	type Host,
	type Value
} from './lua.ts';
import {
	mapSome,
	RHYTHMS,
	type Art,
	type Column,
	type Layout,
	type Skin,
	type Some,
	type Strip
} from './model.ts';

/** A game type of Etterna. Its noteskins have a folder of their own. */
export interface Mode {
	keys: number;
	folder: string;
	/** The columns, by the names Etterna gives them. */
	buttons: readonly string[];
}
export const ETTERNA_MODES: readonly Mode[] = [
	{ keys: 4, folder: 'dance', buttons: ['Left', 'Down', 'Up', 'Right'] },
	{ keys: 7, folder: 'kb7', buttons: ['Key1', 'Key2', 'Key3', 'Key4', 'Key5', 'Key6', 'Key7'] }
];
const BUTTONS = ETTERNA_MODES.flatMap(({ buttons }) => buttons.map((name) => name.toLowerCase()));
/** Etterna lays out in a screen 480 high, with columns 64 wide. */
const ETTERNA_UNIT = 768 / 480;
export const ETTERNA_COLUMN = 64;
/** Where its themes put the middle of the receptors when notes fall down. */
const RECEPTOR_Y = (240 + 164) * ETTERNA_UNIT;

const IMAGES = ['.png', '.jpg', '.jpeg'];

/**
 * What a skin takes over from the skins that come with Etterna, as far as it changes what is read
 * here. Their pictures may not be copied.
 */
interface Rules {
	buttons: Map<string, string>;
	elements: Map<string, string>;
	/** Elements with this in their name use the other. */
	containing: [part: string, element: string][];
	rotate: Map<string, number>;
	turned: Map<string, boolean>;
	blank: Map<string, boolean>;
	/** Goes before `buttons`, `elements` and `containing`. */
	redir: Script | null;
	/** Makes the actor of an element. Goes before all others if Watari can follow it to a picture. */
	load: Script | null;
}
const noRules = (): Rules => ({
	buttons: new Map(),
	elements: new Map(),
	containing: [],
	rotate: new Map(),
	turned: new Map(),
	blank: new Map(),
	redir: null,
	load: null
});
const list = (parts: string[]) => parts.map((part) => `["${part}"] = true`).join(', ');
const EACH = (parts: string[]) =>
	['Hold', 'Roll'].flatMap((kind) =>
		parts.flatMap((part) => [`${kind} ${part} Active`, `${kind} ${part} Inactive`])
	);
const TURNS = 'Up = 180, Down = 0, Left = 90, Right = -90';
const ONE_BUTTON = 'Up = "Down", Down = "Down", Left = "Down", Right = "Down"';

const EACH_KEY = (name: string) =>
	[1, 2, 3, 4, 5, 6, 7].map((key) => `Key${key} = "${name}"`).join(', ');

/** What the loaders of the skins in Etterna do, as far as it matters here. */
const COMMON_LOADER = `local ret = ... or {}
ret.Redir = function(button, element) return button, element end
ret.Rotate = {}
ret.PartsToRotate = {}
ret.Blank = {}
return ret`;
const DEFAULT_LOADER = `local ret = ... or {}
ret.RedirTable = { ${ONE_BUTTON} }
ret.Redir = function(button, element)
	if string.find(element, "Head") or element == "Tap Fake" then element = "Tap Note" end
	return ret.RedirTable[button], element
end
ret.Rotate = { ${TURNS} }
ret.PartsToRotate = { ${list([
	...['Receptor', 'Ready Receptor', 'Tap Note', 'Tap Fake'],
	...['Tap Explosion Bright', 'Tap Explosion Dim', ...EACH(['Head'])]
])} }
ret.Blank = { ${list(['Hold Explosion', 'Roll Explosion', ...EACH(['Topcap', 'Tail'])])} }
return ret`;
const KEY_LOADER = `local ret = ... or {}
ret.RedirTable = { ${EACH_KEY('Key')} }
ret.Redir = function(button, element)
	if string.find(element, "Head") then element = "Tap Note" end
	return ret.RedirTable[button], element
end
ret.Blank = { ${list(EACH(['Topcap', 'Tail']))} }
return ret`;
const zeroLoader = (turns: string) => `local ret = {}
ret.ButtonRedir = { ${ONE_BUTTON} }
ret.ElementRedir = {
	["Tap Fake"] = "Tap Note",
	["Roll Explosion"] = "Hold Explosion",
	["Hold Body Inactive"] = "Hold Body Active",
	["Hold Bottomcap Inactive"] = "Hold Bottomcap Active"
}
ret.Rotate = { ${turns} }
ret.PartsToRotate = { ${list(['Receptor', 'Tap Note', 'Tap Fake', 'Hold Explosion', ...EACH(['Head'])])} }
ret.Blank = { ${list(['Tap Explosion Bright', 'Tap Explosion Dim', ...EACH(['Topcap', 'Tail'])])} }
function ret.Load()
	local element = Var "Element"
	if string.find(element, "Head") then element = "Hold Head" end
end
return ret`;
const firstFrame = (element: string) =>
	`return Def.Sprite { Texture = NOTESKIN:GetPath("_Down", "${element}"), Frame0000 = 0, Delay0000 = 1 }`;
const onTopOf = (name: string) => `[Global]\nFallbackNoteSkin=${name}\n[NoteDisplay]\n`;

/**
 * Many skins build on one that comes with Etterna and so is not in their archive. This is what is
 * needed to find the pictures of such a skin.
 */
const KNOWN_DANCE: Record<string, Record<string, string>> = {
	dividebyzero: {
		'metrics.ini': `${onTopOf('common')}TapNoteNoteColorTextureCoordSpacingY=.125
HoldHeadNoteColorTextureCoordSpacingY=.125`,
		'noteskin.lua': zeroLoader(TURNS),
		'down tap note.lua': firstFrame('Tap Note'),
		'down hold head.lua': firstFrame('Tap Note'),
		'down receptor.lua': firstFrame('Go Receptor')
	},
	dividebyinf: {
		'metrics.ini': `${onTopOf('DivideByZero')}TapNoteNoteColorCount=9
HoldHeadNoteColorCount=9
TapNoteNoteColorTextureCoordSpacingY=.0625
HoldHeadNoteColorTextureCoordSpacingY=.0625`
	},
	dividebyzerohollow: { 'metrics.ini': onTopOf('DivideByZero') },
	dividebyzero_halved: { 'metrics.ini': onTopOf('DivideByZero') },
	dividebyzero_semihalved: { 'metrics.ini': onTopOf('DivideByZero') },
	multiplybyzero: { 'metrics.ini': onTopOf('DivideByZero') },
	multiplybyzerodoubleres: { 'metrics.ini': onTopOf('MultiplyByZero') },
	subtractbyzero: {
		'metrics.ini': onTopOf('DivideByZero'),
		'noteskin.lua': zeroLoader('Up = 0, Down = 0, Left = 0, Right = 0')
	}
};
const KNOWN_KB7: typeof KNOWN_DANCE = {
	retrobar: {
		'metrics.ini': `[NoteDisplay]
StopDrawingHoldBodyOffsetFromTail=-32
HoldHeadNoteColorTextureCoordSpacingY=0
[ReceptorOverlay]
InitCommand=diffusealpha,0
PressCommand=diffusealpha,.4
LiftCommand=diffusealpha,0
`,
		'noteskin.lua': `local ret = {}
ret.ButtonRedirs = { ${EACH_KEY('Bar')} }
function ret.Load() end
return ret`,
		'bar tap note.lua':
			'return Def.Sprite { Texture = NOTESKIN:GetPath("_bar", "tap note"), Frames = Sprite.LinearFrames(4, 1) }',
		'bar receptor.lua': `return Def.ActorFrame {
	Def.Sprite { Texture = NOTESKIN:GetPath("_bar", "receptor base"), Frame0000 = 0, Delay0000 = 1 },
	Def.Sprite {
		Texture = NOTESKIN:GetPath("_bar", "receptor tap"), Frame0000 = 0, Delay0000 = 1,
		InitCommand = NOTESKIN:GetMetricA("ReceptorOverlay", "InitCommand"),
		PressCommand = NOTESKIN:GetMetricA("ReceptorOverlay", "PressCommand")
	}
}`
	}
};
const COMMON_METRICS = `[NoteDisplay]
StopDrawingHoldBodyOffsetFromTail=-32
FlipHoldBodyWhenReverse=0
TapNoteNoteColorTextureCoordSpacingY=0
HoldHeadNoteColorTextureCoordSpacingY=0
[ReceptorArrow]
InitCommand=
`;
const DEFAULT_METRICS = `[NoteDisplay]
StopDrawingHoldBodyOffsetFromTail=0
FlipHoldBodyWhenReverse=1
TapNoteNoteColorTextureCoordSpacingY=.125
HoldHeadNoteColorTextureCoordSpacingY=.125
[ReceptorOverlay]
InitCommand=diffusealpha,0
PressCommand=diffusealpha,.4
LiftCommand=diffusealpha,0
`;

const KEY_METRICS = `[NoteDisplay]
StopDrawingHoldBodyOffsetFromTail=-32
FlipHoldBodyWhenReverse=1
TapNoteNoteColorTextureCoordSpacingY=.125
HoldHeadNoteColorTextureCoordSpacingY=.125
[ReceptorOverlay]
InitCommand=diffusealpha,0
PressCommand=diffusealpha,.6
LiftCommand=diffusealpha,0
`;
/** What the noteskins of a game type build on. */
const BASES: Record<string, { known: typeof KNOWN_DANCE; loader: string; metrics: string }> = {
	dance: { known: KNOWN_DANCE, loader: DEFAULT_LOADER, metrics: DEFAULT_METRICS },
	kb7: { known: KNOWN_KB7, loader: KEY_LOADER, metrics: KEY_METRICS }
};
const baseOf = ({ folder }: Mode) => BASES[folder] ?? { known: {}, loader: '', metrics: '' };

function parseMetrics(text: string): Map<string, Section> {
	const sections = new Map<string, Section>();
	let section: Section | undefined;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (/^(#|;|\/\/|--)/.test(line)) continue;
		const header = /^\[(.+)\]/.exec(line)?.[1]?.trim().toLowerCase();
		if (header !== undefined) {
			section = sections.get(header) ?? new Section();
			sections.set(header, section);
			continue;
		}
		const equals = line.indexOf('=');
		if (equals > 0) section?.set(line.slice(0, equals).trim(), line.slice(equals + 1).trim());
	}
	return sections;
}

/** What a script puts on the screen. */
interface Node {
	frames: Some<Frame> | null;
	/** By name in lower case. */
	commands: Map<string, Script>;
	kids: Node[];
	turn: number;
}
interface Frame {
	/** By note value. */
	arts: Some<Art>;
	/** In units of Etterna. */
	width: number;
	height: number;
	seconds: number;
}
interface Place {
	folder: Folder;
	path: string;
}
/** A picture somewhere around the middle of the column, in units of Etterna. */
interface Shown {
	frame: Frame;
	/** The other frames if it moves. */
	frames: Some<Frame>;
	x: number;
	y: number;
	width: number;
	height: number;
	turn: number;
	flip: boolean;
	alpha: number;
}

/** The tables of a NoteSkin.lua, told apart by their names and what is in them. */
function tablesOf(text: string, read: ReturnType<typeof readLua>): Rules {
	const rules = noRules();
	// if string.find(sElement, "Head") ... then sElement = "Tap Note"
	for (const [, part = '', element = ''] of text.matchAll(
		/find\s*\(\s*\w+\s*,\s*["']([\w ]+)["']\s*\)[^\n]{0,120}?\bthen\s+\w+\s*=\s*["']([\w ]+)["']/g
	))
		rules.containing.push([part.toLowerCase(), element]);
	const tables: [string, Table][] = [];
	const collect = (values: Iterable<[string | number, Value]>, deep: number) => {
		for (const [name, value] of values)
			if (value instanceof Table) {
				tables.push([String(name).toLowerCase(), value]);
				if (deep > 0) collect(value.entries, deep - 1);
			}
	};
	collect(read.scope, 1);
	if (read.value instanceof Table) {
		collect(read.value.entries, 0);
		const redir = read.value.entries.get('Redir');
		if (redir instanceof Script) rules.redir = redir;
		const load = read.value.entries.get('Load');
		if (load instanceof Script) rules.load = load;
	}
	for (const [name, { entries }] of tables) {
		const keys = [...entries.keys()].map((key) => String(key).toLowerCase());
		const values = [...entries.values()];
		if (keys.length === 0) continue;
		const byButton = BUTTONS.some((button) => keys.includes(button));
		const fill = <T extends Value>(map: Map<string, T>, is: (value: Value) => value is T) =>
			values.forEach((value, i) => is(value) && map.set(keys[i] ?? '', value));
		const isText = (value: Value) => typeof value === 'string';
		const isNumber = (value: Value): value is number =>
			typeof value === 'number' && Number.isFinite(value);
		const isFlag = (value: Value) => typeof value === 'boolean';
		if (values.some(isText)) fill(byButton ? rules.buttons : rules.elements, isText);
		else if (values.some(isNumber)) {
			// Turns around the other two axes are for effects.
			if (byButton && /rot/.test(name) && !/rot\w*[xy]$/.test(name)) fill(rules.rotate, isNumber);
		} else if (values.some(isFlag)) {
			if (/rot/.test(name)) fill(rules.turned, isFlag);
			else if (/blank|hid|invis/.test(name)) fill(rules.blank, isFlag);
		}
	}
	return rules;
}

/** What the scripts of a skin may take for one key count. Real skins stay far below it. */
const MOST_WORK = 5e6;
const TOO_MUCH = 'The scripts of this noteskin take too much work to read.';

const node = (): Node => ({ frames: null, commands: new Map(), kids: [], turn: 0 });
const hasPicture = ({ frames, kids }: Node): boolean => frames !== null || kids.some(hasPicture);

/** A path without `.` and `..`, and how many folders it goes up from where it starts. */
function resolved(path: string): { up: number; path: string } {
	const parts: string[] = [];
	let up = 0;
	for (const part of path.split('/'))
		if (part !== '..') {
			if (part !== '.') parts.push(part);
		} else if (parts.pop() === undefined) up++;
	return { up, path: parts.join('/') };
}

class Noteskin {
	#mode: Mode;
	/** Any column, for what is the same in all of them. */
	#some: string;
	#chain: Folder[];
	#beside: (name: string) => Folder;
	#metrics: Map<string, Section>[];
	#rules: Rules;
	/** The skin is for another game. */
	other = false;
	/** The note value scripts are asked about. Some have a file for each. */
	colour: (typeof RHYTHMS)[number] = '4th';
	/** A script asked for the note value. */
	byColour = false;
	/** Some parts are drawn in 3D. */
	models = false;
	#work = 0;

	constructor(
		mode: Mode,
		chain: Folder[],
		metrics: Map<string, Section>[],
		beside: (name: string) => Folder
	) {
		this.#mode = mode;
		this.#some = mode.buttons[1] ?? '';
		this.#chain = chain;
		this.#beside = beside;
		this.#metrics = metrics;
		this.#rules = noRules();
	}

	#spend(work: number): void {
		if (!(work >= 0) || !((this.#work += work) <= MOST_WORK)) throw new InputError(TOO_MUCH);
	}

	metric(group: string, key: string): string | undefined {
		const lower = group.toLowerCase();
		for (const sections of this.#metrics) {
			const value = sections.get(lower)?.get(key);
			if (value !== undefined) return value;
		}
		if (lower !== 'notedisplay') {
			for (const sections of this.#metrics) {
				const value = sections.get('notedisplay')?.get(key);
				if (value !== undefined) return value;
			}
		}
		return undefined;
	}

	amount(key: string, group = 'NoteDisplay'): number {
		const text = this.metric(group, key)?.replace(/\/\/.*/, '');
		return number(text) ?? 0;
	}

	/** Reads the tables of each NoteSkin.lua, from the last fallback to the skin itself. */
	async rules(onDefault: boolean): Promise<void> {
		const { loader: base } = baseOf(this.#mode);
		const texts = onDefault ? [COMMON_LOADER, base] : [base, COMMON_LOADER];
		for (const folder of [...this.#chain].reverse()) {
			const text = await folder.text('noteskin.lua');
			if (text !== undefined) texts.push(text);
		}
		let below = new Table();
		for (const text of texts) {
			// A skin with a loader of its own takes nothing over, unless it calls the earlier one.
			const loader = /\.\s*Load\s*=/.test(text) || /function\s+\w+[.:]Load\b/.test(text);
			const calls = /=\s*\w+\s*\.\s*(Load|CommonLoad)\b/.test(text);
			const read = this.#read(text, this.#some, 'Tap Note', loader && !calls ? new Table() : below);
			if (!read) continue;
			this.#rules = tablesOf(text, read);
			below = read.value instanceof Table ? read.value : new Table();
			// StepMania 5.1 had another kind of noteskin for a while, with a list of layers.
			this.other = typeof below.entries.get('notes') === 'string';
		}
	}

	#host(button: string, element: string): Host {
		const colour = () => ((this.byColour = true), this.colour);
		return {
			vars: {
				Button: button,
				Element: element,
				get Color() {
					return colour();
				}
			},
			metric: (group, key) => this.metric(group, key),
			spend: (work) => this.#spend(work)
		};
	}

	#read(text: string, button: string, element: string, argument?: Value) {
		try {
			return readLua(text, this.#host(button, element), argument);
		} catch (error) {
			// Nesting without end runs out of stack.
			if (!(error instanceof LuaError || error instanceof RangeError)) throw error;
			return null;
		}
	}

	/** Etterna takes the first file that starts with the name. */
	#find(name: string, extensions: string[], beside?: Place): Place | null {
		const wanted = name
			.replaceAll('\\', '/')
			.replace(/^\.?\//, '')
			.toLowerCase();
		if (wanted === '' || wanted.endsWith('/')) return null;
		const inside = beside && beside.path.slice(0, beside.path.lastIndexOf('/') + 1);
		const tries = [...(beside ? [{ folder: beside.folder, start: inside }] : [])].concat(
			this.#chain.map((folder) => ({ folder, start: '' }))
		);
		for (const { folder, start } of tries) {
			const { up, path: inner } = resolved(`${start}${wanted}`);
			if (up > 1) continue;
			// `../Other/picture` is in the noteskin beside this one.
			const [other = '', ...rest] = up ? inner.split('/') : [];
			const [where, from] = up ? [this.#beside(other), rest.join('/')] : [folder, inner];
			if (from === '') continue;
			const paths = where.paths();
			this.#spend(paths.length);
			const [path] = paths
				.filter(
					(path) =>
						path.startsWith(from) &&
						!path.slice(from.length).includes('/') &&
						extensions.some((extension) => path.endsWith(extension))
				)
				.sort((a, b) => a.length - b.length);
			if (path !== undefined) return { folder: where, path };
		}
		return null;
	}

	#place(button: string, element: string): Place | null {
		const all = [...IMAGES, '.lua', '.redir'];
		return (
			this.#find(button ? `${button} ${element}` : element, all) ??
			(button ? this.#find(`Fallback ${element}`, all) : null)
		);
	}

	/** What Etterna loads for an element of a column. Null if there is no file, empty if it is blank. */
	async element(button: string, element: string, depth = 0): Promise<Node | null> {
		const key = element.toLowerCase();
		const { blank, elements, containing, buttons, turned, rotate, redir, load } = this.#rules;
		if (blank.get(key)) return node();
		const [folder] = this.#chain;
		if (load && folder) {
			const [actor = null] = redirected(load, [], this.#host(button, element));
			const place = { folder, path: 'noteskin.lua' };
			const made = await this.#build(actor, place, button, element, depth + 1);
			if (hasPicture(made)) return made;
		}
		const other = containing.find(([part]) => key.includes(part));
		const [toButton, toElement] = redir
			? redirected(redir, [button, element], this.#host(button, element))
			: [];
		const text = (value: Value | undefined) => (typeof value === 'string' ? value : undefined);
		const place = this.#place(
			text(toButton) ?? buttons.get(button.toLowerCase()) ?? button,
			text(toElement) ?? elements.get(key) ?? other?.[1] ?? element
		);
		if (!place) return null;
		const result = await this.#open(place, button, element, UNKNOWN, depth);
		if (turned.get(key)) result.turn += rotate.get(button.toLowerCase()) ?? 0;
		return result;
	}

	async #open(
		place: Place,
		button: string,
		element: string,
		argument: Value,
		depth: number
	): Promise<Node> {
		this.#spend(1);
		const { folder, path } = place;
		if (depth > 12) return node();
		if (IMAGES.some((extension) => path.endsWith(extension))) {
			const frames = await this.#frames(place, null, element, button);
			return { ...node(), frames };
		}
		const text = (await folder.text(path)) ?? '';
		if (path.endsWith('.redir')) {
			const target = this.#find(text.trim(), [...IMAGES, '.lua', '.redir']);
			return target ? this.#open(target, button, element, argument, depth + 1) : node();
		}
		const read = this.#read(text, button, element, argument);
		if (!read) return node();
		return this.#build(read.value, place, button, element, depth);
	}

	async #build(
		value: Value,
		place: Place,
		button: string,
		element: string,
		depth: number
	): Promise<Node> {
		if (!(value instanceof Table) || depth > 12) return node();
		const { actor, entries } = value;
		this.#spend(1 + entries.size);
		let result = node();
		if (actor === 'Load') {
			const path = entries.get('Path');
			const argument = entries.get('Argument') ?? UNKNOWN;
			let found: Node | null = null;
			// LoadActor(NOTESKIN:LoadActor(...)) and a file that returns what it is given.
			if (path instanceof Table) found = await this.#build(path, place, button, element, depth + 1);
			else if (path instanceof SkinPath && argument === true)
				found = await this.element(path.button, path.element, depth + 1);
			else {
				const file =
					path instanceof SkinPath
						? this.#place(path.button, path.element)
						: typeof path === 'string'
							? this.#find(path, [...IMAGES, '.lua', '.redir'], place)
							: null;
				if (file) found = await this.#open(file, button, element, argument, depth + 1);
			}
			result = found ?? result;
		} else if (actor === 'Sprite') {
			const texture = entries.get('Texture') ?? null;
			const file =
				texture instanceof SkinPath
					? this.#place(texture.button, texture.element)
					: typeof texture === 'string'
						? this.#find(texture, IMAGES, place)
						: null;
			if (file && IMAGES.some((extension) => file.path.endsWith(extension)))
				result.frames = await this.#frames(file, order(value), element, button);
		} else if (actor === 'Model') this.models = true;
		// With a list of children, Etterna leaves out the actors beside it.
		const children = entries.get('children');
		if (children instanceof Table) {
			this.#spend(children.entries.size);
			for (const child of children.entries.values())
				result.kids.push(await this.#build(child, place, button, element, depth + 1));
		}
		for (const [key, entry] of entries) {
			if (typeof key === 'number') {
				if (!(children instanceof Table))
					result.kids.push(await this.#build(entry, place, button, element, depth + 1));
			} else if (entry instanceof Script && key.endsWith('Command'))
				result.commands.set(key.slice(0, -7).toLowerCase(), entry);
			else if (key === 'BaseRotationZ' && typeof entry === 'number' && Number.isFinite(entry))
				result.turn += entry;
		}
		return result;
	}

	/** Cuts a sheet named `name 4x8 (doubleres).png` into its frames. */
	async #frames(
		{ folder, path }: Place,
		list: { frame: number; seconds: number }[] | null,
		element: string,
		button: string
	): Promise<Some<Frame> | null> {
		const sheet = await folder.art(path);
		if (!sheet) return null;
		const grid = / (\d{1,4})x(\d{1,4})(?:[. ]|$)/.exec(path);
		let [columns, rows] = [Number(grid?.[1] ?? 1), Number(grid?.[2] ?? 1)];
		if (columns < 1 || rows < 1 || columns > sheet.width || rows > sheet.height)
			[columns, rows] = [1, 1];
		// Stops at every bracket: names can have thousands of them.
		const size = /\([^()]*res (\d{1,5})x(\d{1,5})[^()]*\)/.exec(path);
		const half = path.includes('doubleres') ? 2 : 1;
		const [width, height] = [Math.floor(sheet.width / columns), Math.floor(sheet.height / rows)];
		const part = /head/i.test(element) ? 'HoldHead' : 'TapNote';
		const coloured = /^(tap note|(hold|roll) head)/i.test(element);
		const step = (axis: 'X' | 'Y') =>
			coloured ? this.amount(`${part}NoteColorTextureCoordSpacing${axis}`, button) : 0;
		const [stepX, stepY] = [step('X'), step('Y')];
		const colours = Math.min(
			RHYTHMS.length,
			Math.max(1, number(this.metric(button, `${part}NoteColorCount`)) ?? 8)
		);
		const byBeat = this.metric(button, `${part}NoteColorType`)?.toLowerCase() === 'progress';
		// The steps are parts of the texture, whose sides are the next powers of two unless stretched.
		const [wide, high] = [sheet.width, sheet.height].map((side) =>
			path.includes('stretch') ? side : 2 ** Math.ceil(Math.log2(side))
		) as [number, number];
		const cut = (frame: number, rhythm: number): Art => {
			const i = byBeat ? 0 : Math.min(rhythm, colours - 1);
			const x = (frame % columns) * width + Math.round(stepX * i * wide);
			const y = Math.floor(frame / columns) * height + Math.round(stepY * i * high);
			// Past the edge the picture starts again.
			const [left, upper] = [((x % wide) + wide) % wide, ((y % high) + high) % high];
			if (columns * rows === 1 || left + width > sheet.width || upper + height > sheet.height)
				return columns * rows === 1 ? sheet : { ...sheet, width, height, crop: { x: 0, y: 0 } };
			return { ...sheet, width, height, crop: { x: left, y: upper } };
		};
		const total = columns * rows;
		const count = Math.min(total, MOST_FRAMES);
		const wanted = list?.length ? list : Array.from({ length: count }, (_, i) => plainFrame(i));
		this.#spend(wanted.length * RHYTHMS.length);
		const frames = wanted.map(({ frame, seconds }): Frame => {
			const at = Math.max(0, Math.trunc(frame)) % total;
			const rhythms = (stepX !== 0 || stepY !== 0) && total > 1 && !byBeat ? RHYTHMS : ['4th'];
			const [, ...rest] = rhythms;
			return {
				arts: [cut(at, 0), ...rest.map((_, i) => cut(at, i + 1))],
				width: Number(size?.[1] ?? sheet.width) / columns / half,
				height: Number(size?.[2] ?? sheet.height) / rows / half,
				seconds
			};
		});
		const [first, ...rest] = frames;
		return first ? [first, ...rest] : null;
	}

	/** The pictures on the screen after some commands were played. */
	shown(root: Node, commands: string[], solid = false): Shown[] {
		const list: Shown[] = [];
		const walk = (node: Node, x: number, y: number, zoom: number, alpha: number, turn: number) => {
			this.#spend(1);
			const pose = new Pose();
			for (const command of commands) this.#play(node, command, pose, 0);
			const [zx, zy] = [clamp(zoom * pose.zoomX), clamp(zoom * pose.zoomY)];
			const opacity = solid ? 1 : alpha * pose.alpha * (pose.visible ? 1 : 0);
			const angle = turn + node.turn;
			const [dx, dy] = turnBy(pose.x * zoom, pose.y * zoom, angle);
			if (node.frames) {
				const [frame] = node.frames;
				const width = (pose.width ?? frame.width * Math.abs(zx)) || 0;
				const height = (pose.height ?? frame.height * Math.abs(zy)) || 0;
				const [ox, oy] = turnBy((0.5 - pose.alignX) * width, (0.5 - pose.alignY) * height, angle);
				if (opacity > 0.02 && width > 0 && height > 0) {
					// Every frame is put together in every colour later.
					this.#spend(node.frames.length * RHYTHMS.length);
					list.push({
						frame,
						frames: node.frames,
						x: x + dx + ox,
						y: y + dy + oy,
						width,
						height,
						turn: angle + pose.base + pose.turn,
						flip: zy < 0 || pose.flip,
						alpha: opacity
					});
				}
			}
			const within = alpha * pose.alpha * (pose.visible ? 1 : 0);
			for (const kid of node.kids)
				walk(
					kid,
					clamp(x + dx),
					clamp(y + dy),
					Math.abs(zx),
					within,
					angle + pose.base + pose.turn
				);
		};
		walk(root, 0, 0, 1, 1, 0);
		return list;
	}

	#play(node: Node, command: string, pose: Pose, depth: number): void {
		const script = node.commands.get(command);
		if (!script || depth > 8) return;
		this.#spend(1);
		const host = this.#host(this.#some, '');
		for (const { method, args } of callsOf(script, host)) {
			if (method === 'playcommand' || method === 'queuecommand') {
				if (typeof args[0] === 'string') this.#play(node, args[0].toLowerCase(), pose, depth + 1);
			} else pose.apply(method, args);
		}
	}
}

const plainFrame = (frame: number) => ({ frame, seconds: 0.1 });

/** `Frames = {...}` or `Frame0000 = 0`, null if the script does not say. */
function order({ entries }: Table): { frame: number; seconds: number }[] | null {
	const list: { frame: number; seconds: number }[] = [];
	const frames = entries.get('Frames');
	const get = (frame: Value | undefined, delay: Value | undefined) =>
		typeof frame === 'number' &&
		Number.isFinite(frame) &&
		list.push({
			frame,
			seconds:
				typeof delay === 'number' && Number.isFinite(delay) && delay >= 0
					? Math.min(10_000, delay)
					: 0
		});
	if (frames instanceof Table)
		for (let i = 1; i <= Math.min(frames.length, MOST_FRAMES); i++) {
			const frame = frames.entries.get(i);
			if (frame instanceof Table) get(frame.entries.get('Frame'), frame.entries.get('Delay'));
		}
	else
		for (let i = 0; i < MOST_FRAMES; i++) {
			const at = String(i).padStart(4, '0');
			if (!entries.has(`Frame${at}`)) break;
			get(entries.get(`Frame${at}`), entries.get(`Delay${at}`));
		}
	return list.length > 0 ? list : null;
}

const clamp = (value: number, limit = 10_000): number => Math.min(limit, Math.max(-limit, value));

function turnBy(x: number, y: number, degrees: number): [number, number] {
	const angle = (degrees * Math.PI) / 180;
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	return [x * cos - y * sin, x * sin + y * cos];
}

/** Where an actor is once its commands are over. */
class Pose {
	x = 0;
	y = 0;
	zoomX = 1;
	zoomY = 1;
	width: number | null = null;
	height: number | null = null;
	turn = 0;
	base = 0;
	flip = false;
	alpha = 1;
	visible = true;
	alignX = 0.5;
	alignY = 0.5;

	/** False if this is an effect over time. */
	apply(method: string, args: Value[]): boolean {
		const [a, b] = args.map((value) => (typeof value === 'number' ? value : undefined));
		const set = (value: number | undefined, change: (value: number) => void) => {
			if (value !== undefined && Number.isFinite(value) && Math.abs(value) < 10_000) change(value);
			return true;
		};
		const zoomX = (value: number) => ((this.zoomX = value), (this.width = null));
		const zoomY = (value: number) => ((this.zoomY = value), (this.height = null));
		switch (method) {
			case 'x':
				return set(a, (v) => (this.x = v));
			case 'y':
				return set(a, (v) => (this.y = v));
			case 'xy':
				return set(a, (v) => (this.x = v)) && set(b, (v) => (this.y = v));
			case 'addx':
				return set(a, (v) => (this.x = clamp(this.x + v)));
			case 'addy':
				return set(a, (v) => (this.y = clamp(this.y + v)));
			case 'zoom':
				return set(a, zoomX) && set(a, zoomY);
			case 'zoomx':
				return set(a, zoomX);
			case 'zoomy':
				return set(a, zoomY);
			case 'zoomto':
			case 'setsize':
				return set(a, (v) => (this.width = v)) && set(b, (v) => (this.height = v));
			case 'zoomtowidth':
				return set(a, (v) => (this.width = v));
			case 'zoomtoheight':
				return set(a, (v) => (this.height = v));
			case 'rotationz':
				return set(a, (v) => (this.turn = v));
			case 'baserotationz':
				return set(a, (v) => (this.base = v));
			case 'addrotationz':
				return set(a, (v) => (this.turn += v));
			case 'rotationx':
				return set(a, (v) => (this.flip = Math.abs(v % 360) === 180));
			case 'diffusealpha':
				return set(a, (v) => (this.alpha = Math.min(1, Math.max(0, v))));
			case 'diffuse': {
				const [text] = args;
				const alpha = typeof text === 'string' ? number(text.split(',')[3] ?? '1') : undefined;
				return set(alpha ?? (typeof args[3] === 'number' ? args[3] : 1), (v) => (this.alpha = v));
			}
			case 'visible':
				if (typeof args[0] === 'boolean') this.visible = args[0];
				else if (a !== undefined) this.visible = a !== 0;
				return true;
			case 'halign':
				return set(a, (v) => (this.alignX = v));
			case 'valign':
				return set(a, (v) => (this.alignY = v));
			case 'finishtweening':
			case 'stoptweening':
			case 'stopeffect':
			case 'blend':
			case 'setstate':
			case 'pause':
			case 'animate':
				return true;
			default:
				return false;
		}
	}
}

/** For pictures Watari draws itself. The other columns have bars. */
const ANGLES: Record<string, number> = { Left: 90, Down: 0, Up: 180, Right: -90 };
const STAND = ['init', 'on', 'reverseon'];

/** The upper and lower reach of pictures from the middle of the column. */
function reach(list: Shown[]): number {
	return Math.max(
		1,
		...list.map(({ y, width, height, turn }) => {
			const [, a] = turnBy(width / 2, height / 2, turn);
			const [, b] = turnBy(-width / 2, height / 2, turn);
			return Math.abs(y) + Math.max(Math.abs(a), Math.abs(b));
		})
	);
}

/** One picture as wide as the column, `half` up and down from its middle. */
function compose(name: string, list: Shown[], half: number, rhythm = 0): Art {
	const capped = Math.min(10_000, Math.max(1, Number.isFinite(half) ? half : 1));
	const pick = ({ frame }: Shown): Art => frame.arts[rhythm] ?? frame.arts[0];
	const [only] = list;
	if (
		list.length === 1 &&
		only &&
		only.alpha > 0.98 &&
		Math.abs(only.x) + Math.abs(only.y) < 0.5 &&
		Math.abs(only.width - ETTERNA_COLUMN) < 1 &&
		Math.abs(only.height - 2 * capped) < 1 &&
		// A picture can be drawn higher or lower than it is, with `res` in its name.
		Math.abs((pick(only).height / pick(only).width) * only.width - only.height) < 1 &&
		(only.turn % 180 === 0 || Math.abs(only.width - only.height) < 1)
	)
		return {
			...pick(only),
			...(only.turn ? { turn: only.turn } : {}),
			...(only.flip ? { flip: true } : {})
		};
	const raw = Math.min(4, Math.max(1, ...list.map((shown) => pick(shown).width / shown.width)));
	const scale = raw * shrink(ETTERNA_COLUMN * raw, 2 * capped * raw);
	const [width, height] = [
		Math.max(1, Math.round(ETTERNA_COLUMN * scale)),
		Math.max(1, Math.round(2 * capped * scale))
	];
	const layers = list.map((shown): Layer => {
		const { turn, flip, alpha } = shown;
		return {
			art: { ...pick(shown), ...(turn ? { turn } : {}), ...(flip ? { flip } : {}) },
			x: width / 2 + (shown.x - shown.width / 2) * scale,
			y: height / 2 + (shown.y - shown.height / 2) * scale,
			width: shown.width * scale,
			height: shown.height * scale,
			alpha
		};
	});
	return { name, width, height, density: 1, parts: { width, height, layers } };
}

/** The skin a noteskin falls back to, with what stands in when it is not in the archive. */
async function chainOf(mode: Mode, input: Files, root: string) {
	const { known: skins, metrics: base } = baseOf(mode);
	const slash = root.lastIndexOf('/');
	const parent = root.slice(0, slash + 1);
	const chain: Folder[] = [];
	const metrics: Map<string, Section>[] = [];
	const lacking: string[] = [];
	const seen = new Set<string>();
	let onDefault = false;
	let name = root.slice(slash + 1);
	for (let depth = 0; depth < 20; depth++) {
		let folder = new Folder(input, `${parent}${name}`);
		const known = name.toLowerCase();
		const files = Object.hasOwn(skins, known) && skins[known];
		if (depth > 0 && folder.paths().length === 0 && files) {
			lacking.push(name);
			const own = Object.entries(files).map(([path, text]): Source => ({
				path,
				size: text.length,
				read: async () => new Blob([text])
			}));
			folder = new Folder(new Files(own), '');
		}
		const text = await folder.text('metrics.ini');
		if (depth > 0 && folder.paths().length === 0) {
			// The rules of `common` are empty and go over those of `default`.
			onDefault = known === 'default' && !seen.has('common');
			if (known !== 'common' && known !== 'default') lacking.push(name);
			if (onDefault) metrics.push(parseMetrics(base));
			metrics.push(parseMetrics(COMMON_METRICS), parseMetrics(base));
			break;
		}
		const own = parseMetrics(text ?? '');
		chain.push(folder);
		metrics.push(own);
		seen.add(known);
		const next = ['default', 'common'].find((name) => !seen.has(name));
		const fallback = own.get('global')?.get('FallbackNoteSkin') ?? next;
		if (!fallback) break;
		name = fallback;
	}
	const others = new Map<string, Folder>();
	const beside = (name: string): Folder => {
		const folder = others.get(name) ?? new Folder(input, `${parent}${name}`);
		others.set(name, folder);
		return folder;
	};
	return { chain, metrics, onDefault, lacking, beside };
}

/**
 * Reads a noteskin for the game types it is for. Its folder says which one, and without that what is
 * in it. Says why if there is no picture of a note that Watari can find.
 */
export async function readEtterna(
	input: Files,
	root: string,
	painter: Painter
): Promise<Skin | string> {
	const folder = /(?:^|\/)(dance|kb7|pump|beat|popn|solo)\/[^/]*$/i.exec(root)?.[1]?.toLowerCase();
	const modes = ETTERNA_MODES.filter((mode) => mode.folder === (folder ?? mode.folder));
	if (modes.length === 0)
		return `This noteskin is for ${folder}. Watari converts those for 4K (dance) and 7K (kb7).`;
	const layouts: Layout[] = [];
	let problem = '';
	for (const mode of modes) {
		if (!folder && mode.keys !== 4 && !(await namesKeys(input, root))) continue;
		const layout = await readMode(mode, input, root, painter).catch((error: unknown) => {
			if (error instanceof TooLarge) throw error;
			// Commands that nest without end run out of stack.
			if (error instanceof InputError || error instanceof RangeError) return TOO_MUCH;
			throw error;
		});
		if (typeof layout === 'string') problem = layout;
		else layouts.push(layout);
	}
	if (layouts.length === 0) return problem;
	return {
		game: 'etterna',
		name: '',
		author: '',
		layouts,
		judgements: new Map(),
		combo: null,
		score: null,
		extras: new Map(),
		sounds: new Map(),
		cursorCentred: true
	};
}

/** Whether a noteskin has anything for the columns of 7K. */
async function namesKeys(input: Files, root: string): Promise<boolean> {
	const folder = new Folder(input, root);
	if (folder.paths().some((path) => /^_?key\d? /.test(path))) return true;
	const text = await folder.text('noteskin.lua');
	return /\bkey1\b/i.test(text ?? '');
}

async function readMode(
	mode: Mode,
	input: Files,
	root: string,
	painter: Painter
): Promise<Layout | string> {
	const { keys, buttons } = mode;
	const { chain, metrics, onDefault, lacking, beside } = await chainOf(mode, input, root);
	const [own] = chain;
	const nothing = `Watari found no ${keys}K notes in this noteskin. Its script may be of a kind Watari cannot read.`;
	if (!own) return nothing;
	const skin = new Noteskin(mode, chain, metrics, beside);
	await skin.rules(onDefault);
	if (skin.other)
		return 'This noteskin is of a kind that only StepMania 5.1 had. Etterna cannot load it either.';

	const width = ETTERNA_COLUMN * ETTERNA_UNIT;
	const columns: Column[] = [];
	const plainArt = (
		what: string,
		height: number,
		turn: number,
		shape: 'fill' | 'bar' | 'arrow'
	): Art => {
		const grey = [225, 230, 235, shape === 'fill' ? 160 : 255] as const;
		return { ...drawn(what, shape, grey, 256, Math.round(256 * height)), turn };
	};
	const still = (art: Art): Strip => ({ frames: [art], ms: 0 });
	const strip = (name: string, list: Shown[], half: number, rhythm = 0): Strip => {
		const count = Math.max(1, ...list.map(({ frames }) => frames.length));
		const at = (i: number) =>
			compose(
				name,
				list.map((shown) => ({
					...shown,
					frame: shown.frames[i % shown.frames.length] ?? shown.frame
				})),
				half,
				rhythm
			);
		const rest = Array.from({ length: count - 1 }, (_, i) => at(i + 1));
		const seconds = list.find(({ frames }) => frames.length > 1)?.frame.seconds ?? 0;
		return { frames: [at(0), ...rest], ms: Math.max(16, seconds * 1000) };
	};
	const notes = async (
		button: string,
		element: string
	): Promise<{ all: Some<Strip>; half: number } | null> => {
		const look = async () => {
			const actor = await skin.element(button, element);
			return actor ? skin.shown(actor, STAND) : [];
		};
		skin.byColour = false;
		const list = await look();
		if (list.length === 0) return null;
		const half = reach(list);
		const rest: Strip[] = [];
		if (skin.byColour)
			for (const [i, colour] of RHYTHMS.entries()) {
				if (i === 0) continue;
				skin.colour = colour;
				const own = await look();
				rest.push(strip(`${button} ${element}`, own.length > 0 ? own : list, half, i));
			}
		else
			for (let i = 1; i < Math.max(...list.map(({ frame }) => frame.arts.length)); i++)
				rest.push(strip(`${button} ${element}`, list, half, i));
		skin.colour = '4th';
		return { all: [strip(`${button} ${element}`, list, half), ...rest], half };
	};

	let found = 0;
	for (const button of buttons) {
		const angle = ANGLES[button];
		const plain = (what: string) =>
			angle === undefined ? plainArt(what, 0.4, 0, 'bar') : plainArt(what, 1, angle, 'arrow');
		const note = await notes(button, 'Tap Note');
		if (note) found++;
		const head = await notes(button, 'Hold Head Inactive');
		const plainNote = (): Some<Strip> => [still(plain('Notes'))];
		const all = note?.all ?? plainNote();

		const parts = async (element: string) => {
			const actor = await skin.element(button, element);
			return actor && skin.shown(actor, STAND);
		};
		// When notes fall down the pictures of the body are turned over, or the caps change places.
		const flips = skin.amount('FlipHoldBodyWhenReverse', button) !== 0;
		const over = (list: Shown[]) =>
			flips ? list.map((shown) => ({ ...shown, flip: !shown.flip })) : list;
		skin.byColour = false;
		const bodyList = over((await parts('Hold Body Inactive')) ?? []).slice(0, 1);
		const body = bodyList[0]
			? strip(`${button} Hold Body`, bodyList, bodyList[0].height / 2)
			: still(plainArt('Hold bodies', 0.4, 0, 'fill'));
		const cap = over((await parts(`Hold ${flips ? 'Bottomcap' : 'Topcap'} Inactive`)) ?? []);
		const offset = flips
			? skin.amount('StopDrawingHoldBodyOffsetFromTail', button)
			: -skin.amount('StartDrawingHoldBodyOffsetFromHead', button);
		// The cap goes on from the end of the body, which is in the middle of the picture here.
		const ends = [
			...cap.slice(0, 1).map((shown) => ({ ...shown, y: -(offset + shown.height / 2) })),
			...((await parts('Hold Tail Inactive')) ?? [])
		].filter(({ frame }) => frame.width > 2 && frame.height > 2);
		// osu! and Quaver put the lower edge of the end where that of a note is, and stop the body in
		// the middle of the picture. So it starts there and is no higher than the end and the body need.
		const [{ width: across, height: tall }] = all[0].frames;
		const below = ((tall / across) * ETTERNA_COLUMN) / 2;
		const halfOf = (shown: Shown) => reach([{ ...shown, y: 0 }]);
		// Nothing can be drawn below that edge, so an end that reaches further moves up until all of it shows.
		let up = Math.max(0, ...ends.map((shown) => shown.y + halfOf(shown) - below));
		const least = () => Math.max(2 - below, below + 2 * (offset + up));
		const endUpTo = (above: number) => {
			const middle = (above - below) / 2 - up;
			const list = ends.map((shown) => ({ ...shown, y: shown.y + middle }));
			return compose(`${button} Hold End`, list, (above + below) / 2);
		};
		let above = Math.max(least(), ...ends.map((shown) => halfOf(shown) - shown.y + up));
		if (ends.length > 0) {
			const art = endUpTo(above);
			// What is wrong with a picture is told when it is drawn.
			const data = await painter.pixels(topOf(art)).catch(() => null);
			const empty = data ? emptyRows(data, art.width) / art.height : 0;
			const tip = above - empty * (above + below);
			// osu!stable draws every body up to the middle of a note, where it would stick out over a lower end.
			up += Math.max(0, -tip);
			// Empty rows at the tip would move the middle up, and the body would stick out as well.
			above = Math.max(least(), tip, 0);
		}

		const actor = await skin.element(button, 'Receptor');
		const inside = (list: Shown[]) =>
			list.filter(
				// Pictures of the whole stage hang on the receptor of one column.
				(shown) => Math.abs(shown.x) <= ETTERNA_COLUMN / 2 && shown.width <= ETTERNA_COLUMN * 1.5
			);
		const idle = inside(actor ? skin.shown(actor, STAND) : []);
		const held = inside(actor ? skin.shown(actor, [...STAND, 'press']) : []);
		const placed = (name: string, list: Shown[]) => {
			const half = reach(list);
			return {
				art: compose(`${button} ${name}`, list, half),
				height: 2 * half * ETTERNA_UNIT,
				bottom: RECEPTOR_Y + half * ETTERNA_UNIT
			};
		};
		const plainReceptor = (art: Art) => {
			const height = (width * art.height) / art.width;
			return {
				art: { ...art, colour: [225, 230, 235, 70] as const },
				height,
				bottom: RECEPTOR_Y + height / 2
			};
		};
		const receptor =
			idle.length > 0 || held.length > 0
				? placed('Receptor', idle)
				: plainReceptor(plain('Receptors'));
		columns.push({
			width,
			gap: 0,
			note: all,
			head: head?.all ?? all,
			body,
			tail: ends.length > 0 ? endUpTo(above) : null,
			receptor,
			pressed: held.length > 0 ? placed('Receptor pressed', held) : receptor,
			tapScale: ETTERNA_UNIT,
			holdScale: ETTERNA_UNIT,
			background: null,
			light: null
		});
	}
	if (found === 0) {
		if (skin.models) return 'Its notes are 3D models. Watari converts noteskins made of pictures.';
		const [first] = lacking;
		return first
			? `It builds on the noteskin ${first}, which is not in the archive. Put both folders into one archive.`
			: nothing;
	}

	/** Lighting is one picture for all columns in the other games. */
	const lighting = async (elements: string[]): Promise<[Strip, number] | null> => {
		for (const element of elements) {
			const each = [];
			for (const button of buttons) {
				const actor = await skin.element(button, element);
				each.push(actor ? skin.shown(actor, STAND, true) : []);
			}
			const [shown] = each[0] ?? [];
			if (!shown) continue;
			if (each.some((list) => (list[0]?.turn ?? 0) % 360 !== shown.turn % 360)) return null;
			const { frame, frames, turn, flip } = shown;
			return [
				{
					frames: mapSome(frames, ({ arts: [art] }) => ({ ...art, turn, flip })),
					ms: Math.max(16, frame.seconds * 1000)
				},
				(shown.width / frame.arts[0].width) * ETTERNA_UNIT
			];
		}
		return null;
	};
	const tap = await lighting(['Tap Explosion Bright', 'Tap Explosion Dim']);
	const hold = await lighting(['Hold Explosion']);
	for (const column of columns) {
		column.tapScale = tap?.[1] ?? column.tapScale;
		column.holdScale = hold?.[1] ?? column.holdScale;
	}

	const noteHeight =
		(columns[0]?.note[0].frames[0].height ?? 1) / (columns[0]?.note[0].frames[0].width ?? 1);
	const hitY = RECEPTOR_Y + (noteHeight * width) / 2;
	return {
		keys,
		columns,
		centre: 0,
		hitY,
		noteBase: width,
		scroll: 'down',
		receptorsOnTop: false,
		flipNotes: false,
		flipTails: true,
		bodyRepeats: skin.amount('UseStretchHolds', buttons[0]) === 0,
		comboY: 344,
		judgementY: 492,
		barLine: null,
		lines: null,
		backdrop: null,
		left: null,
		right: null,
		padding: 0,
		hint: null,
		hitLine: null,
		light: null,
		tap: tap?.[0] ?? null,
		hold: hold?.[0] ?? null,
		glow: { x: 0, y: RECEPTOR_Y - hitY }
	};
}
