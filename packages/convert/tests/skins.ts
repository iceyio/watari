/** Skins made for the tests, with a colour for everything so that it can be found again. */
import { png } from './raster.ts';
import { zip, type Files } from './zip.ts';
import type { Colour } from '../src/skin/model.ts';
import { write, type Field } from '../src/skin/protobuf.ts';

export const RED: Colour = [255, 0, 0, 255];
export const GREEN: Colour = [0, 255, 0, 255];
export const BLUE: Colour = [0, 0, 255, 255];
export const GREY: Colour = [128, 128, 128, 255];
export const CLEAR: Colour = [0, 0, 0, 0];

/** Red above blue, to see which way up it is. */
export const upright = (width: number, height: number) =>
	png(width, height, (_, y) => (y < height / 2 ? RED : BLUE));

export const osuIni = (mania: string, version = '2.5') =>
	`[General]\nName: Sample skin // a comment\nAuthor: Watari\nVersion: ${version}\n\n[Fonts]\nScorePrefix: num\nComboPrefix: num\nComboOverlap: 2\n\n${mania}`;

export const osuSkin: Files = {
	'skin.ini': osuIni(`[Mania]
Keys: 4
ColumnStart: 250
ColumnWidth: 50,50,50,50
ColumnSpacing: 2,2,2
HitPosition: 420
LightPosition: 430
ScorePosition: 200
ComboPosition: 150
KeysUnderNotes: 1
Colour1: 10,20,30,255
Colour2: 10,20,30,255
Colour3: 10,20,30,255
Colour4: 10,20,30,255
ColourLight1: 255,0,0,200
NoteImage0: notes\\left
NoteImage0H: notes/left-head
KeyImage0: keys/up
KeyImage1: keys/up
KeyImage2: keys/up
KeyImage3: keys/up
KeyImage0D: keys/down
KeyImage1D: keys/down
KeyImage2D: keys/down
KeyImage3D: keys/down
LightingNWidth: 60,60,60,60

[Mania]
Keys: 7
ColumnWidth: 40,30,40,30,40,30,40
UpsideDown: 1

[Mania]
Keys: 9
`),
	'Notes/Left.png': upright(80, 40),
	'notes/left-head.png': png(80, 40, GREEN),
	'mania-note1.png': png(80, 40, GREY),
	'mania-note2.png': png(80, 20, GREY),
	'mania-noteS.png': png(80, 40, GREY),
	'mania-note1L-0.png': png(80, 20, RED),
	'mania-note1L-1.png': png(80, 20, GREEN),
	'mania-note1T.png': upright(80, 40),
	'keys/up@2x.png': png(100, 240, GREY),
	'keys/up.png': png(50, 120, GREY),
	'keys/down.png': png(50, 100, GREEN),
	'mania-key1.png': png(50, 120, GREY),
	'mania-key2.png': png(50, 120, GREY),
	'mania-keyS.png': png(50, 120, GREY),
	'lightingN-0.png': png(20, 20, RED),
	'lightingN-1.png': png(20, 20, GREEN),
	'lightingN-2.png': png(20, 20, BLUE),
	'mania-stage-left.png': png(12, 300, RED),
	'mania-stage-right.png': png(12, 300, BLUE),
	'mania-stage-hint.png': png(200, 20, GREEN),
	'mania-stage-light.png': png(20, 100, [255, 255, 255, 255]),
	'mania-hit300g.png': png(100, 60, RED),
	'mania-hit300.png': png(100, 40, RED),
	'mania-hit200.png': png(100, 40, RED),
	'mania-hit100.png': png(100, 40, RED),
	'mania-hit50.png': png(100, 40, RED),
	'mania-hit0.png': png(100, 40, RED),
	...Object.fromEntries(
		Array.from({ length: 10 }, (_, i) => [`num-${i}.png`, png(20, 30, [i * 20, 0, 0, 255])])
	),
	'cursor.png': png(30, 30, RED),
	'pause-back.png': png(60, 20, RED),
	'normal-hitnormal.wav': new Uint8Array([82, 73, 70, 70]),
	'menu-back.png': png(8, 8, RED),
	'hitcircle.png': png(8, 8, RED)
};

const lanes = (count: number, file: (lane: number) => Files): Files =>
	Object.assign({}, ...Array.from({ length: count }, (_, i) => file(i + 1)));

export const quaverIni = `[General]
Name = Sample
Author = Watari
; a comment
[4K]
DefaultSkin = Arrow
ColumnSize = 100
NotePadding = 4
StageReceptorPadding = 6
ColumnAlignment = -80
ReceptorPosOffsetY = 30
HitPosOffsetY = 40
ColumnLightingOffsetY = 10
ColumnColor1 = 255,0,0
ColumnColor2 = 0,255,0
ComboPosY = -100
JudgementBurstPosY = 60
JudgementHitBurstScale = 50
HitLightingScale = 150
HitLightingY = -5
UseHitObjectSheet = True
RotateHitObjectsByColumn = True
ColorObjectsBySnapDistance = True
BgMaskAlpha = 0.5
[7K]
ColumnSize = 60.5
ColumnSize7 = 1
HitPosOffsetY = 20
UseHitObjectSheet = False
DrawLongNoteEnd = False
`;

/** The nine colours of the sheet, from the top. */
export const snapColour = (snap: number): Colour => [snap * 25, 255 - snap * 25, 40, 255];

export const quaverSkin: Files = {
	'skin.ini': quaverIni,
	'4k/HitObjects/note-hitobject-sheet@9x1.png': png(32, 288, (_, y) =>
		// The lower quarter of every picture is white, which shows the turn.
		y % 32 >= 24 ? [255, 255, 255, 255] : snapColour(Math.floor(y / 32))
	),
	...lanes(4, (n) => ({
		[`4k/HitObjects/note-holdbody-${n}.png`]: png(32, 8, GREY),
		[`4k/HitObjects/note-holdend-${n}.png`]: upright(32, 16),
		[`4k/Receptors/receptor-up-${n}.png`]: png(50, 60, GREY),
		[`4k/Receptors/receptor-down-${n}.png`]: png(50, 60, GREEN)
	})),
	...lanes(7, (n) => ({
		[`7k/HitObjects/note-hitobject-${n}.png`]: png(32, 16, GREY),
		[`7k/HitObjects/note-holdhitobject-${n}.png`]: png(32, 16, GREEN),
		[`7k/HitObjects/note-holdbody-${n}.png`]: png(32, 8, GREY),
		[`7k/HitObjects/note-holdend-${n}.png`]: png(32, 16, GREY),
		[`7k/Receptors/receptor-up-${n}.png`]: png(50, 60, GREY),
		[`7k/Receptors/receptor-down-${n}.png`]: png(50, 60, GREEN)
	})),
	'4k/HitObjects/note-mine-1.png': png(8, 8, RED),
	'4k/Lighting/hitlighting@2x2.png': png(40, 40, (x, y) =>
		y < 20 ? (x < 20 ? RED : GREEN) : x < 20 ? BLUE : GREY
	),
	'4k/Lighting/column-lighting.png': png(20, 40, [255, 255, 255, 255]),
	'4k/Stage/stage-bgmask.png': png(40, 40, [40, 60, 80, 255]),
	'4k/Stage/stage-left-border.png': png(10, 384, RED),
	'4k/Stage/stage-hitposition-overlay.png': png(100, 2, GREEN),
	'5k/HitObjects/note-hitobject-1.png': png(8, 8, RED),
	'Judgements/judge-marv.png': png(100, 50, RED),
	'Judgements/judge-perf.png': png(100, 50, RED),
	'Judgements/judge-great.png': png(100, 50, RED),
	'Judgements/judge-good.png': png(100, 50, RED),
	'Judgements/judge-okay.png': png(100, 50, RED),
	'Judgements/judge-miss.png': png(100, 50, RED),
	...Object.fromEntries(
		Array.from({ length: 10 }, (_, i) => [`Numbers/combo-${i}.png`, png(40, 60, RED)])
	),
	'Cursor/main-cursor.png': png(80, 80, RED),
	'SFX/sound-hit.wav': new Uint8Array([82, 73, 70, 70]),
	'Scoreboard/scoreboard.png': png(8, 8, RED)
};

/** Units of the model: columns of 100 from 400 on, 4 apart, and a hit line 128 above the bottom. */
export const malodyScript = (more = '') => `#Made by Someone
@unit 768
@best sounds/hit.wav
@miss sounds/miss.wav
_stage
	zindex=1
	anchor=6
	pos=400,0
	size=412,768
	tex=stage.png
_left
	zindex=1
	anchor=6
	pos=370,0
	size=30,768
	tex=left.png
_right
	zindex=1
	type=2
	color=#0000ff
	anchor=6
	pos=812,0
	size=20,768
_line
	zindex=3
	anchor=3
	pos=400,128
	size=412,10
	tex=line.png
_front
	zindex=50
	anchor=6
	pos=400,400
	size=412,200
	tex=line.png
_title
	type=1
	pos=10,10
note-[1-4]
	type=2
	anchor=7
	pos=450$104,768
	pos2=450$104,128
	size=100,40
	tex=note.png
	tex5=head.png
	tex2=body.png
	tex3=end.png
key-[1-4]
	zindex=5
	anchor=6
	pos=400$104,20
	size=100,90
	tex=key.png
	tex2=key-down.png
press-[1-4]
	anchor=6
	pos=400$104,128
	size=100,300
	tex=light.png
hit-[1-4]
	anchor=4
	pos=450$104,148
	size=60,60
	frame=flash/0-2
	frame2=hold/0-0
	frame3=flash/0-2
	interval=30
bar
	tex=line.png
	pos=400,768
	pos2=400,128
	size=412,2
judge-1
	type=1
	anchor=4
	frame=judge/0-3
	pos=606,300
	size=100,40
score-combo
	anchor=4
	frame=num/0-9
	fsize=30
	pos=606,500
	pos2=0.95px,0
score-acc
	frame=num/0-11
	fsize=30
	pos=606,700
	pos2=0.95px,0
score-hp
	tex=line.png
${more}`;

/** The colours of the four judgements. */
export const GRADES = [RED, GREEN, BLUE, GREY];

export const malodySkin: Files = {
	'preview.json': '{"title":"Sample","creator":"Watari","desc":"","cover":"cover.png","version":1}',
	'cover.png': png(8, 8, RED),
	'script-key-4K.mui': malodyScript(),
	// Notes go up to a hit line 100 below the top.
	'script-key-7K.mui': `@unit 768
note-[1-7]
	type=3
	anchor=1
	pos=430$60,0
	pos2=430$60,668
	size=60,0
	tex=note.png
	tex2=body.png
key-[1-7]
	zindex=20
	anchor=0
	pos=400$60,768
	size=60,120
	tex=split.png
judge-1
	type=3
	anchor=4
	pos=610,468
	size=100,40
	interval=20
	frame=judge/0-0
	frame2=judge/1-1
	frame3=judge/2-2
	frame4=judge/3-3
`,
	'script-key-12K.mui': 'note-1\n',
	'script-taiko.mui': 'note\n',
	'stage.png': png(103, 192, GREY),
	'left.png': png(30, 768, RED),
	'line.png': png(412, 10, GREEN),
	'note.png': upright(80, 32),
	'head.png': png(80, 32, GREEN),
	'body.png': png(80, 8, GREY),
	'end.png': upright(80, 32),
	'key.png': png(100, 90, GREY),
	'key-down.png': png(100, 90, GREEN),
	'split.png': upright(60, 120),
	'light.png': png(10, 30, [255, 255, 255, 255]),
	'flash-0.png': png(20, 20, RED),
	'flash-1.png': png(20, 20, GREEN),
	'flash-2.png': png(20, 20, BLUE),
	'hold-0.png': png(20, 20, GREY),
	...Object.fromEntries(GRADES.map((colour, i) => [`judge-${i}.png`, png(100, 40, colour)])),
	...Object.fromEntries(
		Array.from({ length: 12 }, (_, i) => [`num-${i}.png`, png(20, 30, [i * 20, 0, 0, 255])])
	),
	'sounds/hit.wav': new Uint8Array([82, 73, 70, 70]),
	'sounds/miss.wav': new Uint8Array([82, 73, 70, 70])
};

/** The numbers of the fields in `info.asm` of Malody V. */
const FIELDS = {
	stage: { angle: 2, use3d: 3, keys: 4, scale: 5, judgePos: 8 },
	place: {
		...{ pivot: 2, rotate: 3, x: 4, y: 5, alpha: 6, layer: 7, order: 8, xu: 9, yu: 10 },
		...{ dx: 11, dy: 12, dxu: 13, dyu: 14, anchorNote: 15 }
	},
	image: {
		...{ file: 1, res: 2, frames: 3, fps: 4, width: 6, height: 7, flipx: 8, flipy: 9, slice: 10 },
		...{ filebase: 11, filestart: 12, color: 15, wu: 17, hu: 18, blend: 19 }
	},
	number: { file: 1, text: 2, height: 3, padding: 4, filebase: 5, filestart: 6 },
	value: { valF: 1, valS: 2, valB: 3 }
};
const FLOATS = ['scale', 'x', 'y', 'dx', 'dy', 'width', 'height', 'padding', 'valF'];
type Values<Kind extends keyof typeof FIELDS> = {
	[Name in keyof (typeof FIELDS)[Kind]]?: string | number | number[];
};

function encode<Kind extends keyof typeof FIELDS>(kind: Kind, values: Values<Kind>): Field[] {
	return Object.entries<string | number | number[] | undefined>(values).flatMap(([name, value]) => {
		const field = (FIELDS[kind] as Record<string, number>)[name]!;
		if (typeof value === 'string') return [write.text(field, value)];
		if (Array.isArray(value)) return [write.ints(field, value)];
		if (value === undefined) return [];
		return [FLOATS.includes(name) ? write.float(field, value) : write.int(field, value)];
	});
}

/** Source, flag (0 is equal, 1 not, 2 more, 3 less) and value. */
type Rule = [source: number, flag: number, value: number];
const rules = (field: number, all: Rule[]): Field[] =>
	all.map(([source, flag, value]) =>
		write.message(field, [
			write.int(1, source),
			write.int(2, flag),
			Number.isInteger(value) ? write.int(3, value) : write.float(4, value)
		])
	);

/** One module of a skin for Malody V. It is a picture in the middle of the screen unless it says otherwise. */
export function vModule({
	usage = 99,
	type = 5000,
	name = '',
	disabled = false,
	when = [],
	on = [],
	place = {},
	image,
	notes,
	items,
	number,
	value,
	more = []
}: {
	usage?: number;
	type?: number;
	name?: string;
	disabled?: boolean;
	when?: Rule[];
	on?: Rule[];
	place?: Values<'place'>;
	image?: Values<'image'>;
	notes?: Values<'image'>[];
	items?: Values<'image'>[];
	number?: Values<'number'>;
	value?: Values<'value'>;
	more?: Field[];
}): Field {
	const list = (field: number, all: Values<'image'>[]) =>
		write.message(
			field,
			all.map((one) => write.message(1, encode('image', one)))
		);
	return write.message(3, [
		write.int(1, usage),
		write.int(2, type),
		write.message(3, [write.text(3, name), ...(disabled ? [write.int(6, 1)] : [])]),
		...rules(4, when),
		...rules(5, on),
		write.message(6, encode('place', { pivot: 4, x: 50, alpha: 100, layer: 2, ...place })),
		...(image ? [write.message(7, encode('image', image))] : []),
		...(items ? [list(9, items)] : []),
		...(number ? [write.message(10, encode('number', number))] : []),
		...(notes ? [list(11, notes)] : []),
		...(value ? [write.message(12, encode('value', value))] : []),
		...more
	]);
}

export const vNote = (column: number, image: Values<'image'>, when: Rule[] = []) =>
	vModule({ usage: 1, type: 7, when: [[1, 0, column], ...when], notes: [image, {}] });

/** The numbers of all parts that the game draws unless they are switched off. */
const OWN_PARTS = Array.from({ length: 15 }, (_, i) => i + 1);

export function vAsm({
	keys = 4,
	script = '',
	stage = {},
	meta = [],
	disabled = OWN_PARTS,
	modules = vModules(keys)
}: {
	keys?: number;
	modules?: Field[];
	script?: string;
	stage?: Values<'stage'>;
	meta?: Field[];
	disabled?: number[];
} = {}): Uint8Array<ArrayBuffer> {
	return new Uint8Array(
		write.join([
			write.message(1, [
				write.text(1, 'Sample V'),
				write.text(3, 'Watari'),
				write.text(4, 'cover.png'),
				write.message(7, encode('stage', { keys, scale: 0.5, judgePos: 100, ...stage })),
				...(script ? [write.text(23, script)] : []),
				...meta
			]),
			write.ints(2, disabled),
			...modules
		])
	);
}

/** Every part that is converted. A stage of half the size, whose hit line is 130 above the lower edge. */
export function vModules(keys: number): Field[] {
	const wide = 100 / keys;
	const digits = (text: string, dy: number) =>
		vModule({
			type: 5003,
			name: text,
			place: { layer: 4, y: 50, dy, dyu: 1 },
			number: { file: 'num-0.png', filebase: 'num-', text, height: 4, padding: 3 }
		});
	const columns = Array.from({ length: keys }, (_, i): Field[] => {
		const n = i + 1;
		const when: Rule[] = [[1, 0, n]];
		const dx = (i + 0.5) * wide - 50;
		const key = (file: string, order: number, on: Rule[]) =>
			vModule({
				...{ name: `${file}${n}`, when: on.length > 0 ? when : [], on },
				place: { dx, order },
				image: { file: `${file}.png`, width: wide, height: 14, hu: 1 }
			});
		return [
			vNote(n, { file: 'note.png' }),
			vModule({
				...{ usage: 1, type: 6, when },
				notes: [{ file: 'head.png' }, { file: 'body.png' }, { file: 'end.png' }, {}, {}]
			}),
			key('key', 5, []),
			key('key-down', 6, [[7, 0, 1]]),
			vModule({
				...{ name: `light${n}`, when, on: [[7, 0, 1]] },
				place: { layer: 3, pivot: 7, dx },
				image: { file: 'light.png', width: wide, height: 45, hu: 1 }
			}),
			vModule({ usage: 10, type: 4500, image: { filestart: n } })
		];
	});
	const flash = (kind: number, file: string, frames: number) =>
		vModule({
			...{ type: 5002, name: file, on: [[15, 0, kind]] },
			place: { layer: 3, anchorNote: 1 },
			image: {
				...{ file: `${file}-0.png`, filebase: `${file}-`, frames, fps: 50 },
				...{ width: 9, height: 9, wu: 1, hu: 1 }
			}
		});
	return [
		vModule({
			place: { layer: 1, pivot: 7 },
			image: { file: 'stage.png', width: 840, height: 100, wu: 1 }
		}),
		vModule({ image: { file: 'line.png', width: 100, height: 1, hu: 1 } }),
		vModule({ usage: 9, type: 4600, image: { file: 'line.png', width: 100, height: 1, hu: 1 } }),
		...columns.flat(),
		flash(1, 'flash', 3),
		flash(2, 'hold', 1),
		vModule({
			...{ usage: 7, type: 4800, name: 'judge' },
			place: { layer: 4, y: 50, dy: 200, dyu: 1 },
			items: GRADES.map((_, i) => ({
				...{ file: `judge-${i}.png`, filebase: 'judge-', filestart: i, frames: 1, fps: 1 },
				...(i === 0 ? { width: 150, height: 60, wu: 1, hu: 1 } : {})
			}))
		}),
		digits('{combo}', 100),
		digits('{score}', 400),
		digits('{acc}', 350)
	];
}

/** The pictures that `vModules` needs. */
export const vPictures: Files = Object.fromEntries(
	Object.entries(malodySkin)
		.filter(([path]) => /^[^/]+\.png$/.test(path) && !['left.png', 'split.png'].includes(path))
		// Malody V has the point before the percent sign.
		.map(([path, data]) => [
			{ 'num-10.png': 'num-11.png', 'num-11.png': 'num-10.png' }[path] ?? path,
			data
		])
);

export const malodyVSkin = (
	change: { keys?: number; modules?: Field[]; script?: string } = {}
): Promise<Blob> =>
	zip({
		...vPictures,
		'info.asm': vAsm({ ...change, script: change.script === undefined ? '' : 'skin.lua' }),
		'info.json': JSON.stringify({ title: 'Sample V', mode: 0, key: change.keys ?? 4 }),
		...(change.script === undefined ? {} : { 'skin.lua': change.script })
	});
