import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { Converter } from '../wasm/watari_maps.js';
import { listArchive } from '../src/archive.ts';
import { Session } from '../src/session.ts';
import { Folder, MOST_FRAMES, Report } from '../src/skin/folder.ts';
import { drawn } from '../src/skin/image.ts';
import { parseSkinFile } from '../src/skin/malody-v-modules.ts';
import { readMalodyV } from '../src/skin/malody-v-read.ts';
import { writeMalodyV } from '../src/skin/malody-v-write.ts';
import {
	SCREEN_WIDTH,
	stageWidth,
	type Art,
	type Colour,
	type Digits,
	type Layout,
	type Skin,
	type Tuning
} from '../src/skin/model.ts';
import { Output } from '../src/skin/output.ts';
import { Message, write, type Field } from '../src/skin/protobuf.ts';
import { InputError, type Look, type SkinInfo, type SkinRequest } from '../src/types.ts';
import { zip, type Files } from './helpers.ts';
import { decode, NodePainter, pixel, png } from './raster.ts';
import {
	BLUE,
	CLEAR,
	GREEN,
	GREY,
	malodySkin,
	malodyVSkin,
	osuIni,
	osuSkin,
	quaverSkin,
	RED,
	upright,
	vAsm,
	vModule,
	vNote,
	vPictures
} from './skins.ts';

type Change = Parameters<typeof vAsm>[0];

async function result(files: Files) {
	const report = new Report();
	const sources = Object.entries(files).map(([path, data]) => {
		const blob = new Blob([data]);
		return { path, size: blob.size, read: async () => blob };
	});
	return [await readMalodyV(new Folder(sources, '', report), report), report.items] as const;
}

/** What the reader makes of a skin, without the rest of the converter. */
async function read(change: Change = {}, files: Files = {}) {
	const [skin, items] = await result({ ...vPictures, 'info.asm': vAsm(change), ...files });
	if (typeof skin === 'string') throw new Error(skin);
	return {
		skin,
		layout: skin.layouts[0] as Layout,
		items,
		said: items.map(({ what }) => what),
		why: (what: string) => items.find((item) => item.what === what)?.why
	};
}

/** A skin with nothing but notes, and these modules. */
const withNotes = (...modules: Field[]): Field[] => [
	...[1, 2, 3, 4].map((n) => vNote(n, { file: 'note.png', height: 1 })),
	...modules
];
const reading = (...modules: Field[]) => read({ modules: withNotes(...modules) });

/** Runs the script on some modules. */
const scripted = (code: string, ...modules: Field[]) =>
	read(
		{ modules: withNotes(...modules), script: 'skin.lua' },
		{ 'skin.lua': `function Init()\n${code}\nend` }
	);

async function painted(art: Art, width = art.width, height = art.height) {
	const layer = { art, x: 0, y: 0, width, height };
	const blob = await new NodePainter().paint(width, height, [layer]);
	const picture = decode(new Uint8Array(await blob.arrayBuffer()));
	return (x: number, y: number) =>
		pixel(picture, Math.floor(x * (width - 1)), Math.floor(y * (height - 1)));
}

/** Left, lower edge, width and height of everything behind the notes, in 1/1080 of the screen. */
const behind = (layout: Layout) =>
	(layout.backdrop?.art.parts?.layers ?? []).map(({ x, y, width, height }) =>
		// Layers count from the upper left of the stage, which is 840 wide.
		[x + 540, 1080 - y - height, width, height].map((n) => Math.round(n * 100) / 100)
	);

const K = 768 / 1080;
/** One unit on the track, at the scale of 0.5 that the samples have. */
const UNIT = (20000 / 1080) * 0.5 * K;
const LINE = 768 - 260 * 0.5 * K;

describe('places and sizes', () => {
	test('columns and hit line', async () => {
		const { layout, skin, said } = await read({ stage: { scale: 1, judgePos: 0 } });
		for (const { width, gap } of layout.columns) {
			expect(width).toBeCloseTo(298.67, 2);
			expect(gap).toBe(0);
		}
		expect(layout).toMatchObject({ keys: 4, centre: 0, scroll: 'down', bodyRepeats: false });
		// The middle of a note, which is 106.67 high, meets the line at 654.22.
		expect(layout.hitY).toBeCloseTo(707.56, 2);
		expect(layout.noteBase).toBeCloseTo(298.67, 2);
		expect(skin).toMatchObject({ game: 'malody', name: 'Sample V', author: 'Watari' });
		expect(said).not.toContain('Tilted stage');
	});

	test.each([
		[0.4, 1],
		[0.5, 0.5],
		[3, 3],
		[3.1, 1],
		[NaN, 1]
	])('a note of height %d counts as %d', async (height, counts) => {
		const notes = [1, 2, 3, 4].map((n) => vNote(n, { file: 'note.png', height }));
		const { layout } = await read({ modules: notes });
		const [art] = layout.columns[0]!.note[0].frames;
		// Within a pixel.
		const pixels = (art.width * 75 * K * counts) / layout.noteBase;
		expect(Math.abs(art.height - pixels)).toBeLessThanOrEqual(1);
		expect(layout.hitY).toBeCloseTo(LINE + (75 * K * counts) / 2, 2);
	});

	test('notes of several heights keep the hit line of the first, and this is said', async () => {
		const modules = [1, 2, 3, 4].map((n) =>
			vNote(n, { file: 'note.png', height: n === 1 ? 1 : 2 })
		);
		const { layout, said } = await read({ modules });
		expect(layout.hitY).toBeCloseTo(LINE + (75 * K) / 2, 2);
		expect(said).toContain('Hit line');
		expect((await read()).said).not.toContain('Hit line');
	});

	test('a tilted stage stands straight, with the sizes it has at the hit line', async () => {
		const stage = { scale: 1, judgePos: 300, angle: 42, use3d: 1 };
		const { layout, items } = await read({ stage });
		const near = 0.7889;
		expect(layout.columns[0]!.width).toBeCloseTo(298.67 * near, 1);
		expect(layout.hitY).toBeCloseTo(472.1 + (106.67 * near) / 2, 1);
		expect(layout.columns[0]!.receptor.height).toBeCloseTo(14 * 2 * UNIT * near, 1);
		expect(items).toContainEqual({
			level: 'approximated',
			what: 'Tilted stage',
			why: expect.stringContaining('stands straight'),
			chart: 4
		});
		// The angle stays in the file when the tilt is switched off.
		const flat = await read({ stage: { ...stage, use3d: 0 } });
		expect(flat.layout.columns[0]!.width).toBeCloseTo(298.67, 1);
		expect(flat.said).not.toContain('Tilted stage');
	});

	test.each([
		[0, [960, 440]],
		[1, [860, 440]],
		[2, [760, 440]],
		[3, [960, 490]],
		[4, [860, 490]],
		[5, [760, 490]],
		[6, [960, 540]],
		[7, [860, 540]],
		[8, [760, 540]]
	])('pivot %d', async (pivot, corner) => {
		const image = { file: 'stage.png', width: 200, height: 100, wu: 1, hu: 1 };
		const { layout } = await reading(vModule({ place: { layer: 1, pivot, y: 50 }, image }));
		expect(behind(layout)).toEqual([[...corner, 200, 100]]);
	});

	test('percent and units, on the screen and on the track', async () => {
		const image = { file: 'stage.png' };
		const { layout } = await reading(
			vModule({
				place: { ...{ layer: 1, pivot: 6, x: 25, y: 10, dx: 5, dy: 30, dyu: 1 }, order: 1 },
				image: { ...image, width: 25, height: 10 }
			}),
			vModule({
				place: { ...{ layer: 1, pivot: 6, x: 600, xu: 1, y: 108, yu: 2 }, order: 2 },
				image: { ...image, width: 96, wu: 1, height: 54, hu: 2 }
			}),
			vModule({
				place: { ...{ pivot: 6, x: 25, y: 1, dx: 9, dxu: 1, dy: 5, dyu: 1 } },
				image: { ...image, width: 25, height: 27, hu: 1 }
			})
		);
		const unit = (20000 / 1080) * 0.5;
		const track = [960 - 210 + 9 * unit, 130 + 100 + 5 * unit, 210, 250];
		expect(behind(layout)).toEqual([
			[576, 138, 480, 108],
			[600, 108, 96, 54],
			track.map((n) => Math.round(n * 100) / 100)
		]);
	});

	test('a missing side follows the picture, and both are its own size', async () => {
		// 103 by 192 pixels.
		const place = { layer: 1, pivot: 6, y: 0 };
		const { layout } = await reading(
			vModule({ place, image: { file: 'stage.png', width: 206, wu: 1 } }),
			vModule({ place: { ...place, order: 1 }, image: { file: 'stage.png', height: 96, hu: 1 } }),
			vModule({ place: { ...place, order: 2 }, image: { file: 'stage.png' } })
		);
		expect(behind(layout)).toEqual([
			[960, 0, 206, 384],
			[960, 0, 51.5, 96],
			[960, 0, 103, 192]
		]);
	});

	test('pictures that are turned over, turned, coloured and see-through', async () => {
		const halves = png(100, 100, (x) => (x < 50 ? RED : BLUE));
		const shown = async (image: object, place = {}, file = halves) => {
			const module = vModule({
				place: { dx: -37.5, ...place },
				image: { file: 'k.png', width: 25, height: 420 / (20000 / 1080), hu: 1, ...image }
			});
			const { layout } = await read({ modules: withNotes(module) }, { 'k.png': file });
			return painted(layout.columns[0]!.receptor.art);
		};
		const flipped = await shown({ flipx: 1 });
		expect([flipped(0, 0.5), flipped(1, 0.5)]).toEqual([[...BLUE], [...RED]]);
		const over = await shown({ flipy: 1 }, {}, upright(100, 100));
		expect([over(0.5, 0), over(0.5, 1)]).toEqual([[...BLUE], [...RED]]);
		const both = await shown({ flipx: 1, flipy: 1 }, {}, upright(100, 100));
		expect([both(0.5, 0), both(0.5, 1)]).toEqual([[...BLUE], [...RED]]);
		// Against the clock: what was on the left is below.
		const turned = await shown({}, { rotate: 90 });
		expect([turned(0.5, 0), turned(0.5, 1)]).toEqual([[...BLUE], [...RED]]);
		const faint = await shown({ color: '#808080' }, { alpha: 50 }, png(10, 10, GREEN));
		expect(faint(0.5, 0.5)[1]).toBeCloseTo(128, -1);
		expect(faint(0.5, 0.5)[3]).toBeCloseTo(128, -1);
	});

	test('it turns around its pivot', async () => {
		// 200 by 40 with the lower left at the middle of the screen. A quarter turn puts it left of that.
		const { layout } = await reading(
			vModule({
				place: { layer: 1, pivot: 6, y: 50, rotate: 90 },
				image: { file: 'stage.png', width: 200, height: 40, wu: 1, hu: 1 }
			})
		);
		expect(behind(layout)).toEqual([[920, 540, 40, 200]]);
	});

	test('the edges of a sliced picture keep their size', async () => {
		// Left, top, right and bottom edges of 10, 20, 30 and 40 pixels around a grey middle.
		const frame = png(100, 100, (x, y) =>
			y < 20 ? RED : y >= 60 ? BLUE : x < 10 || x >= 70 ? GREEN : GREY
		);
		const module = vModule({
			place: { layer: 1, pivot: 6, x: 0, dx: 540, dxu: 1 },
			image: { file: 'f.png', width: 840, height: 1080, wu: 1, hu: 1, slice: [10, 20, 30, 40] }
		});
		const { layout } = await read({ modules: withNotes(module) }, { 'f.png': frame });
		const at = await painted(layout.backdrop!.art, 840, 1080);
		const seen = (x: number, y: number) => at((x + 0.5) / 839, (y + 0.5) / 1079);
		expect([seen(400, 17), seen(400, 23)]).toEqual([[...RED], [...GREY]]);
		expect([seen(400, 1036), seen(400, 1044)]).toEqual([[...GREY], [...BLUE]]);
		expect([seen(7, 500), seen(13, 500)]).toEqual([[...GREEN], [...GREY]]);
		expect([seen(806, 500), seen(814, 500)]).toEqual([[...GREY], [...GREEN]]);
	});

	test('an edge can take most of a sliced picture', async () => {
		// The bar for health of a real skin has all of its picture in the left edge.
		const bar = png(100, 10, (x) => (x < 80 ? RED : BLUE));
		const module = vModule({
			place: { layer: 1, pivot: 6, x: 0, dx: 540, dxu: 1 },
			image: { file: 'f.png', width: 100, height: 200, wu: 1, hu: 1, slice: [80, 0, 5, 0] }
		});
		const { layout } = await read({ modules: withNotes(module) }, { 'f.png': bar });
		const [layer] = layout.backdrop!.art.parts!.layers;
		const at = await painted(layer!.art, 100, 200);
		expect([at(0.75, 0.5), at(0.85, 0.5)]).toEqual([[...RED], [...BLUE]]);
	});
});

describe('choosing modules', () => {
	const names = (layout: Layout) => layout.columns.map(({ note }) => note[0].frames[0].name);

	test('switched off, for another platform, and two that fit', async () => {
		const off = vModule({
			...{ usage: 1, type: 7, disabled: true, when: [[1, 0, 1]] },
			notes: [{ file: 'none.png' }, {}]
		});
		const { layout, said } = await read({
			modules: [
				off,
				vNote(1, { file: 'none.png' }, [[6, 0, 3]]),
				vNote(1, { file: 'head.png' }, [[6, 0, 1]]),
				...withNotes()
			]
		});
		expect(names(layout)).toEqual(['head.png', 'note.png', 'note.png', 'note.png']);
		// Pictures of modules that are not used are not missed.
		expect(said).not.toContain('Missing pictures');
	});

	test.each<[string, [number, number, number], boolean]>([
		['the width of the screen', [3, 0, 1920], true],
		['a wider screen', [3, 2, 2119], false],
		['its height', [4, 0, 1080], true],
		['its shape', [5, 0, 1.7778], true],
		['not Android', [6, 1, 3], true],
		['the tilt', [8, 0, 0], true],
		['a smaller scale', [9, 3, 0.95], true],
		['a larger scale', [9, 2, 0.95], false],
		['one player', [12, 0, 1], true],
		['no mods', [13, 0, 0], true],
		['a mod', [13, 0, 16], false],
		['judging C', [14, 0, 2], true],
		['judging D', [14, 0, 3], false],
		['special notes', [15, 0, 0], false],
		['other special notes', [16, 1, 4], false],
		['more special notes', [17, 0, 1], false],
		['a source that nobody knows', [99, 0, 0], false]
	])('the condition for %s', async (_, rule, fits) => {
		const special = vNote(1, { file: 'head.png' }, [rule]);
		const { layout } = await read({ modules: [special, ...withNotes()] });
		expect(names(layout)[0]).toBe(fits ? 'head.png' : 'note.png');
	});

	test('a scale of 0 counts as 1', async () => {
		const modules = [vNote(1, { file: 'head.png' }, [[9, 0, 1]]), ...withNotes()];
		const { layout } = await read({ modules, stage: { scale: 0 } });
		expect(names(layout)[0]).toBe('head.png');
		expect(layout.columns[0]!.width).toBeCloseTo(298.67, 2);
	});

	test('notes, heads, bodies and ends', async () => {
		const { layout, said } = await read();
		const [column] = layout.columns;
		expect([
			column!.note[0].frames[0].name,
			column!.head[0].frames[0].name,
			column!.body.frames[0].name,
			column!.tail?.name
		]).toEqual(['note.png', 'head.png', 'body.png', 'end.png']);
		expect(said).not.toContain('Hold bodies');
		// An empty slot means that there is none, and nothing is lost.
		const hold = (n: number, notes: { file?: string }[]) =>
			vModule({ usage: 1, type: 6, when: [[1, 0, n]], notes });
		const all = [1, 2, 3, 4].map((n) => hold(n, [{ file: 'head.png' }, {}, {}, {}, {}]));
		const bare = await reading(...all);
		expect(bare.layout.columns[0]!.tail).toBeNull();
		expect(bare.layout.columns[0]!.body.frames[0].colour).toEqual([...CLEAR]);
		expect(bare.said).toEqual(['Other images']);
		// Without a module for holds there is no picture at all.
		const none = await reading();
		expect(none.layout.columns[0]!.head[0].frames[0].name).toBe('note.png');
		expect(none.said).toContain('Hold bodies');
	});

	test('receptor, pressed receptor and light', async () => {
		const { layout } = await read();
		const [column] = layout.columns;
		expect(column!.receptor.art.name).toBe('key.png');
		expect(column!.receptor.height).toBeCloseTo(14 * UNIT, 2);
		expect(column!.receptor.bottom).toBeCloseTo(LINE + 7 * UNIT, 2);
		expect(column!.pressed.art.name).toBe('key-down.png');
		expect(layout.receptorsOnTop).toBe(false);
		expect(layout.light!.art.name).toBe('light.png');
		expect(layout.light!.height).toBeCloseTo(45 * UNIT, 2);
		expect(layout.light!.bottom).toBeCloseTo(LINE, 2);
		for (const { light } of layout.columns) expect(light).toEqual([255, 255, 255, 255]);
	});

	const key = (n: number, file: string, layer: number, height: number, on = false) =>
		vModule({
			...(on ? { on: [[7, 0, 1]], when: [[1, 0, n]] } : {}),
			place: { layer, dx: n * 25 - 62.5 },
			image: { file: `${file}.png`, width: 25, height, hu: 1 }
		});

	test('of two pressed pictures on the layer of the receptor the taller one is the light', async () => {
		for (const files of [
			['light', 40, 'key-down', 14],
			['key-down', 14, 'light', 40]
		] as const) {
			const [a, high, b, low] = files;
			const { layout } = await reading(
				key(1, 'key', 2, 14),
				key(1, a, 2, high, true),
				key(1, b, 2, low, true)
			);
			expect(layout.columns[0]!.pressed.art.name).toBe('key-down.png');
			expect(layout.light!.art.name).toBe('light.png');
			// Only this column has them.
			expect(layout.columns[1]!.light).toBeNull();
			expect(layout.columns[1]!.receptor.art.name).toBe('blank');
		}
	});

	test('differences of pressed keys, lights and hold bodies are reported', async () => {
		const place = { dx: -37.5 };
		const [on, high] = [[[7, 0, 1]] as [number, number, number][], { height: 14, hu: 1 }];
		const { said } = await reading(
			vModule({ place, image: { file: 'key.png', width: 25, ...high } }),
			// It does not cover the normal one.
			vModule({ on, place, image: { file: 'key-down.png', width: 10, ...high } }),
			...['light.png', 'line.png'].map((file, i) =>
				vModule({
					...{ on, when: [[1, 0, i + 1]] },
					place: { layer: 3, dx: -37.5 + 25 * i },
					image: { file, width: 25, height: 40, hu: 1 }
				})
			),
			vModule({
				...{ usage: 1, type: 6 },
				notes: [{ file: 'head.png' }, { file: 'body.png', slice: [0, 1, 0, 1] }]
			})
		);
		for (const what of ['Pressed keys', 'Column lights', 'Ends of hold bodies'])
			expect(said).toContain(what);
	});

	test('what pictures of notes and holds lose is reported once', async () => {
		const files = { 'e-0.png': png(20, 10, RED), 'e-1.png': png(20, 10, BLUE) };
		const [glow, edges, body, motion] = [
			'Pictures that glow',
			'Edges of notes and ends',
			'Ends of hold bodies',
			'Motion'
		];
		const lost = async (tap: object, ...holds: object[]) => {
			const hold = ['head.png', 'body.png', 'end.png'].map((file, i) => ({ file, ...holds[i] }));
			const { items } = await read(
				{
					modules: [1, 2, 3, 4].flatMap((n) => [
						vNote(n, { file: 'note.png', ...tap }),
						vModule({ usage: 1, type: 6, when: [[1, 0, n]], notes: hold })
					])
				},
				files
			);
			const lines = items.filter(({ what }) => [glow, edges, body, motion].includes(what));
			for (const line of lines) expect(line).toMatchObject({ chart: 4 });
			return lines.map(({ what }) => what);
		};
		expect(await lost({})).toEqual([]);
		const [blend, slice] = [{ blend: 1 }, { slice: [0, 1, 0, 1] }];
		expect(await lost(blend)).toEqual([glow]);
		expect(await lost({}, blend)).toEqual([glow]);
		expect(await lost({}, {}, blend)).toEqual([glow]);
		expect(await lost({}, {}, {}, blend)).toEqual([glow]);
		expect(await lost(slice)).toEqual([edges]);
		expect(await lost({}, slice)).toEqual([edges]);
		expect(await lost({}, {}, slice)).toEqual([body]);
		expect(await lost({}, {}, {}, slice)).toEqual([edges]);
		const all = { ...blend, ...slice };
		expect((await lost(all, all, all, all)).sort()).toEqual([edges, body, glow]);
		// Nothing is lost of a picture that is not there.
		expect(await lost({}, {}, {}, { ...all, file: '' })).toEqual([]);
		// Notes, heads and bodies keep their frames.
		const frames = { file: 'e-0.png', filebase: 'e-', frames: 2 };
		expect(await lost(frames, frames, frames)).toEqual([]);
		expect(await lost({}, {}, {}, frames)).toEqual([motion]);
		expect(await lost({}, {}, {}, { ...frames, frames: 1 })).toEqual([]);
	});

	test('hold bodies that are named as frames', async () => {
		const files = { 'b-0.png': png(20, 10, RED), 'b-1.png': png(20, 10, BLUE) };
		const hold = (base: string) =>
			vModule({ usage: 1, type: 6, notes: [{ file: 'head.png' }, { filebase: base, frames: 2 }] });
		const { layout, said } = await read({ modules: withNotes(hold('b-')) }, files);
		expect(layout.columns[0]!.body.frames.map(({ name }) => name)).toEqual(['b-0.png', 'b-1.png']);
		expect(said).not.toContain('Hold bodies');
		expect((await reading(hold('none-'))).said).toContain('Hold bodies');
	});

	test('pictures of the game itself are reported, with what stands in for them', async () => {
		const res = { res: 3 };
		const own = await read({
			modules: [
				vNote(1, res),
				vModule({ usage: 1, type: 6, notes: [{ file: 'head.png' }, res, res] }),
				...[2, 3, 4].map((n) => vNote(n, { file: 'note.png' }))
			]
		});
		expect(own.layout.columns[0]!.note[0].frames[0].shape).toBe('bar');
		expect(own.why('Notes')).toContain('plain one');
		expect(own.why('Hold bodies')).toContain('stay empty');
		expect(own.why('Hold ends')).toContain('without one');
		const head = await reading(vModule({ usage: 1, type: 6, notes: [res] }));
		expect(head.layout.columns[0]!.head[0].frames[0].name).toBe('note.png');
		expect(head.why('Hold heads')).toContain('note');
		const judge = await reading(vModule({ type: 4800, items: [{ file: 'judge-0.png' }, res] }));
		expect([...judge.skin.judgements.keys()]).toEqual(['marvellous', 'perfect']);
		expect(judge.why('Judgements of Malody')).toContain('their own');
		const digits = await reading(vModule({ type: 5003, number: { text: '{combo}' } }));
		expect(digits.skin.combo).toBeNull();
		expect(digits.why('Digits of Malody')).toContain('their own');
		expect(digits.said).not.toContain('Missing pictures');
		for (const module of [
			{ image: { ...res, height: 6 } },
			{ type: 5002, on: [[7, 0, 1]], image: res },
			{ type: 5002, on: [[15, 0, 1]], image: res }
		] as Parameters<typeof vModule>[0][]) {
			const { said, why } = await reading(vModule(module));
			expect(said).not.toContain('Missing pictures');
			expect(why('Pictures of Malody')).toContain('stay empty');
		}
		// Nobody sees these.
		const hidden = await reading(vModule({ place: { alpha: 0 }, image: res }));
		expect(hidden.said).not.toContain('Pictures of Malody');
	});

	test('receptors on layer 3 lie over the notes, if there are none on layer 2', async () => {
		const over = await reading(key(1, 'key', 3, 14), key(1, 'key-down', 3, 14, true));
		expect(over.layout.receptorsOnTop).toBe(true);
		expect(over.layout.columns[0]!.receptor.art.name).toBe('key.png');
		expect(over.layout.columns[0]!.pressed.art.name).toBe('key-down.png');
		const both = await reading(key(1, 'line', 3, 14), key(1, 'key', 2, 14));
		expect(both.layout.receptorsOnTop).toBe(false);
		expect(both.layout.columns[0]!.receptor.art.name).toBe('key.png');
	});

	test('one module can stand for the receptors of all columns', async () => {
		const { layout } = await reading(
			vModule({
				place: { anchorNote: 1 },
				image: { file: 'key.png', width: 25, height: 14, hu: 1 }
			})
		);
		for (const { receptor } of layout.columns) expect(receptor.art.name).toBe('key.png');
		expect(layout.backdrop).toBeNull();
	});

	test('a receptor under the hit line still counts if notes reach it', async () => {
		// Notes are 53 high, and this one starts 20 below the line, where the lower edge of notes is.
		const at = (dy: number) =>
			reading(
				vModule({
					place: { pivot: 1, dx: -37.5, dy, dyu: 1 },
					image: { file: 'key.png', width: 25, height: 5, hu: 1 }
				})
			);
		const near = await at(-26 / UNIT);
		expect(near.layout.columns[0]!.receptor.art.name).toBe('key.png');
		const far = await at(-40 / UNIT);
		expect(far.layout.columns[0]!.receptor.art.name).toBe('blank');
		expect(far.layout.backdrop).not.toBeNull();
	});

	test('a receptor that notes do not reach counts if a pressed one lies over it', async () => {
		const key = (dy: number, file: string, on: [number, number, number][] = []) =>
			vModule({
				...{ on, place: { pivot: 1, dx: -37.5, dy, dyu: 1, order: on.length } },
				image: { file, width: 25, height: 5, hu: 1 }
			});
		const pressed = (dy: number) => key(dy, 'key-down.png', [[7, 0, 1]]);
		const { layout } = await reading(key(-5, 'key.png'), pressed(-6));
		const [column] = layout.columns;
		expect(column!.receptor.art.name).toBe('key.png');
		expect(column!.receptor.bottom).toBeCloseTo(LINE + 10 * UNIT, 1);
		expect(column!.pressed.art.name).toBe('key-down.png');
		// Not if it is somewhere else, or above the line, where it is in the way of the notes.
		for (const modules of [
			[key(-20, 'key.png'), pressed(-5)],
			[key(15, 'key.png'), pressed(15)]
		]) {
			const other = await reading(...modules);
			expect(other.layout.columns[0]!.receptor.art.name).toBe('blank');
		}
	});

	test('receptors over the notes win over a picture that notes do not reach', async () => {
		const row = (file: string, layer: number, dy: number, height: number, pressed = false) =>
			[-37.5, -12.5, 12.5, 37.5].map((dx) =>
				vModule({
					...{ on: pressed ? [[7, 0, 1]] : [], place: { pivot: 1, layer, dx, dy, dyu: 1 } },
					image: { file, width: 25, height, hu: 1 }
				})
			);
		const { layout } = await reading(
			// Under the notes, with the light over it.
			...row('line.png', 2, -5, 2),
			...row('light.png', 2, 30, 40, true),
			...row('key.png', 3, 3, 12),
			...row('key-down.png', 3, 3, 12, true)
		);
		expect(layout.receptorsOnTop).toBe(true);
		expect(layout.light!.art.name).toBe('light.png');
		for (const { receptor, pressed } of layout.columns)
			expect([receptor.art.name, pressed.art.name]).toEqual(['key.png', 'key-down.png']);
	});

	test.each([2, 3])('keys on layer %d count where notes reach only some', async (layer) => {
		// The second and the fourth start below the notes.
		const keys = [-37.5, -12.5, 12.5, 37.5].flatMap((dx, i) =>
			['key.png', 'key-down.png'].map((file, order) =>
				vModule({
					...{ on: order === 1 ? [[7, 0, 1]] : [] },
					place: { pivot: 1, layer, dx, dy: i % 2 === 0 ? 2 : -5, dyu: 1, order },
					image: { file, width: 25, height: 5, hu: 1 }
				})
			)
		);
		const { layout } = await reading(...keys);
		expect(layout.receptorsOnTop).toBe(layer === 3);
		for (const [i, { receptor, pressed }] of layout.columns.entries()) {
			expect([receptor.art.name, pressed.art.name]).toEqual(['key.png', 'key-down.png']);
			expect(receptor.bottom).toBeCloseTo(LINE + (i % 2 === 0 ? 3 : 10) * UNIT, 1);
		}
	});

	test('the picture of a whole lane stays behind its receptor', async () => {
		const lane = vModule({
			place: { dx: -37.5, pivot: 7, dy: -30, dyu: 1 },
			image: { file: 'stage.png', width: 25, height: 400, hu: 1 }
		});
		const { layout } = await reading(
			lane,
			vModule({
				place: { dx: -37.5, order: 3 },
				image: { file: 'key.png', width: 25, height: 14, hu: 1 }
			})
		);
		expect(layout.columns[0]!.receptor.art.name).toBe('key.png');
		expect(behind(layout)).toHaveLength(1);
	});

	test('pressed pictures that are not over a column are reported', async () => {
		const { said } = await reading(
			vModule({
				...{ when: [[1, 0, 1]], on: [[7, 0, 1]] },
				place: { layer: 4, x: 100, y: 80, pivot: 2 },
				image: { file: 'none.png', height: 20 }
			})
		);
		expect(said).toContain('Other pictures of pressed keys');
		expect(said).not.toContain('Missing pictures');
	});

	test('keys that fade after they are let go are reported', async () => {
		const { why } = await reading(
			vModule({
				...{ when: [[1, 0, 1]], on: [[7, 0, 3]] },
				place: { alpha: 0, dx: -37.5 },
				image: { file: 'key.png', width: 25, height: 14, hu: 1 }
			})
		);
		expect(why('Fading keys')).toBeDefined();
	});

	test('all triggers of a module must fit', async () => {
		const flash = (on: [number, number, number][]) =>
			vModule({
				...{ type: 5002, on },
				place: { layer: 3, anchorNote: 1 },
				image: { file: 'flash-0.png', width: 9, height: 9, wu: 1, hu: 1 }
			});
		const best = await reading(
			flash([
				[15, 0, 1],
				[8, 0, 1]
			])
		);
		expect(best.layout.tap).not.toBeNull();
		for (const on of [
			[
				[15, 0, 1],
				[8, 0, 4]
			],
			[
				[15, 0, 1],
				[2, 2, 100]
			],
			[[8, 0, 1]]
		] as [number, number, number][][]) {
			const other = await reading(flash(on));
			expect(other.layout.tap).toBeNull();
			expect(other.said).toContain('Pictures for single moments');
		}
	});

	test('an alpha of 0 keeps notes and lights, and removes other pictures', async () => {
		const image = { file: 'light.png', width: 25, height: 14, hu: 1 };
		const { layout, said } = await reading(
			vModule({ place: { alpha: 0, dx: -37.5 }, image }),
			vModule({ place: { alpha: 0, layer: 1 }, image }),
			vModule({ place: { alpha: 0, layer: 4 }, type: 5001 }),
			vModule({ on: [[7, 0, 1]], place: { alpha: 0, layer: 3, dx: -37.5 }, image }),
			vModule({
				...{ type: 5002, on: [[15, 0, 1]] },
				place: { layer: 3, anchorNote: 1, alpha: 0 },
				image: { file: 'flash-0.png', width: 9, height: 9, wu: 1, hu: 1 }
			}),
			vModule({
				...{ usage: 1, type: 6, when: [[1, 0, 1]], place: { alpha: 0 } },
				notes: [{ file: 'head.png' }, { file: 'body.png' }, {}, {}, {}]
			})
		);
		expect(layout.columns[0]!.receptor.art.name).toBe('blank');
		expect(layout.backdrop).toBeNull();
		expect(layout.columns[0]!.head[0].frames[0].name).toBe('head.png');
		expect((await painted(layout.light!.art))(0.5, 0.5)).toEqual([255, 255, 255, 255]);
		expect((await painted(layout.tap!.frames[0]))(0.5, 0.5)).toEqual([...RED]);
		expect(said).not.toContain('Texts and videos');
	});

	test('hit lighting', async () => {
		const { layout } = await read();
		expect(layout.tap!.frames.map(({ name }) => name)).toEqual([
			'flash-0.png',
			'flash-1.png',
			'flash-2.png'
		]);
		expect(layout.tap!.ms).toBe(20);
		expect(layout.hold!.frames).toHaveLength(1);
		for (const { tapScale, holdScale } of layout.columns) {
			// 20 pixels wide.
			expect(tapScale).toBeCloseTo((9 * UNIT) / 20, 3);
			expect(holdScale).toBeCloseTo((9 * UNIT) / 20, 3);
		}
		expect(layout.glow.x).toBeCloseTo(0);
		expect(layout.hitY + layout.glow.y).toBeCloseTo(LINE, 2);
	});

	test('all frames of hit lighting get the box of the module', async () => {
		const files = { 'x1.png': png(20, 20, RED), 'x2.png': png(60, 30, BLUE) };
		const module = vModule({
			...{ type: 5002, on: [[15, 0, 1]], place: { layer: 3, anchorNote: 1 } },
			image: {
				...{ file: 'x1.png', filebase: 'x', filestart: 1, frames: 2, fps: 60 },
				...{ width: 9, height: 18, wu: 1, hu: 1 }
			}
		});
		const { layout } = await read({ modules: withNotes(module) }, files);
		expect(layout.tap!.frames.map(({ width, height }) => [width, height])).toEqual([
			[20, 40],
			[20, 40]
		]);
	});

	test('hit lighting of columns with pictures of other sizes keeps its size', async () => {
		const files = { 'x1.png': png(20, 20, RED), 'x2.png': png(60, 30, BLUE) };
		const hit = (file: string, column: number) =>
			vModule({
				...{ on: [[15, 0, 1]], when: [[1, 0, column]], place: { layer: 3, anchorNote: 1 } },
				image: { file, width: 9, height: 9, wu: 1, hu: 1 }
			});
		const modules = withNotes(hit('x1.png', 1), hit('x2.png', 2));
		const { layout, said } = await read({ modules }, files);
		expect(layout.tap!.frames[0].name).toBe('x1.png');
		// The scale is for the picture that all columns get.
		expect(layout.columns[1]!.tapScale).toBeCloseTo((9 * UNIT) / 20, 3);
		expect(said).toContain('Hit lighting');
	});

	test('pictures of hits stay small enough to draw, whatever the skin says', async () => {
		const image = { file: 'key.png', width: 0.001, height: 90000, wu: 1, hu: 1 };
		const place = { layer: 3, anchorNote: 1 };
		const modules = withNotes(vModule({ on: [[15, 0, 1]], place, image }));
		const { layout } = await read({ modules });
		for (const { width, height } of layout.tap!.frames) {
			expect(width).toBeGreaterThanOrEqual(1);
			expect(height).toBeLessThanOrEqual(8192);
		}
	});

	test('judgements, of which the first has the size for all', async () => {
		const { skin, layout } = await read();
		expect([...skin.judgements].map(([rank, { strip }]) => [rank, strip.frames[0].name])).toEqual([
			['marvellous', 'judge-0.png'],
			['perfect', 'judge-0.png'],
			['great', 'judge-1.png'],
			['good', 'judge-2.png'],
			['okay', 'judge-2.png'],
			['miss', 'judge-3.png']
		]);
		for (const { height } of skin.judgements.values()) expect(height).toBeCloseTo(60 * K, 2);
		expect(layout.judgementY).toBeCloseTo(768 - 740 * K, 2);
	});

	test('of several judgements the first counts', async () => {
		const [first, second] = ['judge-0.png', 'judge-1.png'].map((file) =>
			vModule({ type: 4800, items: [{ file }] })
		) as [Field, Field];
		const { skin, said } = await reading(first, second);
		expect(skin.judgements.get('perfect')!.strip.frames[0].name).toBe('judge-0.png');
		expect(said).toContain('Other judgements');
	});

	test('digits of combo, score and accuracy', async () => {
		const { skin, layout, said } = await read();
		const names = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'dot', 'percent'];
		const both = [skin.combo, skin.score] as [Digits, Digits];
		for (const { glyphs, overlap } of both) {
			expect([...glyphs.keys()].sort()).toEqual([...names].sort());
			expect(glyphs.get('0')!.height).toBeCloseTo(0.04 * 768, 2);
			expect(overlap).toBeCloseTo(-3 * K, 2);
		}
		expect(skin.score!.glyphs.get('dot')!.art.name).toBe('num-10.png');
		expect(skin.score!.glyphs.get('percent')!.art.name).toBe('num-11.png');
		expect(layout.comboY).toBeCloseTo(768 - 640 * K, 2);
		expect(said).toContain('Places of score and accuracy');
	});

	test('the bar line and the picture at the hit line', async () => {
		const { layout, said } = await read();
		expect(layout.barLine).toEqual([255, 255, 255, 255]);
		expect(said).toContain('Bar line');
		expect(layout.hint!.height).toBeCloseTo(UNIT, 2);
		expect(layout.hitY + layout.hint!.y).toBeCloseTo(LINE, 2);
		expect((await reading()).layout.barLine![3]).toBe(0);
	});

	test('pictures behind and beside the stage, by layer and order', async () => {
		const fill = (color: string, layer: number, order: number, width = 100) =>
			vModule({
				...{ type: 5004, place: { layer, order, y: 50 } },
				image: { color, width, height: layer === 2 ? 1000 : 100 }
			});
		const { layout, said } = await reading(
			fill('#0000ff', 2, 9),
			fill('#00ff00', 1, 5),
			fill('#ff0000', 1, -5)
		);
		const at = await painted(layout.backdrop!.art, 100, 100);
		expect(at(0.5, 0.5)).toEqual([...BLUE]);
		expect((await painted(layout.left!.art, 10, 10))(0.5, 0.5)).toEqual([...GREEN]);
		expect(layout.left!.width).toBeCloseTo((SCREEN_WIDTH - stageWidth(layout)) / 2, 1);
		expect(said).not.toContain('Pictures in front of the notes');
		expect((await reading(fill('#0000ff', 4, 0))).said).toContain('Pictures in front of the notes');
	});

	test('pictures on the screen behind a tilted track are left out', async () => {
		const modules = withNotes(
			vModule({ place: { layer: 1, y: 50 }, image: { file: 'none.png', width: 100 } })
		);
		const { layout, said } = await read({ modules, stage: { angle: 42, use3d: 1 } });
		expect(layout.backdrop).toBeNull();
		expect(layout.left).toBeNull();
		expect(said).toContain('Pictures behind the tilted stage');
		expect(said).not.toContain('Missing pictures');
	});

	test.each<[string, Parameters<typeof vModule>[0]]>([
		['Texts and videos', { type: 5001 }],
		['Texts and videos', { type: 5005 }],
		['Health bar', { usage: 4, type: 4900 }],
		['Progress, buttons and other parts of the screen', { usage: 2 }],
		['Light at the end of holds', { on: [[15, 0, 4]] }],
		['Pictures that glow', { image: { file: 'line.png', width: 100, height: 9, blend: 1 } }],
		['Motion', { image: { file: 'line.png' }, more: [write.message(20, [write.int(1, 1)])] }],
		['Motion', { type: 5002, image: { file: 'flash-0.png', filebase: 'flash-', frames: 3 } }],
		['Other parts of the layout', { type: 4900, name: 'gauge' }],
		['Other numbers', { type: 5003, number: { file: 'num-0.png', text: '{maxcombo}' } }],
		['Judgements', { type: 4800, items: [{ file: 'judge-0.png' }] }],
		[
			'Turned or see-through digits',
			{
				...{ type: 5003, place: { alpha: 50 } },
				number: { file: 'num-0.png', filebase: 'num-', text: '{combo}' }
			}
		],
		// Wider than a column.
		['Receptors', { place: { dx: -37.5 }, image: { file: 'key.png', width: 30, height: 9 } }],
		['Missing pictures', { image: { file: 'none.png' } }],
		[
			'Missing pictures',
			{ type: 5002, on: [[15, 0, 1]], image: { filebase: 'none-', frames: 9, file: 'none-0.png' } }
		]
	])('%s: %j is reported with the key count', async (what, module) => {
		const { items } = await reading(vModule(module));
		expect(items.filter((item) => item.what === what)).toEqual([
			{ level: expect.any(String), what, why: expect.stringMatching(/\.$/), chart: 4 }
		]);
	});

	test('touch areas and variables are nothing to report', async () => {
		const modules = [1, 2, 3, 4].flatMap((n) => [
			vNote(n, { file: 'note.png' }),
			vModule({ usage: 1, type: 6, when: [[1, 0, n]], notes: [{ file: 'head.png' }] })
		]);
		const { items } = await read({
			modules: [
				...modules,
				vModule({ usage: 10, type: 4500, image: { filestart: 1 } }),
				vModule({ usage: 98, type: 4700, name: 'Size', value: { valF: 1 } })
			]
		});
		expect(items.filter(({ what }) => !what.startsWith('Other images'))).toEqual([]);
	});

	test('what the skin leaves to the game is reported', async () => {
		const { why } = await read({ modules: withNotes(), disabled: [1, 2, 3, 5, 11, 12, 13] });
		expect(why('Parts that Malody draws')).toContain('(judgements, combo)');
		const accuracy = await read({ modules: withNotes(), disabled: [3, 4, 8, 11, 12, 13] });
		expect(accuracy.why('Parts that Malody draws')).toContain('(accuracy)');
		// It has pictures of its own for all of them.
		expect((await read({ disabled: [] })).said).not.toContain('Parts that Malody draws');
	});
});

describe('the script', () => {
	const box = (name: string, place = {}, image = {}) =>
		vModule({
			...{ name, place: { layer: 1, pivot: 6, dx: 10, dxu: 1, dy: 20, dyu: 1, ...place } },
			image: { file: 'stage.png', width: 100, height: 50, wu: 1, hu: 1, ...image }
		});

	test('sizes and places replace those of the file', async () => {
		const { layout, why } = await scripted(
			`m = Module:Find("a") m.Width = 300 m.Height = m.Height * 2 m.X = -40 m.Y = m.Y + 5`,
			box('a')
		);
		expect(behind(layout)).toEqual([[920, 25, 300, 100]]);
		expect(why('Script')).toContain('4');
	});

	test('they count in units, whatever the file has', async () => {
		const { layout } = await scripted(
			`m = Module:Find("a") m.Width = m.Width / 2 m.Y = 54`,
			box('a', { dy: 10, dyu: 0 }, { width: 10, wu: 0 })
		);
		expect(behind(layout)).toEqual([[970, 54, 96, 50]]);
	});

	test('alpha hides and shows', async () => {
		const { layout } = await scripted(
			`Module:Find("a").Alpha = 0 Module:Find("b").Alpha = 100`,
			box('a'),
			box('b', { alpha: 0, dx: 30 })
		);
		expect(behind(layout)).toEqual([[990, 20, 100, 50]]);
	});

	test('a width of 0 shows nothing', async () => {
		const { layout } = await scripted(`Module:Find("a").Width = 0`, box('a'));
		expect(layout.backdrop).toBeNull();
	});

	test('unknown values keep those of the file', async () => {
		const { layout, why } = await scripted(
			`m = Module:Find("a") m.Width = Game:AudioLength() m.X = 1 / 0 m.Y = "5" m.Height = 80`,
			box('a')
		);
		expect(behind(layout)).toEqual([[970, 20, 100, 80]]);
		expect(why('Script')).toContain('1');
	});

	test('the screen, the angle and the scale are known', async () => {
		const modules = withNotes(box('a'));
		const code = `function Init() m = Module:Find("a")
			m.Width = Game:Width() / 10 m.Height = Game:FieldMeta("Angle") m.X = Game:FieldMeta("Scale") * 100 end`;
		const { layout } = await read(
			{ modules, script: 'skin.lua', stage: { angle: 42 } },
			{ 'skin.lua': code }
		);
		expect(behind(layout)).toEqual([[1010, 20, 192, 42]]);
	});

	test('of several modules with a name the last active one is found', async () => {
		const image = { file: 'stage.png', width: 10, height: 10, wu: 1, hu: 1 };
		const place = { layer: 1, pivot: 6 };
		const { layout } = await scripted(
			`Module:Find("a").Width = 99 Module:Find("none").Width = 5`,
			vModule({ name: 'a', place, image }),
			vModule({ name: 'a', place, image }),
			vModule({ name: 'a', place, image, when: [[6, 0, 3]] }),
			vModule({ name: 'a', place, image, disabled: true })
		);
		expect(behind(layout).map(([, , width]) => width)).toEqual([10, 99]);
	});

	test('a copy of a module does not change the first', async () => {
		const { layout } = await scripted(
			`c = Module:Clone(Module:Find("a"), "b") c.Width = 5 Module:Find("b").Height = 5`,
			box('a')
		);
		expect(behind(layout)).toEqual([[970, 20, 100, 50]]);
	});

	test('variables of the file', async () => {
		const variable = (type: number, name: string, value: object) =>
			vModule({ usage: 98, type, name, value });
		const { layout } = await scripted(
			`m = Module:Find("a") m.Width = Module:GetNumber("size") + Module:GetNumber("none")
			if Module:GetBool("tall") and not Module:GetBool("none") then m.Height = 77 end
			if Module:GetString("text") == "yes" and Module:GetString("none") == "" then m.X = 7 end`,
			box('a'),
			variable(4700, 'size', { valF: 60 }),
			variable(4702, 'tall', { valB: 1 }),
			variable(4701, 'text', { valS: 'yes' })
		);
		expect(behind(layout)).toEqual([[967, 20, 60, 77]]);
	});

	test.each([
		['broken', 'm = Module:Find("a") m.Width = = 5'],
		['endless', 'm = Module:Find("a") m.Width = 5 for i = 1, 1e12 do m.Width = i end']
	])('a %s script is reported, and nothing of it is used', async (_, code) => {
		const { layout, why } = await scripted(code, box('a'));
		expect(behind(layout)).toEqual([[970, 20, 100, 50]]);
		expect(why('Script')).toMatch(/could not/);
	});

	test('a script that is missing is reported', async () => {
		const { said } = await read({ script: 'gone.lua' });
		expect(said).toContain('Script');
		expect((await read()).said).not.toContain('Script');
	});
});

async function open(file: Blob, name = 'skin.msp') {
	const session = new Session(new Converter(), new NodePainter());
	return [session, await session.open([{ path: name, file }])] as const;
}

describe('finding', () => {
	const files: Files = { ...vPictures, 'info.asm': vAsm() };

	test('a skin with its name, author and key count', async () => {
		const [session, { skins, skipped }] = await open(await malodyVSkin({ script: '' }));
		expect(skipped).toEqual([]);
		expect(skins).toHaveLength(1);
		expect(skins[0]).toMatchObject({ game: 'malody', name: 'Sample V', author: 'Watari' });
		const { id, name, author, layouts } = skins[0]!;
		expect(layouts.map(({ keys }) => keys)).toEqual([4]);
		for (const target of ['osu', 'quaver', 'etterna'] as const) {
			const { file, report } = await session.convertSkin({
				...{ skin: id, target, name, author, layouts, rhythm: 0 }
			});
			expect(report.filter(({ what }) => what === 'Missing pictures')).toEqual([]);
			const [, again] = await open(file, 'x.zip');
			expect(again.skins.map(({ game }) => game)).toEqual([target]);
		}
	});

	test.each([1, 4, 7, 10])('%dK', async (keys) => {
		const [, { skins }] = await open(await malodyVSkin({ keys }));
		expect(skins[0]!.layouts.map((layout) => layout.keys)).toEqual([keys]);
	});

	test('one folder down, whatever the case and the names of the pictures', async () => {
		const moved = Object.fromEntries(
			Object.entries(files).map(([path, data]) => [`Skin/${path.toUpperCase()}`, data])
		);
		const [session, { skins }] = await open(await zip(moved));
		expect(skins).toHaveLength(1);
		expect(skins[0]!.folder).toBe('Skin');
		const look = await session.look(skins[0]!.id, 4, 0);
		expect(look.columns[0]!.note.image).not.toBeNull();
	});

	test('pictures that look like those of osu! do not hide it', async () => {
		const [, { skins }] = await open(await zip({ 'mania-note1.png': png(8, 8, RED), ...files }));
		expect(skins.map(({ game }) => game)).toEqual(['malody']);
	});

	test('scripts of version 4 win over it', async () => {
		const [, { skins }] = await open(await zip({ ...files, ...malodySkin }));
		expect(skins.map(({ name }) => name)).toEqual(['Sample']);
	});

	test('the key count from info.json', async () => {
		const asm = vAsm({ stage: { keys: 0 }, modules: withNotes() });
		const [skin] = await result({ ...files, 'info.asm': asm, 'info.json': '{"key":4}' });
		expect((skin as Skin).layouts[0]!.keys).toBe(4);
		const [without] = await result({ ...files, 'info.asm': asm, 'info.json': '{"key":"4",}' });
		expect(without).toContain('how many keys');
	});

	test('missing and Chinese pictures', async () => {
		const modules = [
			vNote(1, { file: 'none.png' }),
			vModule({ place: { layer: 1 }, image: { file: '背景.PNG' } })
		];
		const { layout, said, why } = await read({ modules }, { '背景.png': png(10, 10, RED) });
		expect(layout.columns[0]!.note[0].frames[0].shape).toBe('bar');
		expect(said).toEqual(expect.arrayContaining(['Missing pictures', 'Notes']));
		expect(why('Missing pictures')).toContain('(none.png)');
		expect(layout.backdrop!.art.parts!.layers[0]!.art.name).toBe('背景.png');
	});
});

describe('refused with a reason', () => {
	const asm = vAsm();
	test.each<[string, Uint8Array<ArrayBuffer>, string]>([
		['a damaged file', asm.slice(0, asm.length - 3), 'damaged'],
		['no protobuf', new TextEncoder().encode('no protobuf at all'), 'damaged'],
		['an empty file', new Uint8Array(), 'how many keys'],
		['another mode', vAsm({ meta: [write.int(5, 7)] }), 'another mode'],
		['Ring', vAsm({ meta: [write.message(8, [])] }), 'another mode'],
		['Taiko', vAsm({ meta: [write.message(9, [])] }), 'another mode'],
		['no notes', vAsm({ modules: [] }), 'drawn by a script'],
		['no keys', vAsm({ stage: { keys: 0 }, modules: withNotes() }), 'how many keys'],
		['11 keys', vAsm({ keys: 11 }), '1K to 10K'],
		['a negative number of keys', vAsm({ stage: { keys: -4 } }), '1K to 10K'],
		['columns without a width', vAsm({ stage: { scale: 1e-6 } }), 'size'],
		['too many modules', vAsm({ modules: Array(6001).fill(vModule({})) }), 'too many']
	])('%s', async (_, asm, reason) => {
		const [skin] = await result({ ...vPictures, 'info.asm': asm });
		expect(skin).toContain(reason);
		const [, { skins, skipped }] = await open(await zip({ 'info.asm': asm }));
		expect(skins).toEqual([]);
		expect(skipped).toEqual([{ name: 'skin.msp', reason: expect.stringContaining(reason) }]);
	});
});

describe('hostile files', () => {
	test('names that point out of the skin reach nothing', async () => {
		const outside = {
			'secret.png': png(4, 4, RED),
			'secret.lua': 'function Init() Module:Find("a").Width = 5 end'
		};
		const modules = withNotes(
			vModule({ name: 'a', place: { layer: 1 }, image: { file: '../secret.png' } })
		);
		const inside = { ...vPictures, 'info.asm': vAsm({ modules, script: '../secret.lua' }) };
		const [session, { skins }] = await open(
			await zip({
				...outside,
				...Object.fromEntries(Object.entries(inside).map(([path, data]) => [`Skin/${path}`, data]))
			})
		);
		const { id, name, author, layouts } = skins[0]!;
		const { report } = await session.convertSkin({
			...{ skin: id, target: 'osu', name, author, layouts, rhythm: 0 }
		});
		expect(report.find(({ what }) => what === 'Missing pictures')?.why).toContain('../secret.png');
		expect(report.find(({ what }) => what === 'Script')?.why).toContain('does not have it');
	});

	const ten = Array.from({ length: 10 }, (_, i) => vNote(i + 1, { file: 'note.png' }));

	test.each([
		['with different names', (i: number) => `x${i}-`],
		['with one name', () => 'x-']
	])('thousands of animations without pictures, %s, cost little', async (_, base) => {
		let lookups = 0;
		class Counted extends Folder {
			override has(path: string) {
				lookups++;
				return super.has(path);
			}
			override art(path: string) {
				lookups++;
				return super.art(path);
			}
		}
		// As few fields as possible, for as many modules as possible.
		const modules = Array.from({ length: 5900 }, (_, i) =>
			write.message(3, [
				write.int(2, 5002),
				// Any kind of hit.
				write.message(5, [write.int(1, 15), write.int(2, 2)]),
				write.message(6, [write.int(7, 3), write.int(15, 1)]),
				write.message(7, [write.int(3, 1e9), write.text(11, base(i))])
			])
		);
		const asm = new Blob([vAsm({ keys: 10, modules: [...ten, ...modules] })]);
		const report = new Report();
		const source = { path: 'info.asm', size: asm.size, read: async () => asm };
		expect(await readMalodyV(new Counted([source], '', report), report)).toBeTypeOf('object');
		expect(lookups).toBeLessThan(25_000);
		expect(report.items.length).toBeLessThan(20);
		const missing = report.items.find(({ what }) => what === 'Missing pictures');
		expect(missing?.why).toContain('note.png');
	});

	test('a name of a megabyte is not looked up in full for every frame', async () => {
		let longest = 0;
		class Measured extends Folder {
			override has(path: string) {
				longest = Math.max(longest, path.length);
				return super.has(path);
			}
		}
		const image = { filebase: 'x/'.repeat(500_000), frames: 240 };
		const module = vModule({ type: 5002, on: [[15, 0, 1]], place: { anchorNote: 1 }, image });
		const asm = new Blob([vAsm({ modules: withNotes(module) })]);
		const report = new Report();
		const source = { path: 'info.asm', size: asm.size, read: async () => asm };
		expect(await readMalodyV(new Measured([source], '', report), report)).toBeTypeOf('object');
		expect(longest).toBeLessThan(1100);
		expect(report.items.map(({ what }) => what)).toContain('Missing pictures');
	});

	test('thousands of pictures in every column do not all get into the stage', async () => {
		const place = { layer: 4, anchorNote: 1 };
		const module = vModule({ place, image: { file: 'key.png' } });
		const many = Array<Field>(3000).fill(module);
		const { layout, why } = await read({ keys: 10, modules: [...ten, ...many] });
		expect(layout.backdrop!.art.parts!.layers).toHaveLength(1000);
		expect(why('Other pictures of the stage')).toContain('1000');
	});

	test('a billion frames are cut', async () => {
		const module = vModule({
			...{ type: 5002, on: [[15, 0, 1]], place: { layer: 3, anchorNote: 1 } },
			image: { file: 'f0.png', filebase: 'f', frames: 1e9, fps: 60, width: 9, wu: 1 }
		});
		const files = Object.fromEntries(
			Array.from({ length: MOST_FRAMES + 5 }, (_, i) => [`f${i}.png`, png(2, 2, RED)])
		);
		const { layout } = await read({ modules: withNotes(module) }, files);
		expect(layout.tap!.frames).toHaveLength(MOST_FRAMES);
	});
});

/** What the writer makes of the sample after a change, and what the reader makes of that. */
async function written(
	change: (layout: Layout, skin: Skin) => void = () => {},
	rhythm = 0,
	keys = 4
) {
	const { skin, layout: before } = await read({ keys });
	// It is from another game now.
	skin.game = 'quaver';
	change(before, skin);
	const report = new Report();
	const out = new Output(new NodePainter(), report);
	await writeMalodyV(skin, before, 'Name', 'Me', rhythm, out);
	const files: Files = {};
	for (const [path, data] of out.files)
		files[path] = typeof data === 'string' ? data : new Uint8Array(await data.arrayBuffer());
	const [back, items] = await result(files);
	if (typeof back === 'string') throw new Error(back);
	const asm = files['info.asm'] as Uint8Array;
	return {
		...{ files, before, back, asm, layout: back.layouts[0] as Layout, lost: items },
		file: parseSkinFile(asm),
		items: report.items,
		why: (what: string) => report.items.find((item) => item.what === what)?.why
	};
}

const stageOf = (asm: Uint8Array) => new Message(asm).message(1).message(7);

describe('writing', () => {
	/** Converts a skin and opens every `.msp` of the result. */
	async function convert(
		skin: Files | Blob,
		name: string,
		change: (info: SkinInfo) => Partial<SkinRequest> = () => ({})
	) {
		const file = skin instanceof Blob ? skin : await zip(skin);
		const [session, { skins }] = await open(file, name);
		const info = skins[0]!;
		const made = await session.convertSkin({
			...{ skin: info.id, target: 'malody', malody: 'V', name: info.name, author: info.author },
			...{ layouts: info.layouts, rhythm: 0 },
			...change(info)
		});
		return { session, info, ...made };
	}

	const only = (chosen: number | number[], tuning: Partial<Tuning> = {}) => {
		return ({ layouts }: SkinInfo) => ({
			layouts: layouts
				.filter(({ keys }) => [chosen].flat().includes(keys))
				.map((layout) => ({ ...layout, tuning: { ...layout.tuning, ...tuning } }))
		});
	};

	const measures = (look: Look) => {
		const [column] = look.columns;
		return {
			...{ ...look.tuning, width: look.width, digit: look.combo!.digits[0]!.height },
			...{ note: column!.note.height, head: column!.head.height, tail: column!.tail!.height },
			...{ key: column!.receptor.height, keyBottom: column!.receptor.bottom },
			...{ down: column!.pressed.height, downBottom: column!.pressed.bottom },
			...{ light: look.light!.height, lightBottom: look.light!.bottom },
			...{ judgement: look.judgement!.height, left: look.left!.width, right: look.right!.width }
		};
	};

	test('osu! there and back keeps every place and size', async () => {
		const files = {
			...osuSkin,
			'skin.ini': osuIni(
				'[Mania]\nKeys: 4\nColumnStart: 302\nHitPosition: 437\nWidthForNoteHeightScale: 30\n'
			),
			...Object.fromEntries(
				['note1', 'note2', 'note1T', 'note2T'].map((name) => [
					`mania-${name}.png`,
					png(100, 40, GREY)
				])
			)
		};
		// 30 wide in osu!, so that the slider brings columns and notes to 100.
		const tuning = { hitY: 700, columnWidth: 100, judgementY: 300, comboY: 200 };
		const { session, info, file, fileName } = await convert(files, 'a.osk', only(4, tuning));
		expect(fileName).toBe('Sample skin 4K.msp');
		const { sources } = await listArchive(fileName, file);
		const asm = await sources.find(({ path }) => path === 'info.asm')!.read();
		const stage = stageOf(new Uint8Array(await asm.arrayBuffer()));
		expect(stage.float(5)).toBeCloseTo(400 / (1680 * K), 5);
		expect(stage.int(8)).toBe(210);
		const { modules } = parseSkinFile(new Uint8Array(await asm.arrayBuffer()));
		expect(modules.find(({ type }) => type === 7)!.pictures[0]!.height).toBeCloseTo(1.12, 5);
		// osu! draws white lines if a skin says nothing.
		expect(modules.some(({ usage }) => usage === 9)).toBe(true);

		const [again, opened] = await open(file, fileName);
		expect(opened.skins[0]).toMatchObject({
			game: 'malody',
			name: 'Sample skin',
			author: 'Watari'
		});
		// The same sliders on the way to another game show what went into the skin.
		const same = await session.convertSkin({
			...{ skin: info.id, target: 'malody', name: 'x', author: 'x', rhythm: 0 },
			...only(4, tuning)(info)
		});
		const [old, before] = await open(same.file, 'x.msz');
		const a = measures(await old.look(before.skins[0]!.id, 4, 0));
		const b = measures(await again.look(opened.skins[0]!.id, 4, 0));
		expect(a).toMatchObject({ hitY: 700, columnWidth: 100, note: 40 });
		for (const key of Object.keys(a) as (keyof typeof a)[])
			expect(Math.abs(a[key] - b[key]), `${key}: ${a[key]} and ${b[key]}`).toBeLessThan(1);
	});

	test.each([
		[10, 160, 143.36],
		[4, 24, 29.87]
	])('%d columns of %d become %d wide', async (keys, columnWidth, width) => {
		const skin = await zip({
			...osuSkin,
			'skin.ini': osuIni(`[Mania]\nKeys: ${keys}\nHitPosition: 470\n`)
		});
		const { file, fileName, report } = await convert(skin, 'a.osk', only(keys, { columnWidth }));
		const [, { skins }] = await open(file, fileName);
		expect(skins[0]!.layouts[0]!.tuning.columnWidth).toBeCloseTo(width, 2);
		expect(skins[0]!.layouts[0]!.tuning.hitY).toBeCloseTo(752, 0);
		expect(report).toContainEqual({
			level: 'approximated',
			what: 'Stage width',
			why: expect.stringContaining(`${Math.round(width)} wide`),
			chart: keys
		});
	});

	test('a layout that the format can hold changes nothing', async () => {
		const { before, layout, back, items } = await written();
		expect(items.filter(({ level }) => level === 'approximated')).toEqual([]);
		expect(layout.hitY).toBeCloseTo(before.hitY, 1);
		expect(layout.comboY).toBeCloseTo(before.comboY, 1);
		expect(layout.judgementY).toBeCloseTo(before.judgementY, 1);
		expect(layout.hint!.height).toBeCloseTo(before.hint!.height, 1);
		expect(layout.hint!.y).toBeCloseTo(before.hint!.y, 1);
		expect(layout.barLine).toEqual([255, 255, 255, 255]);
		expect(layout.light!.height).toBeCloseTo(before.light!.height, 1);
		expect(layout.light!.bottom).toBeCloseTo(before.light!.bottom, 0);
		expect(layout.glow.y).toBeCloseTo(before.glow.y, 1);
		for (const [i, { width, receptor, pressed, tail, light }] of layout.columns.entries()) {
			const own = before.columns[i]!;
			expect(width).toBeCloseTo(own.width, 2);
			for (const [a, b] of [
				[receptor, own.receptor],
				[pressed, own.pressed]
			] as const) {
				expect(a.height).toBeCloseTo(b.height, 1);
				expect(a.bottom).toBeCloseTo(b.bottom, 0);
			}
			expect(tail).not.toBeNull();
			expect(light).not.toBeNull();
		}
		for (const kind of ['tap', 'hold'] as const) {
			const size = ({ columns, [kind]: strip }: Layout) =>
				strip!.frames[0].width * columns[0]![kind === 'tap' ? 'tapScale' : 'holdScale'];
			expect(layout[kind]!.frames).toHaveLength(before[kind]!.frames.length);
			expect(layout[kind]!.ms).toBeCloseTo(before[kind]!.ms, 1);
			expect(size(layout)).toBeCloseTo(size(before), 0);
		}
		expect(back.judgements.size).toBe(6);
		expect([...back.score!.glyphs.keys()].sort()).toEqual(
			[...'0123456789', 'dot', 'percent'].sort()
		);
		expect(back.combo!.overlap).toBeCloseTo(-3 * K, 3);
	});

	test('columns of one width without gaps, in the middle, with notes that fall', async () => {
		const { layout, before, why, items } = await written((layout) => {
			layout.columns.forEach((column, i) => {
				column.width = i % 2 === 0 ? 120 : 80;
				column.gap = 6;
			});
			layout.centre = -150;
			layout.scroll = 'up';
			layout.flipNotes = true;
		});
		for (const { width, gap } of layout.columns) {
			expect(width).toBeCloseTo(100, 2);
			expect(gap).toBe(0);
		}
		expect(layout).toMatchObject({ centre: 0, scroll: 'down' });
		expect(layout.hitY).toBeCloseTo(before.hitY, 0);
		// Notes are the way up they have when they fall.
		const note = await painted(layout.columns[0]!.note[0].frames[0]);
		expect([note(0.5, 0.05), note(0.5, 0.95)]).toEqual([[...RED], [...BLUE]]);
		for (const what of [
			'Column widths',
			'Gaps between columns',
			'Stage position',
			'Notes that go up'
		])
			expect(items).toContainEqual({
				level: 'approximated',
				what,
				why: expect.stringMatching(/Malody V/),
				chart: 4
			});
		expect(why('Column widths')).toContain('100');
	});

	/** Notes of a colour, that many units high. */
	const notesOf = (heights: { note: number; tail?: number }) => (layout: Layout) => {
		for (const column of layout.columns) {
			const art = (name: string, height: number): Art => {
				return { ...drawn(name, 'fill', RED, 100, height), density: 1 };
			};
			layout.noteBase = 100;
			column.note = [{ frames: [art('note', heights.note)], ms: 60 }];
			column.head = column.note;
			column.tail = art('tail', heights.tail ?? heights.note);
		}
	};
	/** Where a picture of a note starts and ends that others are as high as, in units. */
	async function solid(art: Art, high: number) {
		const at = await painted(art);
		const rows = Array.from({ length: 200 }, (_, i) => at(0.5, (i + 0.5) / 200)[3] === 255);
		return [rows.indexOf(true), rows.lastIndexOf(true) + 1].map((row) => (row * high) / 200);
	}

	test('ends that are lower than notes get empty space above', async () => {
		const { layout, before, file, why } = await written(notesOf({ note: 80, tail: 30 }));
		const heights = file.modules.flatMap(({ type, pictures }) =>
			type === 7 || type === 6 ? pictures.flatMap(({ height }) => height ?? []) : []
		);
		// A note, a head and an end in each column.
		expect(heights).toHaveLength(12);
		expect(new Set(heights).size).toBe(1);
		expect(layout.hitY).toBeCloseTo(before.hitY, 0);
		const [from, to] = await solid(layout.columns[0]!.tail!, 80);
		// Within a pixel.
		expect(Math.abs(from! - 50)).toBeLessThan(1);
		expect(to).toBe(80);
		expect(why('Heights of notes and ends')).toContain('empty space');
		expect(why('Heights of notes and ends')).toContain('start and end in the middle');
	});

	test('heads that end below the middle, where bodies start, are reported', async () => {
		const gap = 'gap before the body';
		const heads = (note: number, head: number) =>
			written((layout) => {
				notesOf({ note })(layout);
				const art = { ...drawn('head', 'fill', RED, 100, head), density: 1 };
				layout.columns[2]!.head = [{ frames: [art], ms: 60 }];
			});
		expect((await heads(80, 30)).why('Heights of notes and ends')).toContain(gap);
		expect((await heads(80, 60)).why('Heights of notes and ends')).not.toContain(gap);
		// All are 10 high, and the format wants 26.7.
		const low = await heads(10, 10);
		expect(low.why('Heights of notes and ends')).toBeUndefined();
		expect(low.why('Low notes')).toContain(gap);
		// It is said once.
		const both = await heads(20, 5);
		expect(both.why('Heights of notes and ends')).not.toContain(gap);
		expect(both.why('Low notes')).toContain(gap);
	});

	test('ends that stop below the middle, where bodies end, are reported', async () => {
		const longer = 'let the body show above them, which makes holds look longer';
		const ends = (note: number, tail: number | null, colour: Colour = RED) =>
			written((layout) => {
				notesOf({ note })(layout);
				const art = tail && { ...drawn('tail', 'fill', colour, 100, tail), density: 1 };
				for (const column of layout.columns) column.tail = art || null;
			});
		expect((await ends(80, 30)).why('Heights of notes and ends')).toMatch(
			new RegExp(`in the middle of that height, so ends lower than half of it ${longer}\\.$`)
		);
		// Some skins of osu! have an empty picture one pixel high.
		expect((await ends(80, 1, CLEAR)).why('Heights of notes and ends')).toContain(longer);
		expect((await ends(80, 60)).why('Heights of notes and ends')).not.toContain(longer);
		expect((await ends(80, 80)).why('Heights of notes and ends')).toBeUndefined();
		// All are 10 high, and the format wants 26.7.
		const low = await ends(10, 10);
		expect(low.why('Heights of notes and ends')).toBeUndefined();
		expect(low.why('Low notes')).toMatch(
			new RegExp(`gap before the body, and ends lower than half of it ${longer}\\.$`)
		);
		// Without ends there is a line of its own.
		const none = await ends(10, null);
		expect(none.why('Low notes')).not.toContain(longer);
		expect(none.why('Ends of holds')).toContain('half a note further');
	});

	test('notes that are too low or too high for the format', async () => {
		// Half of 150 and three times it, at half the size.
		const [least, most] = [37.5 * K, 225 * K];
		const low = await written(notesOf({ note: 10 }));
		expect(low.file.modules.find(({ type }) => type === 7)!.pictures[0]!.height).toBe(0.5);
		expect(low.layout.hitY).toBeCloseTo(low.before.hitY, 0);
		const [from, to] = await solid(low.layout.columns[0]!.note[0].frames[0], least);
		expect(Math.abs(to! - from! - 10)).toBeLessThan(1);
		expect(to).toBeCloseTo(least);
		expect(low.why('Low notes')).toContain('empty space');

		const high = await written((layout) => {
			notesOf({ note: 300 })(layout);
			// The upper half is red and the lower one blue.
			const half = { width: 100, height: 150, x: 0 };
			const [red, blue] = [RED, BLUE].map((colour) => drawn('half', 'fill', colour, 100, 150));
			const layers = [
				{ ...half, art: red!, y: 0 },
				{ ...half, art: blue!, y: 150 }
			];
			const parts = { width: 100, height: 300, layers };
			const art = { name: 'high', width: 100, height: 300, density: 1, parts };
			layout.columns[0]!.note = [{ frames: [art], ms: 60 }];
		});
		expect(high.file.modules.find(({ type }) => type === 7)!.pictures[0]!.height).toBe(3);
		expect(high.layout.hitY).toBeCloseTo(high.before.hitY, 0);
		// 150 of the 160 that are left are blue.
		const seen = await painted(high.layout.columns[0]!.note[0].frames[0]);
		expect(seen(0.5, 5 / most)).toEqual([...RED]);
		expect(seen(0.5, 15 / most)).toEqual([...BLUE]);
		expect(high.why('High notes')).toContain('cut off');
	});

	test('a hit line that is too high for the format takes the keys along', async () => {
		const { layout, before, why, asm } = await written((layout) => {
			for (const column of layout.columns) column.width = 30;
			layout.hitY = 400;
			for (const { receptor, pressed } of layout.columns) receptor.bottom = pressed.bottom = 410;
		});
		expect(stageOf(asm).int(8)).toBe(1500);
		expect(layout.hitY).toBeGreaterThan(before.hitY + 100);
		const { receptor } = layout.columns[0]!;
		expect(receptor.bottom - layout.hitY).toBeCloseTo(10, 0);
		expect(why('Hit position')).toContain('Malody V');
	});

	test('receptors over the notes, and the light behind them', async () => {
		const { layout, file } = await written((layout) => {
			layout.receptorsOnTop = true;
		});
		expect(layout.receptorsOnTop).toBe(true);
		expect(layout.light).not.toBeNull();
		const layers = (event: number) =>
			new Set(
				file.modules
					.filter(({ triggers }) => triggers[0]?.source === 7 && triggers[0].value === event)
					.map(({ layer }) => layer)
			);
		expect(layers(1)).toEqual(new Set([2, 3]));
	});

	test('keys that start below the hit line come back, and an empty light is left out', async () => {
		const change = (light: Colour) => (layout: Layout) => {
			layout.light!.art = drawn('light', 'fill', light, 10, 10);
			layout.light!.height = 5;
			for (const column of layout.columns) {
				column.receptor = { ...column.receptor, bottom: 768, height: 768 - layout.hitY - 20 };
				column.pressed = { ...column.receptor, art: column.pressed.art };
			}
		};
		const { layout, before, file } = await written(change(CLEAR));
		const [own, back] = [before.columns[0]!, layout.columns[0]!];
		for (const state of ['receptor', 'pressed'] as const) {
			expect(back[state].bottom).toBeCloseTo(own[state].bottom, 0);
			expect(back[state].height).toBeCloseTo(own[state].height, 1);
		}
		expect(file.modules.filter(({ name }) => name.startsWith('light'))).toEqual([]);
		const visible = await written(change(RED));
		expect(visible.file.modules.filter(({ name }) => name.startsWith('light'))).toHaveLength(4);
	});

	test('a normal receptor that shows through a pressed one is reported', async () => {
		expect((await written()).why('Pressed keys')).toBeUndefined();
		const see = await written((layout) => {
			const faint = drawn('faint', 'fill', [255, 0, 0, 100], 100, 90);
			for (const { pressed } of layout.columns) pressed.art = faint;
		});
		expect(see.why('Pressed keys')).toContain('Malody V draws');
		const small = await written((layout) => {
			for (const { pressed } of layout.columns) pressed.height /= 2;
		});
		expect(small.why('Pressed keys')).toBeDefined();
		const nothing = await written((layout) => {
			for (const column of layout.columns) {
				column.pressed = { ...column.receptor, height: column.receptor.height / 2 };
				column.receptor = { ...column.receptor, art: drawn('blank', 'fill', CLEAR, 8, 8) };
			}
		});
		expect(nothing.why('Pressed keys')).toBeUndefined();
	});

	test('the backdrop, lines, borders and the line at the hit position', async () => {
		const { layout, file } = await written((layout) => {
			layout.padding = 10;
			layout.left = { art: drawn('left', 'fill', RED, 20, 768), width: 20 };
			layout.right = { art: drawn('right', 'fill', BLUE, 30, 768), width: 30 };
			layout.lines = { widths: [2, 0, 0, 0, 2], colour: GREEN };
			layout.backdrop = { art: drawn('mask', 'fill', GREY, 1, 1), alpha: 0.5 };
			layout.columns[1]!.background = [0, 0, 255, 255];
			layout.hint = null;
			layout.hitLine = RED;
		});
		// The padding is part of the borders when it is read.
		expect(layout.left!.width).toBeCloseTo(30, 1);
		expect(layout.right!.width).toBeCloseTo(40, 1);
		const left = await painted(layout.left!.art);
		expect(left(0.2, 0.5)).toEqual([...RED]);
		expect(left(0.95, 0.5)[3]).toBeCloseTo(128, -1);
		const stage = await painted(layout.backdrop!.art);
		expect(stage(0, 0.5)).toEqual([...GREEN]);
		expect(stage(1, 0.5)).toEqual([...GREEN]);
		expect(stage(0.4, 0.5)).toEqual([...BLUE]);
		expect(stage(0.6, 0.5)[3]).toBeCloseTo(128, -1);
		expect(layout.hint!.height).toBeCloseTo(1, 1);
		const behindNotes = file.modules.filter(({ name }) =>
			/^(stage|column|line|left|right)/.test(name)
		);
		expect(behindNotes).toHaveLength(6);
		for (const { layer } of behindNotes) expect(layer).toBe(1);
	});

	test('what the skin lacks is left to the game, which shows its own', async () => {
		const full = await written();
		expect([...full.file.disabled].sort((a, b) => a - b)).toEqual([3, 4, 5, 8, 11, 12, 13]);
		const { file, items } = await written((_, skin) => {
			skin.judgements.clear();
			skin.combo = null;
		});
		expect([...file.disabled].sort((a, b) => a - b)).toEqual([3, 5, 11, 12, 13]);
		expect(items).toContainEqual({
			level: 'approximated',
			what: 'Judgements and combo',
			why: expect.stringContaining('shows its own'),
			chart: null
		});
		const plain = await written((_, skin) => {
			skin.score!.glyphs.delete('percent');
		});
		expect(plain.file.disabled.has(5)).toBe(false);
		expect(plain.file.disabled.has(3)).toBe(true);
		expect(plain.why('Accuracy')).toContain('shows its own');
	});

	test('sounds and extras are reported as lost', async () => {
		const { report } = await convert(osuSkin, 'a.osk');
		const dropped = report.filter(({ level }) => level === 'dropped');
		expect(dropped.find(({ what }) => what === 'Sounds')?.why).toContain('hit');
		expect(dropped.find(({ what }) => what === 'Cursor, pause screen and grades')).toBeDefined();
	});

	test('notes of one colour that stand still, and stretched bodies', async () => {
		const { layout, items } = await written((layout) => {
			const { note } = layout.columns[0]!;
			const frame = (colour: Colour) => drawn('n', 'fill', colour, 100, 40);
			layout.columns[0]!.note = [note[0], { frames: [frame(GREEN), frame(BLUE)], ms: 60 }];
			layout.bodyRepeats = true;
			layout.columns[0]!.body = { frames: [drawn('b', 'fill', RED, 100, 100)], ms: 30 };
			layout.columns[1]!.tail = null;
		}, 1);
		const note = await painted(layout.columns[0]!.note[0].frames[0]);
		expect(note(0.5, 0.95)).toEqual([...GREEN]);
		expect(layout.columns[1]!.tail).toBeNull();
		expect(items.map(({ what }) => what)).toEqual(
			expect.arrayContaining(['Note colours', 'Animated notes', 'Hold bodies', 'Ends of holds'])
		);
	});

	test('the file has what the game wants', async () => {
		const { files, file, asm } = await written();
		const root = new Message(asm);
		const meta = root.message(1);
		expect([1, 2, 3, 4, 23].map((field) => meta.text(field))).toEqual([
			...['Name', '4K', 'Me', 'cover.png', '']
		]);
		expect([5, 6, 24, 25].map((field) => meta.int(field))).toEqual([0, 393216, 328450, 1]);
		// The angle, the tilt, the keys, and three locks.
		const stage = meta.message(7);
		expect([2, 3, 4, 1, 6, 7].map((field) => stage.int(field))).toEqual([0, 0, 4, 1, 1, 1]);

		const modules = root.messages(3);
		const times = modules.map((module) => module.message(3).int(5));
		expect(times.every((time) => time > 0)).toBe(true);
		expect(new Set(times).size).toBe(modules.length);
		expect(new Set(file.modules.map(({ name }) => name)).size).toBe(modules.length);
		for (const [
			i,
			{ type, name, pictures, usage, layer, conditions, alpha }
		] of file.modules.entries()) {
			expect(name).not.toBe('');
			if (type === 7) expect(modules[i]!.message(11).messages(1)).toHaveLength(2);
			if (type === 6) expect(modules[i]!.message(11).messages(1)).toHaveLength(5);
			if (/^(note|hold|key|light|hit)/.test(name)) {
				const column = Number(/\d+/.exec(name)![0]);
				expect(conditions).toEqual([{ source: 1, flag: 0, value: column }]);
			}
			if (type !== 4500) expect(alpha).toBe(100);
			if (name.startsWith('hit') || type === 4800 || type === 5003) expect(layer).toBe(4);
			for (const { file: path, base, start, count, fps } of pictures) {
				if (path) expect(files[path], path).toBeDefined();
				if (type === 5002 || type === 4800) {
					expect(fps).toBeGreaterThanOrEqual(1);
					expect(count).toBeGreaterThanOrEqual(1);
					expect(path).toBe(`${base}${start}.png`);
					for (let n = start; n < start + count; n++)
						expect(files[`${base}${n}.png`], `${base}${n}`).toBeDefined();
				}
			}
			if (type === 4800) expect(pictures).toHaveLength(4);
			if (usage === 9) expect(type).toBe(4600);
		}
		const touch = root.messages(3).filter((module) => module.int(1) === 10);
		expect(touch.map((module) => module.int(2))).toEqual([4500, 4500, 4500, 4500]);
		expect(touch.map((module) => module.message(7).int(12))).toEqual([1, 2, 3, 4]);

		// Lighting of hits plays once and hides, that of holds goes on, and both add their light.
		const lighting = (name: string) => {
			const image = root
				.messages(3)
				.find((module) => module.message(3).text(3) === name)!
				.message(7);
			return [5, 16, 19].map((field) => image.int(field));
		};
		expect(lighting('hit-1')).toEqual([0, 1, 1]);
		expect(lighting('hold-light-1')).toEqual([1, 0, 1]);
	});

	/** The numbers of a place, and those of a picture. */
	const placeOf = (module: Message) => {
		const place = module.message(6);
		const [x, y, dx, dy] = [4, 5, 11, 12].map((field) => place.float(field));
		const [pivot, layer, dxu, dyu] = [2, 7, 13, 14].map((field) => place.int(field));
		return { pivot, layer, x, y, dx, dy, dxu, dyu };
	};
	const sizeOf = (image: Message) => {
		const [width, height] = [6, 7].map((field) => image.float(field));
		const [wu, hu] = [17, 18].map((field) => image.int(field));
		return { width, height, wu, hu };
	};
	const about = (numbers: Record<string, number | undefined>) =>
		Object.fromEntries(
			Object.entries(numbers).map(([name, value]) => [name, expect.closeTo(value!, 3)])
		);

	test('touch areas are on their columns on a screen of any shape', async () => {
		const { asm } = await written(() => {}, 0, 7);
		const touch = new Message(asm).messages(3).filter((module) => module.int(1) === 10);
		expect(touch).toHaveLength(7);
		for (const [i, module] of touch.entries()) {
			// The stage is 0.5 x 1680 = 840 wide, so columns are 120, and the first starts at -420.
			// All that is in units of the screen's height, from the middle of the screen.
			expect(placeOf(module)).toEqual(
				about({ pivot: 6, layer: 4, x: 50, y: 0, dx: -420 + 120 * i, dy: 0, dxu: 1, dyu: 0 })
			);
			expect(sizeOf(module.message(7))).toEqual(about({ width: 120, height: 100, wu: 1, hu: 0 }));
		}
	});

	test('the numbers in the file are those of the format, without the reader', async () => {
		// Everything here is in 1/1080 of the screen's height, from its lower edge.
		const from = (height: number) => 768 - height * K;
		const { asm } = await written((layout, skin) => {
			const art = (width: number, height: number) => ({
				...drawn('art', 'fill', RED, width, height),
				density: 1
			});
			layout.noteBase = 210 * K;
			layout.padding = 0;
			layout.hitY = from(92.5);
			layout.hint = { art: art(840, 50), height: 50 * K, y: -10 * K };
			layout.barLine = GREEN;
			layout.light = { art: art(210, 500), height: 500 * K, bottom: from(30) };
			layout.tap = { frames: [art(100, 100)], ms: 50 };
			layout.glow = { x: 8 * K, y: -20 * K };
			layout.judgementY = from(700);
			layout.comboY = from(600);
			for (const column of layout.columns) {
				column.note = column.head = [{ frames: [art(210, 75)], ms: 50 }];
				column.tail = art(210, 75);
				column.receptor = { art: art(210, 250), height: 250 * K, bottom: from(0) };
				column.pressed = column.receptor;
				column.tapScale = 1.5 * K;
			}
			for (const judgement of skin.judgements.values()) {
				judgement.strip = { frames: [art(200, 100)], ms: 50 };
				judgement.height = 90 * K;
			}
			const digits = (height: number, overlap: number): Digits => ({
				glyphs: new Map(
					[...'0123456789', 'dot', 'percent'].map((name) => [
						name,
						{ art: art(20, 40), height: height * K }
					])
				),
				overlap: overlap * K
			});
			skin.combo = digits(54, 4);
			skin.score = digits(43.2, 0);
		});
		// The stage is 4 x 210 = 840 wide: a scale of 840 / 1680. Notes are 75 = 150 x 0.5 high. Their
		// lower edge is at 92.5, so the middle is at 130 = (160 + 100) x 0.5.
		const stage = stageOf(asm);
		expect([stage.float(5), stage.int(8)]).toEqual([0.5, 100]);
		const modules = new Map(
			new Message(asm).messages(3).map((module) => [module.message(3).text(3), module])
		);
		const place = (name: string) => placeOf(modules.get(name)!);
		const size = (name: string) => sizeOf(modules.get(name)!.message(7));
		expect(modules.get('note-2')!.message(11).messages(1)[0]!.float(7)).toBeCloseTo(1, 5);

		// On the track x is percent of the stage, y counts from 130 up, and a unit is
		// 20000 / 1080 x 0.5 = 9.2593, so 1 is 0.108 units.
		const track = { pivot: 4, layer: 2, x: 50, y: 0, dx: 0, dxu: 1, dyu: 1 };
		const onTrack = { width: 100, wu: 0, hu: 1 };
		// From 0 to 250, middle 125: (125 - 130) x 0.108. The second of four columns is at 37.5 %.
		expect(place('key-2')).toEqual(about({ ...track, x: 37.5, dy: -0.54 }));
		expect(size('key-2')).toEqual(about({ ...onTrack, width: 25, height: 27 }));
		// From 30 to 530, middle 280: (280 - 130) x 0.108.
		expect(place('light-2')).toEqual(about({ ...track, x: 37.5, dy: 16.2 }));
		expect(size('light-2')).toEqual(about({ ...onTrack, width: 25, height: 54 }));
		// 10 over the lower edge of notes: (102.5 - 130) x 0.108, and 50 x 0.108 high.
		expect(place('hint')).toEqual(about({ ...track, dy: -2.97 }));
		expect(size('hint')).toEqual(about({ ...onTrack, height: 5.4 }));
		// At the lower edge of notes: (92.5 - 130) x 0.108. It is 2 of 768 high, 2.8125 x 0.108.
		expect(place('bar')).toEqual(about({ ...track, dy: -4.05 }));
		expect(size('bar')).toEqual(about({ ...onTrack, height: 0.30375 }));

		// On the screen a unit is 1/1080 of its height, from the middle and the lower edge.
		const screen = { pivot: 4, layer: 4, x: 50, y: 0, dx: 0, dxu: 1, dyu: 1 };
		// The first column is at 105 - 420 = -315, and 8 beside that. 92.5 + 20 high. 1.5 x 100 wide.
		expect(place('hit-1')).toEqual(about({ ...screen, dx: -307, dy: 112.5 }));
		expect(size('hit-1')).toEqual(about({ width: 150, height: 150, wu: 1, hu: 1 }));
		expect(place('judge')).toEqual(about({ ...screen, dy: 700 }));
		const grades = modules.get('judge')!.message(9).messages(1);
		expect(grades).toHaveLength(4);
		for (const grade of grades)
			expect(sizeOf(grade)).toEqual(about({ width: 180, height: 90, wu: 1, hu: 1 }));
		// Digits are in percent of the screen's height: 54 and 43.2 of 1080. An overlap of 4 is -4.
		const digits = (name: string) => {
			const number = modules.get(name)!.message(10);
			return { height: number.float(3), padding: number.float(4) };
		};
		expect(place('combo')).toEqual(about({ ...screen, dy: 600 }));
		expect(digits('combo')).toEqual(about({ height: 5, padding: -4 }));
		// 10 of 768 from the upper right corner: 10 x 1080 / 768 = 14.0625.
		const corner = { pivot: 2, x: 100, y: 100, dx: -14.0625, dy: -14.0625 };
		expect(place('score')).toEqual(about({ ...screen, ...corner }));
		expect(digits('score')).toEqual(about({ height: 4, padding: 0 }));
	});

	test('names cannot break the files, and there is no script', async () => {
		const name = 'A "b"\nc\\';
		const { file, fileName } = await convert(osuSkin, 'a.osk', (info) => ({
			...{ name, author: name },
			...only(4)(info)
		}));
		const { sources } = await listArchive(fileName, file);
		expect(sources.filter(({ path }) => path.endsWith('.lua'))).toEqual([]);
		for (const { path } of sources) expect(path).toMatch(/^[\w.-]+$/);
		const about = await sources.find(({ path }) => path === 'info.json')!.read();
		const [, { skins }] = await open(file, fileName);
		const facts = JSON.parse(await about.text());
		expect(Object.keys(facts)).toEqual(
			'title desc cover creator version mode key feature special'.split(' ')
		);
		expect(facts).toMatchObject({
			...{ title: skins[0]!.name, creator: skins[0]!.author, desc: '4K', cover: 'cover.png' },
			...{ mode: 0, key: 4, feature: 1 }
		});
		expect(skins[0]!.name).toContain('A "b"');
		expect(sources.map(({ path }) => path)).toContain('cover.png');
	});

	test('one key count is the .msp itself, several are a .zip of them', async () => {
		const one = await convert(osuSkin, 'a.osk', only(7));
		expect(one.fileName).toBe('Sample skin 7K.msp');
		const [, opened] = await open(one.file, one.fileName);
		expect(opened.skins[0]!.layouts.map(({ keys }) => keys)).toEqual([7]);

		const two = await convert(quaverSkin, 'a.qs', only([4, 7]));
		expect(two.fileName).toBe('Sample.zip');
		const { sources } = await listArchive(two.fileName, two.file);
		expect(sources.map(({ path }) => path)).toEqual(['Sample 4K.msp', 'Sample 7K.msp']);
		for (const [i, keys] of [4, 7].entries()) {
			const [, { skins }] = await open(await sources[i]!.read(), 'x.msp');
			expect(skins[0]).toMatchObject({ name: 'Sample', author: 'Watari' });
			expect(skins[0]!.layouts.map((layout) => layout.keys)).toEqual([keys]);
		}
		// What concerns the whole skin is said once.
		const lines = two.report.map((line) => JSON.stringify(line));
		expect(new Set(lines).size).toBe(lines.length);
		expect(two.report.filter(({ what }) => what === 'Judgements')).toHaveLength(1);
		expect(two.report.filter(({ what }) => what === 'Notes and holds')).toHaveLength(2);
	});

	test('1K to 3K are left out, and refused if nothing else is chosen', async () => {
		const ini = [1, 3, 4].map((keys) => `[Mania]\nKeys: ${keys}\n`).join('\n');
		const skin = { ...osuSkin, 'skin.ini': osuIni(ini) };
		const { fileName, report } = await convert(skin, 'a.osk', only([1, 3, 4]));
		expect(fileName).toBe('Sample skin 4K.msp');
		for (const keys of [1, 3])
			expect(report).toContainEqual({
				level: 'dropped',
				what: `${keys}K`,
				why: expect.stringContaining('4K to 10K'),
				chart: keys
			});
		const error = await convert(skin, 'a.osk', only([1, 3])).catch((error) => error);
		expect(error).toBeInstanceOf(InputError);
		expect(error.message).toContain('4K to 10K');
	});

	test('a noteskin of Etterna, which has no judgements or digits', async () => {
		const [session, { skins }] = await open(await zip(quaverSkin), 'a.qs');
		const { id, name, author, layouts } = skins[0]!;
		const { file } = await session.convertSkin({
			...{ skin: id, target: 'etterna', name, author, layouts, rhythm: 0 }
		});
		const { report, fileName } = await convert(file, 'a.zip');
		expect(fileName).toBe('Sample.zip');
		expect(report.map(({ what }) => what)).toContain('Judgements, combo, score and accuracy');
	});
});

/** Real skins, which are not part of the repository. */
const reference = fileURLToPath(new URL('../../../reference/', import.meta.url));
const samples = join(reference, 'Malody_RM_Skin');
const other = join(reference, 'malody-skin-studio/examples/asm/6091_EX_Rhythm_Master_VI (1).msp');

/** Opens the files of a folder of the samples, as if a user picked the folder. */
async function openFolder(name: string) {
	const sources = readdirSync(join(samples, name)).map((file) => ({
		path: `${name}/${file}`,
		file: new Blob([readFileSync(join(samples, name, file))])
	}));
	// Only sizes and places are read here, which needs no pixels.
	const session = new Session(new Converter(), new NodePainter());
	return [session, await session.open(sources)] as const;
}

describe.skipIf(!existsSync(samples))('real skins', () => {
	test('4K: columns, hit line, receptors as high as its script says, no hit lighting', async () => {
		const files = Object.fromEntries(
			readdirSync(join(samples, '4K')).map((file) => [
				file,
				new Uint8Array(readFileSync(join(samples, '4K', file)))
			])
		);
		const [skin] = await result(files);
		if (typeof skin === 'string') throw new Error(skin);
		const layout = skin.layouts[0]!;
		expect(layout.columns).toHaveLength(4);
		for (const { width } of layout.columns) expect(width).toBeCloseTo(300.09, 2);
		expect(layout.hitY).toBeCloseTo(692.38, 2);
		// 6.48 units from the script. The file itself has 7.2, which would be 95.27.
		for (const { receptor } of layout.columns) expect(receptor.height).toBeCloseTo(85.74, 2);
		// The skin has its hit lighting switched off.
		expect(layout.tap).toBeNull();
		expect(layout.hold).toBeNull();
	});

	test('4K_mini: no picture is missing, though modules of other scales name one that is', async () => {
		const [session, { skins, skipped }] = await openFolder('4K_mini');
		expect(skipped).toEqual([]);
		expect(skins).toHaveLength(1);
		const { id, name, author, layouts } = skins[0]!;
		expect(layouts.map(({ keys }) => keys)).toEqual([4]);
		const { report } = await session.convertSkin({
			...{ skin: id, target: 'osu', name, author, layouts, rhythm: 0 }
		});
		expect(report.filter(({ what }) => what === 'Missing pictures')).toEqual([]);
	});
});

test.skipIf(!existsSync(other))('a real skin of another mode is refused', async () => {
	const name = '6091_EX_Rhythm_Master_VI (1).msp';
	const [, { skins, skipped }] = await open(new Blob([readFileSync(other)]), name);
	expect(skins).toEqual([]);
	// It also has a .zip inside, which gets its own line.
	expect(skipped).toContainEqual({
		name,
		reason: 'It is for another mode of Malody. Watari converts those for Key.'
	});
});
