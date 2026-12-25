import { describe, expect, test } from 'vitest';
import { Converter } from '../wasm/watari_maps.js';
import { Session } from '../src/session.ts';
import { Folder, MOST_FRAMES, Report } from '../src/skin/folder.ts';
import { readMalodyV } from '../src/skin/malody-v-read.ts';
import {
	SCREEN_WIDTH,
	stageWidth,
	type Art,
	type Digits,
	type Layout,
	type Skin
} from '../src/skin/model.ts';
import { write, type Field } from '../src/skin/protobuf.ts';
import { zip, type Files } from './helpers.ts';
import { decode, NodePainter, pixel, png } from './raster.ts';
import {
	BLUE,
	CLEAR,
	GREEN,
	GREY,
	malodySkin,
	malodyVSkin,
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
