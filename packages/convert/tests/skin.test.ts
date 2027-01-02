import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Converter } from '../wasm/watari_maps.js';
import { LIMITS, type Source } from '../src/archive.ts';
import { Session } from '../src/session.ts';
import { Files as Input, Folder } from '../src/skin/folder.ts';
import { CanvasPainter, drawn, imageSize } from '../src/skin/image.ts';
import { parseOsuIni, parseQuaverIni } from '../src/skin/ini.ts';
import { readMalody } from '../src/skin/malody-read.ts';
import { TUNABLE, type Skin } from '../src/skin/model.ts';
import { writeOsu } from '../src/skin/osu-write.ts';
import { Output } from '../src/skin/output.ts';
import { readQuaver } from '../src/skin/quaver-read.ts';
import { writeQuaver } from '../src/skin/quaver-write.ts';
import {
	InputError,
	MAP_DEFAULTS,
	type Converted,
	type Game,
	type Look,
	type Opened,
	type SkinInfo,
	type SkinRequest
} from '../src/types.ts';
import { sets, zip, type Files } from './helpers.ts';
import type { Colour } from '../src/skin/model.ts';
import { decode, NodePainter, pixel, png, type Pixels } from './raster.ts';
import {
	BLUE,
	CLEAR,
	GREEN,
	GREY,
	osuIni,
	osuSkin,
	quaverSkin,
	RED,
	snapColour,
	upright
} from './skins.ts';

async function open(files: Files | Blob, name = 'skin.zip'): Promise<[Session, Opened]> {
	const session = new Session(new Converter(), new NodePainter());
	const file = files instanceof Blob ? files : await zip(files);
	return [session, await session.open([{ path: name, file }])];
}

const only = ({ skins }: Opened): SkinInfo => {
	expect(skins).toHaveLength(1);
	return skins[0]!;
};

const request = (info: SkinInfo, target: Game, edits: Partial<SkinRequest> = {}): SkinRequest => ({
	skin: info.id,
	target,
	name: info.name,
	author: info.author,
	layouts: info.layouts,
	rhythm: 0,
	...edits
});

/** Conversions without edits are the same every time, and painting them takes a while. */
const done = new Map<Files, ReturnType<typeof run>>();

function convert(files: Files, target: Game, edits?: Partial<SkinRequest>) {
	if (edits) return run(files, target, edits);
	const known = done.get(files) ?? run(files, target, {});
	done.set(files, known);
	return known;
}

async function run(files: Files, target: Game, edits: Partial<SkinRequest>) {
	const [session, opened] = await open(files);
	const info = only(opened);
	const result = await session.convertSkin(request(info, target, edits));
	return { session, info, result, out: await contents(result) };
}

async function contents({ file }: Pick<Converted, 'file'>): Promise<Map<string, Uint8Array>> {
	const files = new Map<string, Uint8Array>();
	for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
		if (!entry.directory) {
			const blob = await entry.getData(new BlobWriter());
			files.set(entry.filename, new Uint8Array(await blob.arrayBuffer()));
		}
	return files;
}

const picture = (files: Map<string, Uint8Array>, path: string): Pixels => {
	const file = files.get(path);
	if (!file) throw new Error(`${path} is missing: ${[...files.keys()].join(', ')}`);
	return decode(file);
};
const ini = (files: Map<string, Uint8Array>): string =>
	new TextDecoder().decode(files.get('skin.ini'));
const mania = (files: Map<string, Uint8Array>, keys: number) =>
	parseOsuIni(ini(files)).mania.get(keys)!;

/** The places and sizes of a preview, which every conversion has to keep. */
function measures(look: Look) {
	const [first] = look.columns;
	return {
		hitY: look.tuning.hitY,
		judgementY: look.tuning.judgementY,
		width: look.width,
		columnWidth: look.tuning.columnWidth,
		note: first!.note.height,
		head: first!.head.height,
		tail: first!.tail?.height ?? 0,
		receptorBottom: first!.receptor.bottom,
		light: look.light!.height,
		lightBottom: look.light!.bottom,
		judgement: look.judgement!.height,
		combo: look.tuning.comboY,
		digit: look.combo!.digits[0]!.height,
		left: look.left!.width
	};
}

describe('the files of one skin', () => {
	const source = (path: string): Source => ({ path, size: 0, read: async () => new Blob() });
	const input = new Input(
		['b/z.png', 'B/a.png', 'a/skin.ini', 'b c/x.png', 'b/a.png', 'b.png', 'b/d/e.png'].map(source)
	);

	it('are found whatever the case, in the order of the input', () => {
		expect(new Folder(input, 'b').paths()).toEqual(['z.png', 'a.png', 'd/e.png']);
		expect(new Folder(input, 'B/D').paths()).toEqual(['e.png']);
		expect(new Folder(input, 'c').paths()).toEqual([]);
		expect(new Folder(input, '').paths()).toHaveLength(6);
	});

	it('of two that differ only in case the last one counts', () => {
		expect(input.in('b').findLast(([path]) => path === 'a.png')?.[1].path).toBe('b/a.png');
	});
});

describe('finding skins', () => {
	it('tells the games apart by what is inside', async () => {
		const [, osu] = await open(osuSkin);
		expect(only(osu)).toMatchObject({ game: 'osu', name: 'Sample skin', author: 'Watari' });
		const [, quaver] = await open(quaverSkin);
		expect(only(quaver)).toMatchObject({ game: 'quaver', name: 'Sample', byRhythm: true });
	});

	it('takes a skin with [Mania] for osu!, even with pictures named like the folders of Quaver', async () => {
		const [, opened] = await open({ ...osuSkin, '4K/Lighting.png': png(1, 1, () => RED) });
		expect(only(opened).game).toBe('osu');
	});

	it('finds skins in folders, several at a time', async () => {
		const inside = (folder: string, files: Files) =>
			Object.fromEntries(Object.entries(files).map(([path, data]) => [`${folder}/${path}`, data]));
		const [, opened] = await open({ ...inside('a/One', osuSkin), ...inside('Two', quaverSkin) });
		expect(opened.skins.map(({ folder, game }) => [folder, game]).sort()).toEqual([
			['Two', 'quaver'],
			['a/One', 'osu']
		]);
	});

	it('says which key counts are not converted', async () => {
		const [, osu] = await open(osuSkin);
		expect(only(osu).layouts.map(({ keys }) => keys)).toEqual([4, 7, 9]);
		const [, none] = await open({ 'skin.ini': '[Mania]\nKeys: 14' });
		expect(none.skins).toEqual([]);
		expect(none.skipped).toEqual([{ name: 'skin.zip: 14K', reason: 'Watari converts 1K to 10K.' }]);
		const [, taiko] = await open({
			'skin.ini': '[General]\nName: x',
			'taiko-bar.png': png(1, 1, RED)
		});
		expect(taiko.skipped[0]!.reason).toBe('This skin has nothing for mania.');
	});

	it('does not take maps with skin images for a skin, or a noteskin for one it can convert', async () => {
		const [, opened] = await open({ ...sets.osu, 'mania-note1.png': png(8, 8, RED) });
		expect(opened.skins).toEqual([]);
		expect(opened.songs).toHaveLength(1);
		const [, etterna] = await open({ 'My/NoteSkin.lua': 'os.exit()', 'My/metrics.ini': '' });
		expect(etterna.skipped).toEqual([
			{
				name: 'My',
				reason:
					'Watari found no 4K notes in this noteskin. Its script may be of a kind Watari cannot read.'
			}
		]);
	});

	it('finds both songs and skins in the same archive', async () => {
		const etternaSong = Object.fromEntries(
			Object.entries(sets.etterna).map(([path, data]) => [`Songs/${path}`, data])
		);
		const noteskin: Files = {
			'NoteSkins/dance/Foo/metrics.ini': '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n',
			'NoteSkins/dance/Foo/Down Tap Note.png': png(64, 64, RED)
		};
		const [, combined] = await open({ ...etternaSong, ...noteskin });
		expect(combined.skipped).toEqual([]);
		expect(combined.songs).toHaveLength(1);
		expect(combined.skins).toHaveLength(1);

		// A map at the archive root still hides root-level skin images, not skins in subfolders.
		const [, rootMap] = await open({
			...sets.osu,
			'mania-note1.png': png(8, 8, RED),
			...noteskin
		});
		expect(rootMap.skipped).toEqual([]);
		expect(rootMap.songs).toHaveLength(1);
		expect(rootMap.skins).toHaveLength(1);
		expect(rootMap.skins[0]!.name).toBe('Foo');
	});
});

describe('osu!mania to Quaver', () => {
	it('keeps every place and size', async () => {
		const { session, info, result } = await convert(osuSkin, 'quaver');
		expect(result.fileName).toBe('Sample skin.qs');
		const [again, opened] = await open(result.file, 'x.qs');
		const back = only(opened);
		expect(back).toMatchObject({ game: 'quaver', name: 'Sample skin', author: 'Watari' });
		const before = measures(await session.look(info.id, 4, 0));
		const after = measures(await again.look(back.id, 4, 0));
		for (const key of Object.keys(before) as (keyof typeof before)[])
			expect(
				Math.abs(after[key] - before[key]),
				`${key}: ${before[key]} ${after[key]}`
			).toBeLessThan(1.1);
		expect(before.hitY).toBe(672);
	});

	it('writes the same numbers as the formulas of the games give', async () => {
		const { out } = await convert(osuSkin, 'quaver');
		const four = ini(out).split('[7K]')[0]!;
		// 50 wide, 2 apart; the receptor is 120 high and ends at the bottom of the screen.
		for (const line of [
			'ColumnSize = 80',
			'NotePadding = 3',
			'ReceptorPosOffsetY = 0',
			'HitPosOffsetY = 24',
			'JudgementBurstPosY = -64',
			'ComboPosY = -144',
			'ReceptorsOverHitObjects = False',
			// 60 / 30 units per pixel, which Quaver counts in 1080ths.
			'HitLightingScale = 281',
			'HitLightingY = -36',
			'JudgementHitBurstScale = 42',
			'ColumnColor1 = 255,0,0,200',
			'ColumnColor2 = 255,255,255'
		])
			expect(four).toContain(`${line}\r\n`);
	});

	it('puts both receptors in one box, since Quaver keeps the size', async () => {
		const { out } = await convert(osuSkin, 'quaver');
		const up = picture(out, '4k/Receptors/receptor-up-1.png');
		const down = picture(out, '4k/Receptors/receptor-down-1.png');
		expect([down.width, down.height]).toEqual([up.width, up.height]);
		expect(up.height / up.width).toBeCloseTo(120 / 80, 1);
		// The pressed one is 100 of 120 high and stands at the bottom.
		expect(pixel(down, 5, Math.round(down.height * 0.1))[3]).toBe(0);
		expect(pixel(down, 5, Math.round(down.height * 0.25))).toEqual([...GREEN]);
		expect(pixel(up, 5, 2)).toEqual([...GREY]);
	});

	it('keeps notes as they are, finds them whatever the case, and turns the ends over', async () => {
		const { out } = await convert(osuSkin, 'quaver');
		expect(out.get('4k/HitObjects/note-hitobject-1.png')).toEqual(osuSkin['Notes/Left.png']);
		expect(pixel(picture(out, '4k/HitObjects/note-holdhitobject-1.png'), 0, 0)).toEqual([...GREEN]);
		const end = picture(out, '4k/HitObjects/note-holdend-1.png');
		expect([pixel(end, 0, 0), pixel(end, 0, end.height - 1)]).toEqual([[...BLUE], [...RED]]);
		// A column without a head of its own uses the note.
		expect(pixel(picture(out, '4k/HitObjects/note-holdhitobject-2.png'), 0, 0)).toEqual([...GREY]);
	});

	it('joins animations into sheets', async () => {
		const { out } = await convert(osuSkin, 'quaver');
		const sheet = picture(out, '4k/Lighting/hitlighting@1x3.png');
		expect([sheet.width, sheet.height]).toEqual([60, 20]);
		expect([10, 30, 50].map((x) => pixel(sheet, x, 10))).toEqual([[...RED], [...GREEN], [...BLUE]]);
		expect(ini(out)).toContain('HitLightingFps = 18');
		expect([...out.keys()]).toContain('4k/HitObjects/note-holdbody-1@1x2.png');
	});

	it('scales up HitLightingScale when a multi-frame sheet shrinks to fit 4096', async () => {
		const fake = png(1, 1, RED);
		const header = fake.slice();
		const view = new DataView(header.buffer);
		view.setUint32(16, 600);
		view.setUint32(20, 600);
		const frames = Object.fromEntries(
			Array.from({ length: 64 }, (_, i) => [`lightingN-${i}.png`, header])
		);
		const blank = new Blob([fake]);
		const painter = {
			paint: async () => blank,
			bitmap: async () => ({ close() {} }) as ImageBitmap,
			average: async () => RED,
			pixels: async () => new Uint8ClampedArray()
		};
		const session = new Session(new Converter(), painter);
		const opened = await session.open([
			{ path: 'skin.osk', file: await zip({ ...osuSkin, ...frames }) }
		]);
		const info = only(opened);
		const result = await session.convertSkin(request(info, 'quaver'));
		const out = await contents(result);
		const four = ini(out).split('[7K]')[0]!;
		const scale = Number(/HitLightingScale = (\d+)/.exec(four)?.[1]);
		// 8x8 frames of 600x600 pack to 4800x4800 and shrink to 4096x4096; scale compensates by 4800/4096.
		expect(scale).toBeGreaterThanOrEqual(325);
		expect(scale).toBeLessThanOrEqual(335);
	});

	it('keeps the sizes of frames that differ', async () => {
		const { session, info, out } = await convert(
			{
				...osuSkin,
				'mania-hit300g-0.png': png(50, 30, RED),
				'mania-hit300g-1.png': png(100, 60, GREEN),
				'lightingN-1.png': png(40, 40, GREEN)
			},
			'quaver'
		);
		// The same height as a single picture of 100 by 60, with the first frame small in the middle.
		const whole = await convert(osuSkin, 'quaver');
		const scale = (files: Map<string, Uint8Array>) => /HitBurstScale = \d+/.exec(ini(files))![0];
		expect(scale(out)).toBe(scale(whole.out));
		const burst = picture(out, 'Judgements/judge-marv@1x2.png');
		expect([burst.width, burst.height]).toEqual([200, 60]);
		expect(pixel(burst, 50, 30)).toEqual([...RED]);
		expect(pixel(burst, 5, 5)[3]).toBe(0);
		expect(pixel(burst, 105, 5)).toEqual([...GREEN]);
		const light = picture(out, '4k/Lighting/hitlighting@1x3.png');
		expect([light.width, light.height]).toEqual([120, 40]);
		expect((await session.look(info.id, 4, 0)).judgement!.height).toBeCloseTo(
			(await whole.session.look(whole.info.id, 4, 0)).judgement!.height
		);
	});

	it('draws column colours and lines as the background', async () => {
		const { out } = await convert(osuSkin, 'quaver');
		const mask = picture(out, '4k/Stage/stage-bgmask.png');
		expect(pixel(mask, 40, 4)).toEqual([10, 20, 30, 255]);
		expect(pixel(mask, 0, 4)).toEqual([255, 255, 255, 255]);
		// Nothing between the columns.
		expect(pixel(mask, 163, 4)[3]).toBe(0);
	});

	it('puts the lines where Quaver puts the columns when their widths differ', async () => {
		const { out } = await convert(osuSkin, 'quaver');
		expect(ini(out).split('[7K]')[1]).toContain('ColumnSize = 57\r\n');
		const mask = picture(out, '7k/Stage/stage-bgmask.png');
		expect(mask.width).toBe(7 * 57 * 2);
		const white = (x: number) => pixel(mask, x, 4)[0] === 255;
		const lines = Array.from({ length: mask.width }, (_, x) => x).filter(
			(x) => white(x) && (x === 0 || !white(x - 1))
		);
		// Seven columns of 57, and the last line inside the right edge.
		expect(lines.slice(0, 7)).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => i * 57 * 2));
	});

	it('hides the bar lines that osu! draws without a height', async () => {
		const shown = 'Keys: 4\nColourBarline: 255,215,0,255\n';
		const line = async (settings: string) => {
			const files = { ...osuSkin, 'skin.ini': osuIni(`[Mania]\n${shown}${settings}`) };
			return /TimingLineColor = .*/.exec(ini((await convert(files, 'quaver')).out))?.[0].trim();
		};
		expect(await line('BarlineHeight: 0')).toBe('TimingLineColor = 0,0,0,0');
		expect(await line('BarlineHeight: 1.2')).toBe('TimingLineColor = 255,215,0');
	});
});

describe('Quaver to osu!mania', () => {
	it('keeps every place and size', async () => {
		const { session, info, result } = await convert(quaverSkin, 'osu');
		expect(result.fileName).toBe('Sample.osk');
		const [again, opened] = await open(result.file, 'x.osk');
		const back = only(opened);
		expect(back).toMatchObject({ game: 'osu', name: 'Sample', author: 'Watari' });
		const before = measures(await session.look(info.id, 4, 0));
		const after = measures(await again.look(back.id, 4, 0));
		// The space beside the columns becomes part of the picture there.
		before.left += 6;
		// osu! draws receptors down to the end of the screen, with nothing in the added part.
		before.receptorBottom = 768;
		// Whole numbers in a screen 480 high are up to 0.8 off, and a stage has seven of them.
		for (const key of Object.keys(before) as (keyof typeof before)[])
			expect(
				Math.abs(after[key] - before[key]),
				`${key}: ${before[key]} ${after[key]}`
			).toBeLessThan(key === 'width' ? 5.7 : 1.7);
		// 768 - 30 - 100 * 60 / 50 + 40
		expect(before.hitY).toBe(658);
	});

	it('writes the same numbers as the formulas of the games give', async () => {
		const { out } = await convert(quaverSkin, 'osu');
		const four = mania(out, 4);
		expect(four.get('ColumnWidth')).toBe('63,63,63,63');
		expect(four.get('ColumnSpacing')).toBe('3,3,3');
		expect(four.get('HitPosition')).toBe('411');
		// Lower edge of the light: the top of the receptor, less 10.
		expect(four.get('LightPosition')).toBe('380');
		expect(four.get('ScorePosition')).toBe('278');
		expect(four.get('ComboPosition')).toBe('178');
		expect(four.get('KeysUnderNotes')).toBe('1');
		expect(four.get('LightingNWidth')).toBe('32,32,32,32');
		// The middle of the stage is 80 left of the middle of the screen.
		expect(four.get('ColumnStart')).toBe(String(Math.round((1365.333 / 2 - 80) / 1.6 - 261 / 2)));
	});

	it('turns arrows and lets one rhythm colour the notes', async () => {
		const { out } = await convert(quaverSkin, 'osu', { rhythm: 3 });
		const four = mania(out, 4);
		const names = [0, 1, 2, 3].map((i) => four.get(`NoteImage${i}`)!);
		expect(new Set(names).size).toBe(4);
		const [left, down, up, right] = names.map((name) => picture(out, `${name}.png`));
		const white = [255, 255, 255, 255];
		// The white edge is at the bottom of the source and points where the arrow does.
		expect(pixel(left!, 2, 16)).toEqual(white);
		expect(pixel(down!, 16, 29)).toEqual(white);
		expect(pixel(up!, 16, 2)).toEqual(white);
		expect(pixel(right!, 29, 16)).toEqual(white);
		expect(pixel(down!, 16, 2)).toEqual([...snapColour(3)]);
	});

	it('uses the defaults of Quaver, and ignores numbers Quaver ignores', async () => {
		const [session, opened] = await open(quaverSkin);
		const info = only(opened);
		// 60.5 is no whole number, so the 58 of the default skin counts.
		expect(info.layouts[1]!.tuning.columnWidth).toBe(58);
		expect(info.layouts[1]!.tuning.judgementY).toBe(384 + 108);
		const look = await session.look(info.id, 7, 0);
		expect(look.tuning.receptorsOnTop).toBe(true);
		expect(look.columns[0]!.tail).toBeNull();
	});

	it('writes blank pictures where osu! would add its own', async () => {
		const { out } = await convert(quaverSkin, 'osu');
		const seven = mania(out, 7);
		for (const key of ['StageLeft', 'StageRight', 'StageHint', 'StageLight', 'NoteImage0T'])
			expect(picture(out, `${seven.get(key)}.png`).data[3], key).toBe(0);
		expect(picture(out, `${seven.get('LightingN')}-0.png`).width).toBe(1);
		expect(ini(out)).toContain('Name: Sample\r\n');
	});

	it('keeps the lighting on the receptor, cuts sheets into frames', async () => {
		const { out } = await convert(quaverSkin, 'osu');
		const four = mania(out, 4);
		const frames = [0, 1, 2, 3].map((i) => picture(out, `${four.get('LightingN')}-${i}.png`));
		// Its middle is 15 below the hit line: 14 pixels at 1.07 units each, with as much space above.
		const [first] = frames;
		expect(first!.height).toBe(20 + 2 * 14);
		const middle = Math.round(first!.height / 2 + 14);
		expect(frames.map((frame) => pixel(frame, 10, middle))).toEqual(
			[RED, GREEN, BLUE, GREY].map((colour) => [...colour])
		);
		expect(pixel(first!, 10, 5)[3]).toBe(0);
	});

	it('gives the mean colour of the background', async () => {
		const { out } = await convert(quaverSkin, 'osu');
		const [r, g, b, a] = mania(out, 4).get('Colour1')!.split(',').map(Number);
		expect([r, g, b]).toEqual([40, 60, 80]);
		// osu! applies the alpha twice.
		expect((a! / 255) ** 2).toBeCloseTo(0.5, 1);
	});

	it('follows the shared images if the skin asks for them', async () => {
		const shared: Files = {
			'skin.ini':
				'[4K]\nUseFallback = True\nHitObjectFallbacks = 1,2,2,1\n[SharedK]\nColumnSize = 70\n',
			'sharedk/HitObjects/note-hitobject-1.png': png(16, 8, RED),
			'sharedk/HitObjects/note-hitobject-2.png': png(16, 8, GREEN),
			'sharedk/Receptors/receptor-up-1.png': png(16, 16, GREY)
		};
		const { out, info } = await convert(shared, 'osu');
		// Quaver's own 4K has a column size, which goes before the shared one. Its 5K has none.
		const width = (keys: number) =>
			info.layouts.find((layout) => layout.keys === keys)!.tuning.columnWidth;
		expect(info.layouts.map(({ keys }) => keys)).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10]);
		expect([width(4), width(5)]).toEqual([85, 70]);
		const four = mania(out, 4);
		const colours = [0, 1, 2, 3].map((i) =>
			pixel(picture(out, `${four.get(`NoteImage${i}`)}.png`), 4, 4)
		);
		expect(colours).toEqual([RED, GREEN, GREEN, RED].map((colour) => [...colour]));
	});
});

describe('other key counts', () => {
	it.each([1, 2, 3, 5, 6, 8, 9, 10])('%iK keeps its places in both directions', async (keys) => {
		const files: Files = {
			...osuSkin,
			'skin.ini': osuIni(
				`[Mania]\nKeys: ${keys}\nColumnWidth: ${Array(keys).fill(35).join(',')}\nHitPosition: 410\nKeyImage0: keys/up\n`
			)
		};
		const { info, out, result, session: from } = await convert(files, 'quaver');
		// Without a section 4K and 7K have the loose pictures.
		expect(info.layouts.map((layout) => layout.keys)).toEqual(
			[...new Set([4, 7, keys])].sort((a, b) => a - b)
		);
		for (let lane = 1; lane <= keys; lane++)
			expect(out.has(`${keys}k/HitObjects/note-hitobject-${lane}.png`)).toBe(true);
		const before = await from.look(info.id, keys, 0);
		expect(before.columns).toHaveLength(keys);

		const [quaver, opened] = await open(result.file, 'x.qs');
		const middle = await quaver.look(0, keys, 0);
		const { file } = await quaver.convertSkin(request(only(opened), 'osu'));
		const [back] = await open(file, 'x.osk');
		const after = await back.look(0, keys, 0);
		for (const look of [middle, after]) {
			expect(look.columns).toHaveLength(keys);
			expect(Math.abs(look.width - before.width)).toBeLessThanOrEqual(keys);
			expect(Math.abs(look.tuning.hitY - before.tuning.hitY)).toBeLessThan(1.7);
		}
	});

	it('uses the arrows Quaver turns for each lane, and the shared picture it takes', async () => {
		const sheet = (colour: typeof RED) =>
			png(32, 288, (_, y) => (y % 32 >= 24 ? [255, 255, 255, 255] : colour));
		const { out } = await convert(
			{
				'skin.ini': '[SharedK]\nDefaultSkin = Arrow\n',
				'sharedk/HitObjects/note-hitobject-sheet-1@9x1.png': sheet(RED),
				'sharedk/HitObjects/note-hitobject-sheet-2@9x1.png': sheet(GREEN)
			},
			'osu'
		);
		const three = mania(out, 3);
		const notes = [0, 1, 2].map((i) => picture(out, `${three.get(`NoteImage${i}`)}.png`));
		expect(notes.map((note) => pixel(note, 16, 16))).toEqual(
			[RED, GREEN, RED].map((colour) => [...colour])
		);
		// The white edge was below, and turns to the left, stays, and turns to the right.
		const white = [255, 255, 255, 255];
		expect(pixel(notes[0]!, 2, 16)).toEqual(white);
		expect(pixel(notes[1]!, 16, 30)).toEqual(white);
		expect(pixel(notes[2]!, 30, 16)).toEqual(white);
	});
});

describe('the limit on what is unpacked', () => {
	const size = Object.values(osuSkin).reduce((sum, { length }) => sum + length, 0);
	const total = LIMITS.totalBytes;
	afterEach(() => {
		LIMITS.totalBytes = total;
	});

	it('counts for each file, so many skins can be opened at once', async () => {
		LIMITS.totalBytes = Math.round(size * 1.5);
		const session = new Session(new Converter(), new NodePainter());
		const file = await zip(osuSkin);
		const { skins, skipped } = await session.open(
			['a.osk', 'b.osk', 'c.osk'].map((path) => ({ path, file }))
		);
		expect(skins.map(({ name }) => name)).toEqual(Array(3).fill('Sample skin'));
		expect(skipped).toEqual([]);
	});

	it('leaves out a skin that goes over it, and says so', async () => {
		LIMITS.totalBytes = Math.round(size * 1.5);
		const session = new Session(new Converter(), new NodePainter());
		const both = ['One', 'Two'].flatMap((folder) =>
			Object.entries(osuSkin).map(([path, data]) => [`${folder}/${path}`, data])
		);
		const { skins, skipped } = await session.open([
			{ path: 'both.zip', file: await zip(Object.fromEntries(both)) }
		]);
		expect(skins).toHaveLength(1);
		expect(skipped).toEqual([{ name: 'Two', reason: 'The files are too large once unpacked.' }]);
	});
});

describe('skins in a batch', () => {
	const two = async () => {
		const file = await zip(osuSkin);
		const session = new Session(new Converter(), new NodePainter());
		await session.open([
			{ path: 'a.osk', file },
			{ path: 'b.osk', file }
		]);
		return session;
	};

	it('get names of their own, as games keep one skin of a name', async () => {
		const session = await two();
		await session.startBatch('quaver', MAP_DEFAULTS);
		for (const skin of [0, 1]) await session.addToBatch({ skin });
		const { file } = await session.finishBatch();
		const files = await contents({ file: file! });
		expect([...files.keys()]).toEqual(['Sample skin.qs', 'Sample skin (2).qs']);
		const [, opened] = await open(new Blob([new Uint8Array(files.get('Sample skin (2).qs')!)]));
		expect(only(opened).name).toBe('Sample skin (2)');
	});

	it.each(['quaver', 'etterna', 'malody'] as const)(
		'keep their numbers with a long name, for %s',
		async (to) => {
			const ini = String(osuSkin['skin.ini']).replace('Sample skin', '渡'.repeat(70));
			const file = await zip({ ...osuSkin, 'skin.ini': ini });
			const session = new Session(new Converter(), new NodePainter());
			await session.open(['a.osk', 'b.osk'].map((path) => ({ path, file })));
			await session.startBatch(to, MAP_DEFAULTS);
			for (const skin of [0, 1]) await session.addToBatch({ skin });
			const { file: made } = await session.finishBatch();
			const names = [...(await contents({ file: made! })).keys()].map((path) =>
				to === 'etterna' ? path.split('/')[2] : path
			);
			const [name, space, end] = [
				'渡'.repeat(60),
				...{ quaver: [' ', '.qs'], malody: [' ', '.msz'], etterna: ['_', ''] }[to]
			];
			expect([...new Set(names)]).toEqual([`${name}${end}`, `${name}${space}(2)${end}`]);
		}
	);

	it('go into the folders of Etterna', async () => {
		const session = await two();
		await session.startBatch('etterna', MAP_DEFAULTS);
		for (const skin of [0, 1]) await session.addToBatch({ skin });
		const { file } = await session.finishBatch();
		const folders = [...(await contents({ file: file! })).keys()].map((path) =>
			path.split('/').slice(0, 3).join('/')
		);
		expect([...new Set(folders)]).toEqual([
			'NoteSkins/dance/Sample_skin',
			'NoteSkins/kb7/Sample_skin',
			'NoteSkins/dance/Sample_skin_(2)',
			'NoteSkins/kb7/Sample_skin_(2)'
		]);
	});
});

describe('the sliders', () => {
	it('move the hit line, the judgements and the width of the columns', async () => {
		const [, opened] = await open(osuSkin);
		const [four] = only(opened).layouts;
		const places = { hitY: 700, judgementY: 100, columnWidth: 100, comboY: 200, spacing: 8 };
		const tuning = { ...four!.tuning, ...places, centre: 80 };
		const layouts = [{ keys: four!.keys, tuning }];
		const { result, out } = await convert(osuSkin, 'quaver', { layouts });
		expect(ini(out)).not.toContain('[7K]');
		const [again, back] = await open(result.file, 'x.qs');
		const { tuning: after } = await again.look(only(back).id, 4, 0);
		for (const key of TUNABLE) expect(Math.abs(after[key] - tuning[key]), key).toBeLessThan(1);
	});

	it('refuse nonsense', async () => {
		const [session, opened] = await open(osuSkin);
		const info = only(opened);
		for (const columnWidth of [0, -5, NaN, 1e9]) {
			const layouts = [{ keys: 4, tuning: { ...info.layouts[0]!.tuning, columnWidth } }];
			await expect(session.convertSkin(request(info, 'quaver', { layouts }))).rejects.toThrow(
				'A slider has a value that is not possible.'
			);
		}
		await expect(session.convertSkin(request(info, 'osu'))).rejects.toThrow(
			'for this game already'
		);
		await expect(session.convertSkin(request(info, 'quaver', { layouts: [] }))).rejects.toThrow(
			'at least one key count'
		);
	});
});

describe('sounds', () => {
	const bytes = (text: string) => new TextEncoder().encode(text.padEnd(60, '.'));
	const files = {
		...Object.fromEntries(
			Object.entries(osuSkin).filter(([name]) => name !== 'normal-hitnormal.wav')
		),
		'normal-hitnormal.ogg': bytes('normal hit'),
		'soft-hitnormal.wav': bytes('soft hit'),
		'soft-hitclap.mp3': bytes('soft clap'),
		// Skins mute a sound with an empty file.
		'drum-hitfinish.wav': new Uint8Array(),
		'combobreak.mp3': bytes('miss')
	};
	const say = (out: Map<string, Uint8Array>, path: string) =>
		new TextDecoder().decode(out.get(path)).replace(/\.+$/, '');

	it('reach Quaver whatever their extension and set', async () => {
		const { info, out } = await convert(files, 'quaver', {});
		expect(info).toMatchObject({ hitSounds: true, soundSets: ['normal', 'soft', 'drum'] });
		expect(say(out, 'SFX/sound-hit.wav')).toBe('normal hit');
		expect(say(out, 'SFX/sound-hitclap.wav')).toBe('soft clap');
		expect(say(out, 'SFX/sound-combobreak.wav')).toBe('miss');
		expect(out.has('SFX/sound-hitwhistle.wav')).toBe(false);
		// Quaver would play its own sound in place of an empty file.
		expect(out.get('SFX/sound-hitfinish.wav')!.length).toBe(926);
	});

	it('come from the chosen set, or from none', async () => {
		const soft = await convert(files, 'quaver', { hitSounds: 'soft' });
		expect(say(soft.out, 'SFX/sound-hit.wav')).toBe('soft hit');
		expect(say(soft.out, 'SFX/sound-hitclap.wav')).toBe('soft clap');
		const none = await convert(files, 'malody', { hitSounds: 'none' });
		expect(none.out.get('hit.wav')!.length).toBe(926);
		expect(say(none.out, 'miss.mp3')).toBe('miss');
	});

	it('go into all sets of osu!, which plays the normal one alone as Quaver does', async () => {
		const { out } = await convert(quaverSkin, 'osu');
		for (const set of ['normal', 'soft', 'drum'])
			expect(out.has(`${set}-hitnormal.wav`), set).toBe(true);
		expect(ini(out)).toContain('LayeredHitSounds: 0');
	});

	it('replaces chosen slots with validated custom hit sounds and keeps the rest', async () => {
		const makeOgg = (tag: string) => {
			const data = new Uint8Array(64);
			data.set([0x4f, 0x67, 0x67, 0x53]);
			data.set(new TextEncoder().encode(tag), 12);
			return data;
		};
		const makeMp3 = (tag: string) => {
			const data = new Uint8Array(64);
			data.set([0x49, 0x44, 0x33, 4, 0, 0]);
			data.set(new TextEncoder().encode(tag), 12);
			return data;
		};
		const makeWav = (tag: string) => {
			const data = new Uint8Array(64);
			data.set([0x52, 0x49, 0x46, 0x46, 56, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
			data.set(new TextEncoder().encode(tag), 12);
			return data;
		};
		const readTag = (data: Uint8Array | undefined) =>
			new TextDecoder().decode(data?.slice(12, 24)).replace(/\0+$/, '');

		const customHitSounds = {
			// Mismatched extension on purpose: header bytes win.
			hit: { path: 'kick.wav', file: new Blob([makeOgg('custom-hit')]) },
			clap: { path: 'snap.bin', file: new Blob([makeMp3('custom-clap')]) }
		};

		const osuOut = await convert(quaverSkin, 'osu', { hitSounds: 'custom', customHitSounds });
		for (const set of ['normal', 'soft', 'drum']) {
			expect(readTag(osuOut.out.get(`${set}-hitnormal.ogg`)), `${set} hit`).toBe('custom-hit');
			expect(readTag(osuOut.out.get(`${set}-hitclap.mp3`)), `${set} clap`).toBe('custom-clap');
		}

		const quaverOut = await convert(files, 'quaver', { hitSounds: 'custom', customHitSounds });
		expect(readTag(quaverOut.out.get('SFX/sound-hit.wav'))).toBe('custom-hit');
		expect(readTag(quaverOut.out.get('SFX/sound-hitclap.wav'))).toBe('custom-clap');
		expect(say(quaverOut.out, 'SFX/sound-combobreak.wav')).toBe('miss');

		const malodyOut = await convert(files, 'malody', { hitSounds: 'custom', customHitSounds });
		expect(readTag(malodyOut.out.get('hit.ogg'))).toBe('custom-hit');
		expect(new TextDecoder().decode(malodyOut.out.get('script-key-4K.mui'))).toContain(
			'@best hit.ogg'
		);
		expect(say(malodyOut.out, 'miss.mp3')).toBe('miss');

		// Validating a WAV works too.
		const wavOut = await convert(files, 'malody', {
			hitSounds: 'custom',
			customHitSounds: { hit: { path: 'norm.ogg', file: new Blob([makeWav('wav-hit')]) } }
		});
		expect(readTag(wavOut.out.get('hit.wav'))).toBe('wav-hit');

		// Invalid audio is rejected for audible targets.
		const flac = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22]);
		for (const [name, data] of [
			['bad.flac', flac],
			['bad.txt', new TextEncoder().encode('not audio')]
		] as const) {
			await expect(
				convert(files, 'quaver', {
					hitSounds: 'custom',
					customHitSounds: { hit: { path: name, file: new Blob([data]) } }
				})
			).rejects.toThrow(`${name} is not an MP3, OGG or WAV audio file.`);
		}

		// Etterna and Malody V ignore custom hit sounds completely (even invalid files).
		const invalid = { hit: { path: 'bad.flac', file: new Blob([flac]) } };
		const etternaPlain = await convert(files, 'etterna');
		const etternaCustom = await convert(files, 'etterna', {
			hitSounds: 'custom',
			customHitSounds: invalid
		});
		expect(etternaCustom.out).toEqual(etternaPlain.out);

		const mvPlain = await convert(files, 'malody', { malody: 'V' });
		const mvCustom = await convert(files, 'malody', {
			malody: 'V',
			hitSounds: 'custom',
			customHitSounds: invalid
		});
		expect([...mvCustom.out.keys()]).toEqual([...mvPlain.out.keys()]);
		for (const [path, data] of mvPlain.out) {
			const plainInner = await contents({ file: new Blob([new Uint8Array(data)]) });
			const customInner = await contents({
				file: new Blob([new Uint8Array(mvCustom.out.get(path)!)])
			});
			expect(customInner, path).toEqual(plainInner);
		}
	});
});

/** 100 of nothing, then a red end of 5. osu!lazer shows it 32,800 high, so 8.2 for each row. */
const capped = png(16, 4000, (_, y) => (y < 100 ? CLEAR : y < 105 ? RED : GREEN));

describe('an end that is drawn on a long hold body of osu!', () => {
	const files = { ...osuSkin, 'mania-note2L.png': capped, 'mania-note2T.png': png(80, 40, CLEAR) };

	it('becomes the picture of the end in Quaver, above the body', async () => {
		const { out } = await convert(files, 'quaver');
		const end = picture(out, '4k/HitObjects/note-holdend-2.png');
		// The body ends in the middle of the picture. Notes are 80 wide.
		expect((end.height / end.width) * 80).toBeCloseTo(10);
		const middle = end.height / 2;
		expect(pixel(end, 8, 1)).toEqual(RED);
		expect(pixel(end, 8, middle - 1)).toEqual(RED);
		expect(pixel(end, 8, end.height - 1)[3]).toBe(0);
		expect(pixel(picture(out, '4k/HitObjects/note-holdbody-2.png'), 8, 8)).toEqual(GREEN);
	});

	it('goes a little over a solid body, since a gap between them would be a dark line', async () => {
		const below = async (body: Colour) => {
			const drawn = png(16, 4000, (_, y) => (y < 100 ? CLEAR : y < 105 ? RED : body));
			const { out } = await convert({ ...files, 'mania-note2L.png': drawn }, 'quaver');
			const end = picture(out, '4k/HitObjects/note-holdend-2.png');
			return pixel(end, 8, end.height / 2);
		};
		expect(await below(GREEN)).toEqual(GREEN);
		// On one that can be seen through, it would be a light line.
		expect((await below([0, 255, 0, 128]))[3]).toBe(0);
	});

	it('grows with the column, as the preview shows', async () => {
		const [, opened] = await open(files);
		const [four] = only(opened).layouts;
		const tuning = { ...four!.tuning, columnWidth: four!.tuning.columnWidth * 1.25 };
		const { out: wide } = await convert(files, 'quaver', { layouts: [{ keys: 4, tuning }] });
		const end = picture(wide, '4k/HitObjects/note-holdend-2.png');
		expect((end.height / end.width) * 80).toBeCloseTo(10);
	});

	it('leaves an end alone that has a picture', async () => {
		const own = png(80, 40, BLUE);
		const { out } = await convert({ ...files, 'mania-note2T.png': own }, 'quaver');
		const end = picture(out, '4k/HitObjects/note-holdend-2.png');
		expect([end.width, end.height]).toEqual([80, 40]);
		expect(pixel(end, 40, 20)).toEqual(BLUE);
	});

	it('is not lost behind an end in the colour of the lane', async () => {
		// As in osu!, the end only hides what is above the short hold.
		const lane = png(80, 40, [10, 20, 30, 255]);
		const { out } = await convert({ ...files, 'mania-note2T.png': lane }, 'quaver');
		const end = picture(out, '4k/HitObjects/note-holdend-2.png');
		expect(pixel(end, 8, 1)).toEqual(RED);
		expect(pixel(end, 8, end.height - 1)[3]).toBe(0);
	});

	it('stays hidden if the end in the colour of the lane covers it', async () => {
		const lane = png(80, 200, [10, 20, 30, 255]);
		const near = png(16, 4000, (_, y) => (y < 5 ? RED : GREEN));
		const { out } = await convert(
			{ ...files, 'mania-note2L.png': near, 'mania-note2T.png': lane },
			'quaver'
		);
		const end = picture(out, '4k/HitObjects/note-holdend-2.png');
		expect([end.width, end.height]).toEqual([80, 200]);
	});

	it('stays empty if the body starts as it goes on', async () => {
		const flat = png(16, 4000, (_, y) => (y < 100 ? CLEAR : GREEN));
		const { out } = await convert({ ...files, 'mania-note2L.png': flat }, 'quaver');
		const end = picture(out, '4k/HitObjects/note-holdend-2.png');
		expect(end.data.every((value) => value === 0)).toBe(true);
	});
});

describe('the preview of short holds', () => {
	const looks = async (files: Files, holds?: 'lazer' | 'stable' | 'tail' | 'full') => {
		const [session, opened] = await open({ ...osuSkin, ...files });
		return session.look(only(opened).id, 4, 0, holds);
	};
	const empty = png(80, 40, CLEAR);

	it('shows a body that is higher than osu!lazer shows any as high as the others', async () => {
		const body = (height: number, rows: number) =>
			looks({
				'mania-note2L.png': png(4, height, (_, y) => (y < rows ? CLEAR : GREEN)),
				'mania-note2T.png': empty
			});
		const [usual, high] = [await body(4000, 10), await body(40_000, 100)];
		expect(usual.columns[1]!.drop).toBeGreaterThan(0);
		expect(high.columns[1]!.drop).toBeCloseTo(usual.columns[1]!.drop!);
	});

	it('has the end on the body, and how much sooner the body stops', async () => {
		const look = await looks({ 'mania-note2L.png': capped, 'mania-note2T.png': empty });
		expect(look.percy).toBe(true);
		expect(look.columns[1]!.cap!.height).toBeCloseTo(41);
		expect(look.columns[1]!.drop).toBeCloseTo(861);
		expect([look.columns[0]!.cap, look.columns[0]!.drop]).toEqual([null, 0]);
	});

	it.each(['tail', 'full'] as const)('has it as the picture of the end for %s', async (holds) => {
		const look = await looks({ 'mania-note2L.png': capped, 'mania-note2T.png': empty }, holds);
		expect(look.percy).toBe(true);
		expect(look.columns[1]!.cap).toBeNull();
		expect(look.columns[1]!.drop).toBe(0);
		// The end is as high as it was drawn, 5, below where the middle of its own picture was.
		expect(look.columns[1]!.tail!.height).toBeCloseTo(holds === 'full' ? 30 : 10);
	});

	it('has every row of a body as one unit in osu!stable, from half a note above the beat', async () => {
		const files = { 'mania-note2L.png': capped, 'mania-note2T.png': empty };
		const [, column] = (await looks(files, 'stable')).columns;
		expect(column!.cap!.height).toBeCloseTo(5);
		// Down from the middle of an end of 40, where osu!lazer starts, on a note of 20.
		expect(column!.drop).toBeCloseTo(20 - 10 + 100 + 5);
		// There a high end in the colour of the lane does not reach the drawn one.
		const lane = png(80, 400, [10, 20, 30, 255]);
		const [, other] = (await looks({ ...files, 'mania-note2T.png': lane }, 'stable')).columns;
		expect(other!.drop).toBeCloseTo(200 - 10 + 100 + 5);
	});

	it('finds an end that osu!lazer stretches beyond the width of the column', async () => {
		const round = png(16, 4000, (_, y) => (y < 100 ? CLEAR : y < 140 ? RED : GREEN));
		const files = { 'mania-note2L.png': round, 'mania-note2T.png': empty };
		expect((await looks(files)).columns[1]!.cap!.height).toBeCloseTo(40 * 8.2);
		expect((await looks(files, 'tail')).columns[1]!.tail!.height).toBeCloseTo(80);
	});

	it('has the same full length whatever the height of an end in the colour of the lane', async () => {
		const height = async (tall: number, body: string) => {
			const lane = png(80, tall, [10, 20, 30, 255]);
			const files = { 'mania-note2L.png': body === 'capped' ? capped : png(16, 4000, GREEN) };
			const look = await looks({ ...files, 'mania-note2T.png': lane }, 'full');
			return look.columns[1]!.tail!.height;
		};
		expect(await height(400, 'capped')).toBeCloseTo(10);
		expect(await height(400, 'plain')).toBeLessThan(2);
	});

	it('says that other skins have none', async () => {
		const plain = png(16, 4000, GREEN);
		expect((await looks({})).percy).toBe(false);
		expect((await looks({ 'mania-note2L.png': plain })).percy).toBe(false);
		// What is drawn below an end of its own does not count.
		const under = png(16, 4000, (_, y) => (y < 5 ? RED : GREEN));
		expect((await looks({ 'mania-note2L.png': under })).percy).toBe(false);
	});

	it('knows an end in the colour of the lane', async () => {
		const lane = png(80, 40, [10, 20, 30, 255]);
		const plain = png(16, 4000, GREEN);
		const files = { 'mania-note2L.png': plain, 'mania-note2T.png': lane };
		expect((await looks(files)).percy).toBe(true);
	});
});

describe('missing and damaged files', () => {
	it('takes a skin without a skin.ini for one of the latest version, as osu! does', async () => {
		const files: Files = { ...osuSkin, 'mania-note2L.png': capped };
		delete files['skin.ini'];
		const height = async (more: Files) => {
			const { out } = await convert({ ...files, ...more }, 'quaver');
			return picture(out, '4k/HitObjects/note-holdbody-2.png').height;
		};
		// A piece of the long body, since it repeats from version 2.5 on.
		expect(await height({})).toBe(16);
		// Without a version in it, the file is one of version 1.
		expect(await height({ 'skin.ini': '[General]\nName: x\n' })).toBe(4000);
	});

	it('draws plain pictures instead of copying those of the game', async () => {
		for (const [files, target] of [
			[{ 'skin.ini': osuIni('[Mania]\nKeys: 4') }, 'quaver'],
			[{ 'skin.ini': '[4K]\nDefaultSkin = Circle' }, 'osu']
		] as [Files, Game][]) {
			const { out } = await convert(files, target);
			expect(out.size).toBeGreaterThan(10);
		}
	});

	it('takes a name without a file for an empty picture, as osu! does', async () => {
		const { out } = await convert(
			{
				'skin.ini': osuIni('[Mania]\nKeys: 4\nKeyImage0: null\nNoteImage0: null\nStageLeft: null')
			},
			'quaver'
		);
		const note = picture(out, '4k/HitObjects/note-hitobject-1.png');
		expect(note.data.every((value) => value === 0)).toBe(true);
		expect(pixel(picture(out, '4k/HitObjects/note-hitobject-2.png'), 128, 40)[3]).toBe(255);
	});

	it('clamps negative stage width and writes blank images for scale 0', async () => {
		for (const spacing of ['-40,-40,-40', '-100,-100,-100']) {
			const files = {
				'skin.ini': osuIni(
					`[Mania]\nKeys: 4\nColumnWidth: 30,30,30,30\nColumnSpacing: ${spacing}\n`
				),
				'mania-note1.png': png(32, 16, RED)
			};
			const negSpacing = await convert(files, 'quaver', {});
			const mask = picture(negSpacing.out, '4k/Stage/stage-bgmask.png');
			expect(mask.width).toBeLessThanOrEqual(16);
			expect(mask.height).toBeGreaterThanOrEqual(1);

			const malodyOut = await convert(files, 'malody', {});
			const cover = picture(malodyOut.out, 'cover.png');
			expect([cover.width, cover.height]).toEqual([256, 256]);
			const mui = new TextDecoder().decode(malodyOut.out.get('script-key-4K.mui'));
			expect(mui).not.toMatch(/NaN|Infinity|size=-/);
			const look = await malodyOut.session.look(malodyOut.info.id, 4, 0);
			expect(look.width).toBeGreaterThanOrEqual(1);
		}

		const zeroScale = await convert(
			{
				'skin.ini': '[4K]\nJudgementHitBurstScale = 0\nComboDisplayScale = 0\n',
				'4k/HitObjects/note-hitobject-1.png': png(32, 32, RED),
				'Judgements/judge-marv.png': png(32, 32, RED),
				'Numbers/combo-0.png': png(32, 32, RED)
			},
			'osu'
		);
		for (const file of [
			'mania-hit300g.png',
			'mania-hit300g@2x.png',
			'combo-0.png',
			'combo-0@2x.png'
		]) {
			const img = picture(zeroScale.out, file);
			expect([img.width, img.height], file).toEqual([1, 1]);
			expect(img.data[3], file).toBe(0);
		}
		expect(ini(zeroScale.out)).not.toMatch(/NaN|Infinity/);
	});

	it('leaves out broken pictures', async () => {
		const cut = (osuSkin['mania-stage-left.png'] as Uint8Array<ArrayBuffer>).slice(0, 60);
		const huge = png(4, 4, RED);
		new DataView(huge.buffer).setUint32(16, 200_000);
		const { out } = await convert(
			{
				...osuSkin,
				'mania-stage-left.png': cut,
				'mania-stage-right.png': huge,
				'mania-stage-hint.png': 'no picture'
			},
			'quaver'
		);
		expect(out.has('4k/Receptors/receptor-up-1.png')).toBe(true);
	});

	it('never writes outside of the skin or breaks its settings', async () => {
		const evil: Files = {
			...osuSkin,
			'skin.ini': osuIni(
				'[Mania]\nKeys: 4\nNoteImage0: ../../secret\nNoteImage1: C:/windows/x\nColumnWidth: 1e999,-5,NaN,99999999\nHitPosition: x'
			)
		};
		const { out, result } = await convert(evil, 'quaver', { name: 'A\r\n[4K]\nColumnSize = 1' });
		expect(ini(out)).toContain('Name = A [4K] ColumnSize = 1\r\n');
		expect(result.fileName).toBe('A [4K] ColumnSize = 1.qs');
		for (const path of out.keys()) expect(path).toMatch(/^[\w-]+(\/[\w@.-]+)*(\.\w+)?$/);
		expect(ini(out)).not.toMatch(/NaN|Infinity|undefined/);
	});

	it('cuts endless animations and absurd sheets', async () => {
		const frames = Object.fromEntries(
			Array.from({ length: 300 }, (_, i) => [`lightingL-${i}.png`, png(2, 2, RED)])
		);
		const { out } = await convert({ ...osuSkin, ...frames }, 'quaver');
		expect([...out.keys()]).toContain('4k/Lighting/holdlighting@1x240.png');
		const sheet = await convert(
			{ ...quaverSkin, '4k/Lighting/holdlighting@9999x9999.png': png(4, 4, RED) },
			'osu'
		);
		expect(sheet.out.has('skin.ini')).toBe(true);
	});

	it('takes a piece of a very long hold body', async () => {
		const long = png(16, 3000, (_, y) => (y < 1000 || y > 2000 ? RED : GREEN));
		const { out } = await convert({ ...osuSkin, 'mania-note2L.png': long }, 'quaver');
		const body = picture(out, '4k/HitObjects/note-holdbody-2.png');
		expect([body.width, body.height]).toEqual([16, 16]);
		expect(pixel(body, 8, 8)).toEqual([...GREEN]);
	});
});

describe('image headers', () => {
	it('reads PNG and JPEG sizes and nothing else', () => {
		expect(imageSize(upright(7, 9))).toEqual({ width: 7, height: 9, png: true });
		const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 2, 0xff, 0xc0, 0, 17, 8];
		const file = new Uint8Array([...jpeg, 0, 30, 0, 40, 3, 0, 0, 0]);
		expect(imageSize(file)).toEqual({ width: 40, height: 30, png: false });
		// Fill bytes (0xFF) and standalone markers (0xFF01, 0xFFD0) before SOF0.
		const padded = new Uint8Array([
			0xff, 0xd8, 0xff, 0xff, 0xff, 0x01, 0xff, 0xd0, 0xff, 0xff, 0xc0, 0, 17, 8, 0, 30, 0, 40, 3,
			0, 0, 0
		]);
		expect(imageSize(padded)).toEqual({ width: 40, height: 30, png: false });
		for (const cut of [0, 3, 8, 14, 20]) expect(imageSize(file.slice(0, cut))).toBeNull();
		expect(imageSize(new TextEncoder().encode('GIF89a and more text to be long'))).toBeNull();
		// A segment without a length or with length < 2 must not hang the search.
		expect(imageSize(new Uint8Array([0xff, 0xd8, ...Array(400).fill(0xff)]))).toBeNull();
		expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBeNull();
	});
});

describe('audit regressions', () => {
	it('CanvasPainter.check() rejects noisy canvas output and accepts clean output', async () => {
		const painter = new CanvasPainter();
		const spy = vi.spyOn(painter, 'average');
		try {
			spy.mockResolvedValueOnce([200, 100, 50, 255]);
			await expect(painter.check()).resolves.toBeUndefined();
			spy.mockResolvedValueOnce([150, 100, 50, 255]);
			await expect(painter.check()).rejects.toThrow(InputError);
			spy.mockResolvedValueOnce([150, 100, 50, 255]);
			await expect(painter.check()).rejects.toThrow(/tracking/i);
		} finally {
			spy.mockRestore();
		}
	});

	it('CanvasPainter closes replaced sheets after concurrent draws finish and on clear()', async () => {
		let nextId = 1;
		const closed: number[] = [];
		const gates: (() => void)[] = [];
		const fakeContext = {
			imageSmoothingQuality: 'high',
			save() {},
			restore() {},
			translate() {},
			scale() {},
			rotate() {},
			fillRect() {},
			beginPath() {},
			lineTo() {},
			fill() {},
			drawImage() {},
			globalAlpha: 1,
			globalCompositeOperation: 'source-over',
			fillStyle: ''
		};
		class FakeCanvas {
			width: number;
			height: number;
			constructor(width: number, height: number) {
				this.width = width;
				this.height = height;
			}
			getContext() {
				return fakeContext;
			}
			async convertToBlob() {
				return new Blob(['png']);
			}
		}
		const bitmap = (id: number) => ({
			id,
			width: 10,
			height: 10,
			close() {
				closed.push(id);
			}
		});
		const create = vi.fn((source: unknown) => {
			if (source instanceof Blob) {
				const id = nextId++;
				return new Promise((resolve) => {
					gates.push(() => resolve(bitmap(id)));
				});
			}
			return Promise.resolve(bitmap(nextId++));
		});
		vi.stubGlobal('OffscreenCanvas', FakeCanvas);
		vi.stubGlobal('createImageBitmap', create);
		try {
			const painter = new CanvasPainter();
			const fileA = new Blob(['a']);
			const fileB = new Blob(['b']);
			const artA = {
				name: 'a',
				width: 5,
				height: 5,
				density: 1,
				file: fileA,
				crop: { x: 0, y: 0 }
			};
			const artB = {
				name: 'b',
				width: 5,
				height: 5,
				density: 1,
				file: fileB,
				crop: { x: 0, y: 0 }
			};
			const p1 = painter.paint(5, 5, [{ art: artA, x: 0, y: 0, width: 5, height: 5 }]);
			const p2 = painter.paint(5, 5, [{ art: artB, x: 0, y: 0, width: 5, height: 5 }]);
			// Switching to sheet B while A is still decoding must not close A until p1 finishes.
			expect(closed).toEqual([]);
			gates[0]?.();
			gates[1]?.();
			await Promise.all([p1, p2]);
			expect(closed).toContain(1);
			painter.clear();
			await Promise.resolve();
			expect(closed).toContain(2);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('Output.paint does not collide cache entries shrunk from different source sizes', async () => {
		const calls: unknown[] = [];
		const painter = {
			paint: async (_w: number, _h: number, layers: unknown[]) => {
				calls.push(layers);
				return new Blob([String(calls.length)]);
			},
			bitmap: async () => {
				throw new Error('unused');
			},
			average: async () => [0, 0, 0, 0] as [number, number, number, number],
			pixels: async () => new Uint8ClampedArray()
		};
		const output = new Output(painter);
		const art = drawn('box', 'fill', [255, 0, 0, 255], 100, 100);
		const layer = { art, x: 0, y: 0, width: 1000, height: 1000 };
		await output.paint('a.png', 8192, 8192, [layer]);
		await output.paint('b.png', 16384, 16384, [layer]);
		expect(calls).toHaveLength(2);
	});

	it('Quaver [SharedK] scales apply when UseFallback is on and not when False', async () => {
		const makeFolder = (ini: string) =>
			new Folder(
				new Input(
					Object.entries({
						'skin.ini': ini,
						'Judgements/judge-marv.png': png(100, 40, RED),
						'Numbers/combo-0.png': png(20, 40, RED),
						'Numbers/score-0.png': png(20, 40, RED)
					}).map(([path, data]) => ({
						path,
						size: typeof data === 'string' ? data.length : data.length,
						read: async () => new Blob([data])
					}))
				),
				''
			);
		const onIni =
			'[SharedK]\nJudgementHitBurstScale = 123\nComboDisplayScale = 50\nScoreDisplayScale = 25\n';
		const on = await readQuaver(makeFolder(onIni), parseQuaverIni(onIni), [5]);
		expect(on.judgements.get('marvellous')?.height).toBe(123);
		expect(on.combo?.glyphs.get('0')?.height).toBe(20);
		expect(on.score?.glyphs.get('0')?.height).toBe(10);

		const offIni = `${onIni}[5K]\nUseFallback = False\n`;
		const off = await readQuaver(makeFolder(offIni), parseQuaverIni(offIni), [5]);
		expect(off.judgements.get('marvellous')?.height).toBe(100);
		expect(off.combo?.glyphs.get('0')?.height).toBe(18);
		expect(off.score?.glyphs.get('0')?.height).toBeCloseTo(7.2);
	});

	it('mixed-case skin folders produce a single skin', async () => {
		const [, opened] = await open({
			'MySkin/skin.ini': osuIni('Keys: 4\n'),
			'myskin/mania-note1.png': png(64, 32, RED)
		});
		expect(opened.skins).toHaveLength(1);
	});

	it('Malody frames above Number.MAX_SAFE_INTEGER return cleanly without hanging', async () => {
		const sources: Source[] = [
			{
				path: 'script-key-4k.mui',
				size: 64,
				read: async () => new Blob(['note-1\nframe=x/9007199254740992\n'])
			}
		];
		const result = await readMalody(new Folder(new Input(sources), ''), [4]);
		expect(result.refused).toHaveLength(1);
	});

	it('Output.paint sanitizes non-finite dimensions and writeQuaver skips non-positive heights', async () => {
		const seen: [number, number][] = [];
		const painter = {
			paint: async (w: number, h: number) => {
				seen.push([w, h]);
				return new Blob(['png']);
			},
			bitmap: async () => {
				throw new Error('unused');
			},
			average: async () => [0, 0, 0, 0] as [number, number, number, number],
			pixels: async () => new Uint8ClampedArray()
		};
		const output = new Output(painter);
		await output.paint('nan.png', NaN, Infinity, [
			{ art: drawn('a', 'fill', RED, 4, 4), x: 0, y: 0, width: Infinity, height: 4 }
		]);
		expect(seen).toEqual([[1, 1]]);

		const [, opened] = await open(osuSkin);
		const quaverOut = new Output(new NodePainter());
		const art = drawn('j', 'fill', RED, 16, 16);
		const badSkin: Skin = {
			game: 'osu',
			name: 'Bad',
			author: 'Test',
			layouts: [],
			judgements: new Map([
				['marvellous', { strip: { frames: [art], ms: 0 }, height: 0 }],
				['perfect', { strip: { frames: [art], ms: 50 }, height: -10 }]
			]),
			combo: { glyphs: new Map([['0', { art, height: 0 }]]), overlap: 0 },
			score: { glyphs: new Map([['0', { art, height: -5 }]]), overlap: 0 },
			extras: new Map(),
			sounds: new Map(),
			cursorCentred: true
		};
		expect(opened.skins).toHaveLength(1);
		await writeQuaver(badSkin, 'Bad', 'Test', quaverOut);
		const written = quaverOut.files.get('skin.ini') as string;
		expect(written).not.toMatch(/JudgementHitBurstScale|ComboDisplayScale|ScoreDisplayScale/);
		expect(written).not.toMatch(/NaN|Infinity/);
	});

	it('Skins.write accepts floor/ceil of fractional out-of-range tuning values', async () => {
		const [session, opened] = await open({
			...osuSkin,
			'skin.ini': osuIni('[Mania]\nKeys: 4\nHitPosition: 240.3\nColumnStart: 1000.6\n')
		});
		const info = only(opened);
		const own = info.layouts[0]!.tuning;
		const hitFloor = Math.floor(own.hitY);
		const centreCeil = Math.ceil(own.centre);
		await expect(
			session.convertSkin(
				request(info, 'quaver', {
					layouts: [{ keys: 4, tuning: { ...own, hitY: hitFloor, centre: centreCeil } }]
				})
			)
		).resolves.toBeDefined();
		await expect(
			session.convertSkin(
				request(info, 'quaver', {
					layouts: [{ keys: 4, tuning: { ...own, hitY: hitFloor - 1 } }]
				})
			)
		).rejects.toThrow('slider');
	});

	it('detects Quaver folders accurately and ranks manifests ahead of picture guesses', async () => {
		const note = png(16, 16, RED);
		const [, quaverRoot] = await open({
			'my4k/HitObjects/note-hitobject-1.png': note,
			'sub/4k/HitObjects/note-hitobject-1.png': note
		});
		expect(quaverRoot.skins.map((s) => s.folder)).toEqual(['sub']);

		const [, manifestQuaver] = await open({
			'mania-note1.png': note,
			'skin.ini': '[4K]\nColumnSize = 80\n',
			'4k/HitObjects/note-hitobject-1.png': note
		});
		expect(manifestQuaver.skins[0]?.game).toBe('quaver');

		const [, manifestEtterna] = await open({
			'mania-note1.png': note,
			'NoteSkin.lua':
				'local t = {}\nt.ButtonRedir = { Left = "Down", Down = "Down", Up = "Down", Right = "Down" }\nreturn t',
			'Down Tap Note.png': note
		});
		expect(manifestEtterna.skins[0]?.game).toBe('etterna');

		const [, manifestMalody] = await open({
			'mania-note1.png': note,
			'script-key-4K.mui':
				'@unit 768\nnote-[1-4]\n\tpos=400$80,768\n\tpos2=400$80,100\n\tsize=80,30\n\ttex=mania-note1.png\n'
		});
		expect(manifestMalody.skins[0]?.game).toBe('malody');
	});

	it('falls back on empty judgement name, ignores negative lighting widths, and scales animated judgement frames', async () => {
		const { out } = await convert(
			{
				...osuSkin,
				'lightingL-0.png': png(20, 20, GREEN),
				'skin.ini': osuIni(
					'[Mania]\nKeys: 4\nHit300g:\nLightingNWidth: -20,-20,-20,-20\nLightingLWidth: -10,-10,-10,-10\nColumnWidth: 50,50,50,50\n'
				)
			},
			'quaver'
		);
		expect(out.has('Judgements/judge-marv.png')).toBe(true);
		const qIni = ini(out);
		expect(qIni).toContain('HitLightingScale = 234');
		expect(qIni).toContain('HoldLightingScale = 234');

		const osuOut = new Output(new NodePainter());
		await writeOsu(
			{
				game: 'quaver',
				name: 'AnimJudge',
				author: 'Test',
				layouts: [],
				judgements: new Map([
					[
						'marvellous',
						{
							strip: {
								frames: [drawn('f0', 'fill', RED, 100, 100), drawn('f1', 'fill', BLUE, 100, 50)],
								ms: 50
							},
							height: 70
						}
					]
				]),
				combo: null,
				score: null,
				extras: new Map(),
				sounds: new Map(),
				cursorCentred: true
			},
			'AnimJudge',
			'Test',
			0,
			osuOut
		);
		const f0 = decode(
			new Uint8Array(await (osuOut.files.get('mania-hit300g-0.png') as Blob).arrayBuffer())
		);
		const f1 = decode(
			new Uint8Array(await (osuOut.files.get('mania-hit300g-1.png') as Blob).arrayBuffer())
		);
		expect(f0.height).toBe(100);
		expect(f1.height).toBe(50);
	});

	it('only reads frame 0 for osu! extras and stage elements', async () => {
		const extraFiles: Files = { ...osuSkin };
		for (let i = 0; i < 4; i++) {
			extraFiles[`cursor-${i}.png`] = png(16, 16, RED);
			extraFiles[`mania-stage-left-${i}.png`] = png(16, 16, RED);
		}
		const spy = vi.spyOn(Folder.prototype, 'art');
		try {
			await open(extraFiles);
			const read = spy.mock.calls.map(([path]) => path.toLowerCase());
			expect(read).toContain('cursor-0.png');
			expect(read).not.toContain('cursor-1.png');
			expect(read).toContain('mania-stage-left-0.png');
			expect(read).not.toContain('mania-stage-left-1.png');
		} finally {
			spy.mockRestore();
		}
	});

	it('CanvasPainter closes decoded ImageBitmap when drawImage throws', async () => {
		const closed: number[] = [];
		const fakeContext = {
			imageSmoothingQuality: 'high',
			save() {},
			restore() {},
			translate() {},
			scale() {},
			rotate() {},
			drawImage() {
				throw new Error('draw failed');
			},
			globalAlpha: 1
		};
		class FakeCanvas {
			width: number;
			height: number;
			constructor(width: number, height: number) {
				this.width = width;
				this.height = height;
			}
			getContext() {
				return fakeContext;
			}
		}
		vi.stubGlobal('OffscreenCanvas', FakeCanvas);
		vi.stubGlobal('createImageBitmap', async () => ({
			width: 4,
			height: 4,
			close() {
				closed.push(1);
			}
		}));
		try {
			const painter = new CanvasPainter();
			await expect(
				painter.paint(4, 4, [
					{
						art: { name: 'x', width: 4, height: 4, density: 1, file: new Blob(['png']) },
						x: 0,
						y: 0,
						width: 4,
						height: 4
					}
				])
			).rejects.toThrow('draw failed');
			expect(closed).toEqual([1]);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('Folder normalizes paths and caches across equivalent paths', async () => {
		const reads = vi.fn(async () => new Blob(['hello']));
		const folder = new Folder(new Input([{ path: 'Sub/File.txt', size: 5, read: reads }]), '');
		expect(folder.has('./sub\\file.txt')).toBe(true);
		expect(folder.has('../sub/file.txt')).toBe(false);
		expect(await folder.text('./sub//file.txt')).toBe('hello');
		expect(await folder.text('SUB/FILE.TXT')).toBe('hello');
		expect(reads).toHaveBeenCalledTimes(1);
		expect(await folder.text('../sub/file.txt')).toBeUndefined();
		expect(await folder.art('../sub/file.txt')).toBeNull();
	});

	it('Folder.art reads a 64 KB header slice before falling back for late JPEG SOF', async () => {
		const pngBytes = png(12, 8, RED);
		const bigPng = new Uint8Array(70_000);
		bigPng.set(pngBytes);
		const pngBlob = new Blob([bigPng]);
		const pngFullRead = vi.spyOn(pngBlob, 'arrayBuffer');
		const pngFolder = new Folder(
			new Input([{ path: 'big.png', size: bigPng.length, read: async () => pngBlob }]),
			''
		);
		const pngArt = await pngFolder.art('big.png');
		expect([pngArt?.width, pngArt?.height]).toEqual([12, 8]);
		expect(pngFullRead).not.toHaveBeenCalled();

		// JPEG with a comment/APP0 segment pushing SOF past 64 KB.
		const jpegParts = [0xff, 0xd8];
		for (let i = 0; i < 2; i++) {
			jpegParts.push(0xff, 0xe0, 0x90, 0x00, ...Array(0x9000 - 2).fill(0));
		}
		jpegParts.push(0xff, 0xc0, 0, 17, 8, 0, 30, 0, 40, 3, 0, 0, 0);
		const lateJpeg = new Uint8Array(jpegParts);
		const jpegBlob = new Blob([lateJpeg]);
		const jpegFullRead = vi.spyOn(jpegBlob, 'arrayBuffer');
		const jpegFolder = new Folder(
			new Input([{ path: 'late.jpg', size: lateJpeg.length, read: async () => jpegBlob }]),
			''
		);
		const jpegArt = await jpegFolder.art('late.jpg');
		expect([jpegArt?.width, jpegArt?.height]).toEqual([40, 30]);
		expect(jpegFullRead).toHaveBeenCalledTimes(1);
	});

	it('opening an osu! skin unpacks skin.ini only once', async () => {
		const spy = vi.spyOn(Folder.prototype, 'file');
		try {
			await open(osuSkin);
			const iniReads = spy.mock.calls.filter(([path]) => path.toLowerCase() === 'skin.ini');
			expect(iniReads).toHaveLength(1);
		} finally {
			spy.mockRestore();
		}
	});
});
