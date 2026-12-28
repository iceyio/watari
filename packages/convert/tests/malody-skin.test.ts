import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js';
import { Converter } from '../wasm/watari_maps.js';
import { Session } from '../src/session.ts';
import { Files as Input, Folder } from '../src/skin/folder.ts';
import { malodyScripts, readMalody } from '../src/skin/malody-read.ts';
import {
	RANKS,
	SCREEN_WIDTH,
	stageWidth,
	type Art,
	type Layout,
	type Some
} from '../src/skin/model.ts';
import type { Game, Look, SkinInfo, SkinRequest } from '../src/types.ts';
import { zip, type Files } from './helpers.ts';
import { decode, NodePainter, pixel, png } from './raster.ts';
import {
	BLUE,
	CLEAR,
	GREEN,
	GRADES,
	GREY,
	malodyScript,
	malodySkin,
	osuIni,
	osuSkin,
	quaverSkin,
	RED,
	snapColour,
	upright
} from './skins.ts';

async function open(files: Files | Blob, name = 'skin.msz') {
	const session = new Session(new Converter(), new NodePainter());
	const file = files instanceof Blob ? files : await zip(files);
	return [session, await session.open([{ path: name, file }])] as const;
}

const request = (info: SkinInfo, target: Game, edits: Partial<SkinRequest> = {}): SkinRequest => ({
	...{ skin: info.id, target, name: info.name, author: info.author },
	...{ layouts: info.layouts, rhythm: 0 },
	...edits
});

/** What the reader makes of the files, without the rest of the converter. */
async function read(files: Files) {
	const sources = Object.entries(files).map(([path, data]) => {
		const blob = new Blob([data]);
		return { path, size: blob.size, read: async () => blob };
	});
	const folder = new Folder(new Input(sources), '');
	const keys = [...malodyScripts(folder).keys()].filter((count) => count <= 10);
	const { skin, refused } = await readMalody(folder, keys as Some<number>);
	return {
		skin: skin!,
		four: skin?.layouts.find((layout) => layout.keys === 4) as Layout,
		seven: skin?.layouts.find((layout) => layout.keys === 7) as Layout,
		refused
	};
}

/** The sample with changes at the end of its script, where they count. */
const changed = (more: string, files: Files = {}) =>
	read({ ...malodySkin, 'script-key-4K.mui': malodyScript(more), ...files });

const upper = ({ bottom, height }: { bottom: number; height: number }) => bottom - height;

async function painted(art: Art, width = art.width, height = art.height) {
	const layer = { art, x: 0, y: 0, width, height };
	const blob = await new NodePainter().paint(width, height, [layer]);
	const picture = decode(new Uint8Array(await blob.arrayBuffer()));
	return (x: number, y: number) =>
		pixel(picture, Math.floor(x * (width - 1)), Math.floor(y * (height - 1)));
}

describe('finding', () => {
	test('name, author and key counts', async () => {
		const [, { skins, skipped }] = await open(malodySkin);
		expect(skins).toHaveLength(1);
		expect(skins[0]).toMatchObject({ game: 'malody', name: 'Sample', author: 'Watari' });
		expect(skins[0]!.layouts.map(({ keys }) => keys)).toEqual([4, 7]);
		expect(skipped).toEqual([
			{ name: expect.stringContaining('12K'), reason: 'Watari converts 1K to 10K.' }
		]);
	});

	test('one folder down, whatever the case', async () => {
		const files = Object.fromEntries(
			Object.entries(malodySkin).map(([path, data]) => [`Ver 1.4/${path.toUpperCase()}`, data])
		);
		const [session, { skins }] = await open(files);
		expect(skins).toHaveLength(1);
		const look = await session.look(skins[0]!.id, 4, 0);
		expect(look.columns[0]!.note.image).not.toBeNull();
	});

	test.each(['utf-8', 'gbk'])('names in the archive in %s, which it does not say', async (code) => {
		const names = { 'utf-8': [0xe9, 0x9f, 0xb3, 0xe7, 0xac, 0xa6], gbk: [0xd2, 0xf4, 0xb7, 0xfb] };
		// Written with letters that take as much room, and then put in place of them.
		const bytes = names[code as 'gbk'];
		const stand = 'Q'.repeat(bytes.length);
		const files = {
			...malodySkin,
			'script-key-4K.mui': malodyScript('note-1\ntex=音符.png'),
			[`${stand}.png`]: png(80, 32, BLUE)
		};
		const archive = new Uint8Array(await (await zip(files)).arrayBuffer());
		const at = (from: number) =>
			archive.findIndex((_, i) => i >= from && bytes.every((_, n) => archive[i + n] === 0x51));
		for (let i = at(0); i >= 0; i = at(i + 1)) archive.set(bytes, i);
		// The mark for UTF-8 is off in both kinds of headers.
		const view = new DataView(archive.buffer);
		for (let i = 0; i + 10 < archive.length; i++) {
			const flags = { 0x504b0304: 6, 0x504b0102: 8 }[view.getUint32(i)];
			if (flags) view.setUint16(i + flags, view.getUint16(i + flags, true) & ~0x800, true);
		}
		const [session, { skins }] = await open(new Blob([archive]));
		const { file } = await session.convertSkin(request(skins[0]!, 'osu'));
		const [, again] = await open(file, 'x.zip');
		expect(again.skins).toHaveLength(1);
		const look = await session.look(skins[0]!.id, 4, 0);
		expect(look.columns[0]!.note.image).not.toBeNull();
	});

	test('scripts for other things do not hide a skin', async () => {
		const [, inside] = await open({
			'note.mui': 'note\n',
			...Object.fromEntries(
				Object.entries(malodySkin).map(([path, data]) => [`Skin/${path}`, data])
			)
		});
		expect(inside.skins.map(({ game }) => game)).toEqual(['malody']);
		const [, osu] = await open({ 'note.mui': 'note\n', ...osuSkin }, 'a.osk');
		expect(osu.skins.map(({ game }) => game)).toEqual(['osu']);
	});

	test('a skin without a layout for keys says so', async () => {
		const [, { skins, skipped }] = await open({ 'script-taiko.mui': 'note\n' });
		expect(skins).toEqual([]);
		expect(skipped).toHaveLength(1);
		expect(skipped[0]!.reason).toContain('has no layout for the Key mode');
	});

	test('the author from the script, and scripts in GBK', async () => {
		// The bytes of 音符.png in GBK.
		const [before, after] = malodyScript('note-1\ntex=@@').split('@@') as [string, string];
		const bytes = [0xd2, 0xf4, 0xb7, 0xfb, ...new TextEncoder().encode('.png')];
		const script = new Uint8Array([
			...new TextEncoder().encode(before),
			...bytes,
			...new TextEncoder().encode(after)
		]);
		const { skin, four } = await read({
			...malodySkin,
			'preview.json': '{"title":"A",}',
			'script-key-4K.mui': script,
			'音符.png': png(80, 32, BLUE)
		});
		expect(skin.author).toBe('Someone');
		expect(skin.name).toBe('');
		expect(four.columns[0]!.note[0].frames[0].name).toBe('音符.png');
	});
});

describe('places', () => {
	test('columns, hit line, judgements and combo', async () => {
		const { four, seven } = await read(malodySkin);
		expect(four.columns.map(({ width }) => width)).toEqual([100, 100, 100, 100]);
		for (const { gap } of four.columns.slice(0, 3)) expect(gap).toBeCloseTo(4);
		expect(four.hitY).toBeCloseTo(640);
		expect(four.noteBase).toBeCloseTo(100);
		expect(four.centre).toBeCloseTo(606 - SCREEN_WIDTH / 2);
		expect(four.judgementY).toBeCloseTo(468);
		expect(four.comboY).toBeCloseTo(268);
		expect(four).toMatchObject({ scroll: 'down', receptorsOnTop: false, bodyRepeats: false });
		const [column] = four.columns;
		expect(column!.receptor).toMatchObject({ height: 90 });
		expect(column!.receptor.bottom).toBeCloseTo(748);
		expect(column!.tapScale).toBeCloseTo(3);
		expect(four.light!.height).toBeCloseTo(300);
		expect(four.light!.bottom).toBeCloseTo(640);
		expect(four.glow.x).toBeCloseTo(0);
		expect(four.glow.y).toBeCloseTo(-20);
		// Up, as if it was turned over.
		expect(seven).toMatchObject({ scroll: 'up', receptorsOnTop: true, bodyRepeats: true });
		expect(seven.hitY).toBeCloseTo(668);
		expect(seven.columns[0]!.receptor.bottom).toBeCloseTo(768);
		expect(seven.judgementY).toBeCloseTo(468);
		expect(stageWidth(seven)).toBeCloseTo(420);
	});

	test('receptors of notes that go up are turned over with them', async () => {
		const { seven } = await read(malodySkin);
		const at = await painted(seven.columns[0]!.receptor.art);
		expect([at(0.5, 0), at(0.5, 1)]).toEqual([[...BLUE], [...RED]]);
		expect(seven.flipNotes).toBe(false);
	});

	test('a tilted stage stands straight, as wide as at the hit line', async () => {
		const { four } = await changed('@apply 3d\n@angle 30');
		// The camera of Malody, by hand for y = 128: 720 high, 120 of that.
		const [half, eye, angle] = [360, 720 / 1.1566, Math.PI / 6];
		const view = Math.atan(half / eye);
		const k = Math.cos(view) / Math.cos(view + angle);
		const near = 1 / (1 + (120 * k * Math.sin(angle)) / eye);
		const y = half + (k * 120 * Math.cos(angle) - half) * near;
		expect(four.hitY).toBeCloseTo(768 - (y * 768) / 720);
		expect(four.columns[0]!.width).toBeCloseTo(100 * near);
		expect(four.scroll).toBe('down');
	});

	test('fanned columns are as wide as at the hit line', async () => {
		const { four } = await changed('note-[1-4]\npos=600$10,768\nsize=20,8\nsize2=100,40');
		expect(four.columns[0]!.width).toBeCloseTo(100);
		expect(four.centre).toBeCloseTo(606 - SCREEN_WIDTH / 2);
	});

	test.each([
		['sideways', 'note-[1-4]\npos=2000,140', 'several directions'],
		['up and down', 'note-2\npos=554,0', 'several directions'],
		['on top of each other', 'note-[1-4]\npos=450,768\npos2=450,128', 'on top of each other'],
		['without a place', '@del note-3', 'no place for the notes of column 3'],
		['without a size', 'note-1\nsize=0.1,0.1', 'no size']
	])('notes %s are refused, and only for that key count', async (_, more, reason) => {
		const { skin, refused } = await changed(more);
		expect(skin.layouts.map(({ keys }) => keys)).toEqual([7]);
		expect(refused).toEqual([{ keys: 4, reason: expect.stringContaining(reason) }]);
	});
});

describe('notes and receptors', () => {
	test('head, body and end, and what stands in for them', async () => {
		const { four, seven } = await read(malodySkin);
		const names = ({ columns: [column] }: Layout) => [
			column!.note[0].frames[0].name,
			column!.head[0].frames[0].name,
			column!.body.frames[0].name,
			column!.tail?.name
		];
		expect(names(four)).toEqual(['note.png', 'head.png', 'body.png', 'end.png']);
		expect(names(seven)).toEqual(['note.png', 'note.png', 'body.png', 'note.png']);
		const { four: without } = await changed('note-1\ntex3=');
		expect(names(without)[3]).toBe('head.png');
		// Nothing to paint again.
		expect(four.columns[0]!.note[0].frames[0].parts).toBeUndefined();
	});

	test('the height is that of the script, not of the picture', async () => {
		const { four } = await changed('note-[1-4]\nsize=100,80');
		const [art] = four.columns[0]!.note[0].frames;
		expect(art.height / art.width).toBeCloseTo(0.8);
		const at = await painted(art);
		expect([at(0.5, 0), at(0.5, 1)]).toEqual([[...RED], [...BLUE]]);
	});

	test('a side of 0 follows the picture', async () => {
		const { four } = await changed('note-[1-4]\nsize2=100,0', { 'note.png': png(50, 25, RED) });
		const [art] = four.columns[0]!.note[0].frames;
		expect([art.width, art.height]).toEqual([50, 25]);
	});

	test('missing pictures are drawn plainly or stay empty', async () => {
		const { four } = await changed('note-1\ntex=none.png\ntex2=none.png\ntex5=\ntex3=');
		const [column] = four.columns;
		expect(column!.note[0].frames[0].shape).toBe('bar');
		expect(column!.note[0].frames[0].height / column!.note[0].frames[0].width).toBeCloseTo(0.4);
		expect(column!.body.frames[0].colour).toEqual([0, 0, 0, 0]);
	});

	test('a wide receptor is cut to its column, one beside the stage is left out', async () => {
		const striped = png(300, 90, (x) => (x < 100 ? RED : x < 200 ? GREEN : BLUE));
		const wide = await changed('key-1\npos=300,20\nsize=300,90', { 'key.png': striped });
		const at = await painted(wide.four.columns[0]!.receptor.art);
		expect([at(0, 0.5), at(1, 0.5)]).toEqual([[...GREEN], [...GREEN]]);
		const away = await changed('key-1\npos=100,20');
		expect(away.four.columns[0]!.receptor.art.name).toBe('blank');
	});
});

describe('settings of nodes', () => {
	test('keys that are turned, turned over, or see-through', async () => {
		const turned = await changed(
			'key-[1-4]\nanchor=4\npos=450$104,100\nsize=100,100\nrotate=0$90',
			{
				'key.png': upright(100, 100)
			}
		);
		const looks = await Promise.all(
			turned.four.columns.map(async ({ receptor }) => {
				const at = await painted(receptor.art);
				return [at(0.5, 0), at(0.5, 1), at(0, 0.5), at(1, 0.5)].map((colour) => String(colour));
			})
		);
		const [up, right, down, left] = looks;
		// Clockwise: what was above is on the right.
		expect(up!.slice(0, 2)).toEqual([String([...RED]), String([...BLUE])]);
		expect([right![3], right![2]]).toEqual([String([...RED]), String([...BLUE])]);
		expect(down!.slice(0, 2)).toEqual([String([...BLUE]), String([...RED])]);
		expect([left![2], left![3]]).toEqual([String([...RED]), String([...BLUE])]);

		const over = await changed('key-1\nflip=1\nopacity=50', { 'key.png': upright(100, 90) });
		const at = await painted(over.four.columns[0]!.receptor.art);
		expect(at(0.5, 0).slice(0, 3)).toEqual([...BLUE].slice(0, 3));
		expect(at(0.5, 0)[3]).toBeCloseTo(128, -1);
	});

	test('it turns around its anchor', async () => {
		// 200 by 40, lower left at 0,0 of the place. A quarter turn clockwise puts it under that.
		const { four } = await changed('key-1\nanchor=6\npos=430,300\nsize=200,40\nrotate=90');
		const { receptor } = four.columns[0]!;
		expect(receptor.height).toBeCloseTo(200);
		expect(receptor.bottom).toBeCloseTo(768 - 100);
	});

	test('columns of a huge size give pictures that can still be drawn', async () => {
		const wide = '\npos=40000$60000,768\npos2=40000$60000,128\nsize=50000,40';
		const { four } = await changed(`note-[1-4]${wide}\n_stage\npos=0,0\nsize=90000,768`);
		expect(Math.max(four.backdrop!.art.width, four.backdrop!.art.height)).toBeLessThanOrEqual(4096);
	});

	test('a border that is mirrored', async () => {
		const halves = png(30, 768, (x) => (x < 15 ? RED : BLUE));
		const { four } = await changed('_left\nflip=0', { 'left.png': halves });
		const at = await painted(four.left!.art);
		expect([at(0, 0.5), at(1, 0.5)]).toEqual([[...BLUE], [...RED]]);
	});

	test('holds of a single picture are cut out of the note', async () => {
		const { four } = await changed('note-[1-4]\ntype=1\npart=10,20', {
			'note.png': png(80, 32, (_, y) => (y < 10 ? RED : y < 20 ? GREEN : BLUE))
		});
		const [column] = four.columns;
		const [body] = column!.body.frames;
		expect([body.width, body.height]).toEqual([80, 10]);
		const at = await painted(body);
		expect([at(0.5, 0), at(0.5, 1)]).toEqual([[...GREEN], [...GREEN]]);
		expect(column!.head[0].frames[0].name).toBe('note.png');
		expect(column!.tail!.name).toBe('note.png');
	});

	test('columns without a light of hits get that of the others', async () => {
		for (const more of ['hit-4\nframe=', '@del hit-4']) {
			const { four } = await changed(more);
			for (const { tapScale } of four.columns) expect(tapScale).toBeCloseTo(3);
		}
		const { four } = await changed('@del hit-1\n@del hit-2\n@del hit-3\n@del hit-4');
		expect(four.tap).toBeNull();
	});
});

describe('atlases', () => {
	const plist = (frames: string) =>
		`<?xml version="1.0"?><!DOCTYPE plist><plist><dict><key>frames</key><dict>${frames}</dict>
		<key>metadata</key><dict><key>textureFileName</key><string>pack.png</string></dict></dict></plist>`;
	const frame = (name: string, rect: string, more = '') =>
		`<key>${name}</key><dict><key>frame</key><string>${rect}</string>${more}</dict>`;
	/** Red, green, blue and grey side by side, each 10 by 10. */
	const sheet = png(40, 10, (x) => GRADES[Math.floor(x / 10)]!);

	test('a frame is its part of the picture', async () => {
		const { four } = await changed('@texpack pack\nnote-[1-4]\nsize=100,100\ntex=in.png', {
			'pack.plist': plist(frame('In.png', '{{20,0},{10,10}}')),
			'pack.png': sheet
		});
		const at = await painted(four.columns[0]!.note[0].frames[0]);
		expect([at(0, 0), at(1, 1)]).toEqual([[...BLUE], [...BLUE]]);
	});

	test('one that lies on its side is turned back, with the edges that were cut off', async () => {
		// Clockwise in the atlas, so what was above is on the right.
		const { four } = await changed('note-[1-4]\nsize=100,200\ntex=in.png', {
			'pack.plist': plist(
				frame(
					'in.png',
					'{{0,0},{10,20}}',
					'<key>offset</key><string>{0,5}</string><key>rotated</key><true/><key>sourceSize</key><string>{20,40}</string>'
				)
			),
			'pack.png': sheet
		});
		const [art] = four.columns[0]!.note[0].frames;
		expect([art.width, art.height]).toEqual([20, 40]);
		const at = await painted(art);
		// 10 by 20 in the middle of 20 by 40, moved up by 5.
		expect(at(0.5, 0.2)).toEqual([...GREEN]);
		expect(at(0.5, 0.5)).toEqual([...RED]);
		expect(at(0.5, 0.05)[3]).toBe(0);
		expect(at(0.5, 0.8)[3]).toBe(0);
		expect(at(0.05, 0.3)[3]).toBe(0);
	});

	test('one outside of its picture is skipped, and a loose file goes first', async () => {
		const { four } = await changed('note-1\ntex=out.png', {
			'pack.plist': plist(
				frame('out.png', '{{35,0},{10,10}}') + frame('head.png', '{{0,0},{10,10}}')
			),
			'pack.png': sheet
		});
		expect(four.columns[0]!.note[0].frames[0].shape).toBe('bar');
		expect(four.columns[0]!.head[0].frames[0].name).toBe('head.png');
	});
});

describe('judgements, digits and the stage', () => {
	test.each([4, 7])('four judgements for six, as in %iK', async (keys) => {
		const other = `script-key-${11 - keys}K.mui`;
		const rest = Object.fromEntries(Object.entries(malodySkin).filter(([path]) => path !== other));
		const { skin } = await read(rest);
		const names = RANKS.map((rank) => skin.judgements.get(rank)!.strip.frames[0].name);
		expect(names).toEqual([0, 0, 1, 2, 2, 3].map((grade) => `judge-${grade}.png`));
		expect(skin.judgements.get('miss')!.height).toBeCloseTo(40);
	});

	test('single pictures of judgements all have the scale of the first', async () => {
		const { skin } = await read({ ...malodySkin, 'judge-3.png': png(100, 20, GREY) });
		expect(skin.judgements.get('great')!.height).toBeCloseTo(40);
		expect(skin.judgements.get('miss')!.height).toBeCloseTo(20);
	});

	test('digits, percent and dot', async () => {
		const { skin } = await read(malodySkin);
		expect(skin.combo!.glyphs.size).toBe(10);
		expect(skin.combo!.glyphs.get('0')!.height).toBeCloseTo(30);
		expect(skin.combo!.overlap).toBeCloseTo(1);
		expect(skin.score!.glyphs.get('percent')!.art.name).toBe('num-10.png');
		expect(skin.score!.glyphs.get('dot')!.art.name).toBe('num-11.png');
	});

	test('a combo beside the judgement goes above it, as the others have both in the middle', async () => {
		const { four } = await changed('judge-1\npos=500,300\nscore-combo\npos=700,305');
		expect(four.judgementY).toBeCloseTo(468);
		// Half of 40 and half of 30 above.
		expect(four.comboY).toBeCloseTo(433);
	});

	test('pictures of the stage go where the other games have them', async () => {
		const { four } = await read(malodySkin);
		const behind = await painted(four.backdrop!.art);
		expect([behind(0, 0), behind(1, 1)]).toEqual([[...GREY], [...GREY]]);
		// What is in front of the notes there goes behind them, 168 to 368 from the top.
		expect(behind(0.5, 0.3)).toEqual([...GREEN]);
		expect(four.left!.width).toBeCloseTo(30);
		expect(four.right!.width).toBeCloseTo(20);
		expect((await painted(four.left!.art))(0.5, 0.5)).toEqual([...RED]);
		expect((await painted(four.right!.art))(0.5, 0.5)).toEqual([...BLUE]);
		expect(four.hint!.height).toBeCloseTo(10);
		expect(four.hint!.y).toBeCloseTo(0);
		expect((await painted(four.hint!.art))(0.5, 0.5)).toEqual([...GREEN]);
	});

	test('sounds', async () => {
		const { skin } = await read(malodySkin);
		expect([...skin.sounds.keys()]).toEqual(['hit', 'miss']);
	});
});

describe('to the other games', () => {
	test.each(['osu', 'quaver'] as const)('%s has the same places', async (target) => {
		const [session, { skins }] = await open(malodySkin);
		const { file } = await session.convertSkin(request(skins[0]!, target));
		const [again, opened] = await open(file, 'x.zip');
		expect(opened.skins[0]).toMatchObject({ game: target, name: 'Sample', author: 'Watari' });
		for (const keys of [4, 7]) {
			const [before, after] = [
				await session.look(skins[0]!.id, keys, 0),
				await again.look(opened.skins[0]!.id, keys, 0)
			];
			for (const key of ['hitY', 'columnWidth'] as const)
				expect(Math.abs(after.tuning[key] - before.tuning[key]), key).toBeLessThan(1.7);
			for (const key of ['judgementY', 'comboY'] as const) {
				// Quaver has one place for both directions, where osu! turns it over.
				const turned = target === 'quaver' && before.tuning.scroll === 'up';
				const place = turned ? 768 - before.tuning[key] : before.tuning[key];
				expect(Math.abs(after.tuning[key] - place), key).toBeLessThan(1.7);
			}
			const [a, b] = [before.columns[0]!, after.columns[0]!];
			expect(Math.abs(a.note.height - b.note.height)).toBeLessThan(1.7);
			// osu! has receptors that reach down to the edge of the screen, so only their upper edge stays.
			expect(Math.abs(upper(a.receptor) - upper(b.receptor))).toBeLessThan(1.7);
			if (target === 'osu') expect(after.tuning.scroll).toBe(before.tuning.scroll);
		}
	});

	test('Etterna', async () => {
		const [session, { skins }] = await open(malodySkin);
		const { file } = await session.convertSkin(request(skins[0]!, 'etterna'));
		const [, opened] = await open(file, 'x.zip');
		expect(opened.skins[0]!.layouts.map(({ keys }) => keys)).toEqual([4, 7]);
	});
});

describe('from the other games', () => {
	const text = (files: Map<string, Uint8Array>, path: string) =>
		new TextDecoder().decode(files.get(path));

	async function contents(file: Blob): Promise<Map<string, Uint8Array>> {
		const files = new Map<string, Uint8Array>();
		for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
			if (!entry.directory) {
				const blob = await entry.getData(new BlobWriter());
				files.set(entry.filename, new Uint8Array(await blob.arrayBuffer()));
			}
		return files;
	}

	async function write(files: Files | Blob, name: string, edits: Partial<SkinRequest> = {}) {
		const [session, { skins }] = await open(files, name);
		const info = skins[0]!;
		const result = await session.convertSkin(request(info, 'malody', edits));
		const [again, opened] = await open(result.file);
		return {
			...{ session, info, again, back: opened.skins[0]!, skipped: opened.skipped },
			...{ fileName: result.fileName, out: await contents(result.file) }
		};
	}
	const osu = write(osuSkin, 'a.osk');
	const quaver = write(quaverSkin, 'a.qs');

	test('the files of a skin', async () => {
		const { out, fileName, skipped } = await osu;
		expect(fileName).toBe('Sample skin.msz');
		expect(skipped).toEqual([]);
		const about = JSON.parse(text(out, 'preview.json'));
		expect(about).toMatchObject({ title: 'Sample skin', creator: 'Watari', version: 1, mode: 0 });
		expect(out.has(about.cover)).toBe(true);
		for (const keys of [4, 7, 9]) {
			const script = text(out, `script-key-${keys}K.mui`);
			expect(script).toMatch(/^#Made by Watari\r?\n@version 4\.3\.7\r?\n@unit 768\r?\n/);
			for (let n = 1; n <= keys; n++)
				for (const node of ['note', 'key'])
					expect(script).toMatch(new RegExp(`^${node}-${n}\\s*$`, 'm'));
			expect(script).toMatch(/^touch\s*$/m);
			expect(script).toContain(`rect${keys}=`);
			expect(script).toMatch(/^bar\s*$/m);
			// How the game places colours without a picture is not known for sure.
			expect(script).not.toContain('type=2\r\n\tcolor');
			for (const [, file] of script.matchAll(/^\s*tex\d?=(.+?)\s*$/gm))
				expect(out.has(file!), file).toBe(true);
			for (const [, name, from, to] of script.matchAll(/^\s*frame\d?=(.+)\/(\d+)-(\d+)\s*$/gm))
				for (let n = Number(from); n <= Number(to); n++)
					expect(out.has(`${name}-${n}.png`), `${name}-${n}`).toBe(true);
		}
		for (const path of out.keys()) expect(path).toMatch(/^[\w.-]+$/);
	});

	test.each([
		['osu', 4],
		['osu', 7],
		['quaver', 4],
		['quaver', 7]
	] as const)('from %s, %iK keeps every place and size', async (from, keys) => {
		const { session, info, again, back } = await { osu, quaver }[from];
		const [before, after] = [
			await session.look(info.id, keys, 0),
			await again.look(back.id, keys, 0)
		];
		const measures = (look: Look) => {
			const [column] = look.columns;
			const { hitY, columnWidth, judgementY, comboY, spacing, centre } = look.tuning;
			return {
				...{ hitY, columnWidth, judgementY, comboY, spacing, centre },
				width: look.width,
				note: column!.note.height,
				head: column!.head.height,
				receptorTop: upper(column!.receptor),
				light: look.light?.height ?? 0,
				lightBottom: look.light?.bottom ?? 0,
				judgement: look.judgement!.height,
				digit: look.combo!.digits[0]!.height,
				left: look.left ? look.left.width + look.padding : 0
			};
		};
		const [a, b] = [measures(before), measures(after)];
		for (const key of Object.keys(a) as (keyof typeof a)[])
			expect(Math.abs(a[key] - b[key]), `${key}: ${a[key]} and ${b[key]}`).toBeLessThan(1);
		const { scroll, receptorsOnTop } = before.tuning;
		expect(after.tuning).toMatchObject({ scroll, receptorsOnTop });
	});

	/** The upper and lower edge of a picture that a node names, in the archive. */
	const ends = (files: Map<string, Uint8Array>, keys: number, node: string, key: string) => {
		const script = text(files, `script-key-${keys}K.mui`);
		const block = script.split(new RegExp(`^${node}\\s*$`, 'm'))[1]!.split(/^\S/m)[0]!;
		const picture = decode(files.get(new RegExp(`\\s${key}=(\\S+)`).exec(block)![1]!)!);
		return [pixel(picture, 2, 1), pixel(picture, 2, picture.height - 2)];
	};

	test('notes and ends are the right way up in both directions', async () => {
		const { out } = await osu;
		// osu! turns ends over when notes fall down, and notes when they go up.
		expect(ends(out, 4, 'note-1', 'tex')).toEqual([[...RED], [...BLUE]]);
		expect(ends(out, 4, 'note-1', 'tex3')).toEqual([[...BLUE], [...RED]]);
		expect(ends(out, 7, 'note-1', 'tex3')).toEqual([[...RED], [...BLUE]]);
		const files = { ...osuSkin, 'mania-note1.png': upright(80, 40) };
		const up = await write(files, 'a.osk');
		expect(ends(up.out, 7, 'note-1', 'tex')).toEqual([[...BLUE], [...RED]]);
		const kept = await write(
			{
				...files,
				'skin.ini': osuIni('[Mania]\nKeys: 7\nUpsideDown: 1\nNoteFlipWhenUpsideDown: 0\n')
			},
			'a.osk'
		);
		expect(ends(kept.out, 7, 'note-1', 'tex')).toEqual([[...RED], [...BLUE]]);
	});

	test('a pressed receptor that is lower than the other keeps its place', async () => {
		const { out } = await osu;
		const picture = decode(out.get('4k-key-1-down.png')!);
		// 100 of 120 pixels from the bottom, as in the source.
		expect(pixel(picture, 5, Math.round(picture.height * 0.12))[3]).toBe(0);
		expect(pixel(picture, 5, Math.round(picture.height * 0.22))).toEqual([...GREEN]);
	});

	test('a note and an end of other heights share one box, from the hit line on', async () => {
		const files = { ...osuSkin, 'mania-note1T.png': upright(80, 80) };
		const { again, back, out } = await write(files, 'a.osk');
		const script = text(out, 'script-key-4K.mui');
		// The game may not take 0 for a height, so there is always a number.
		expect(script).not.toMatch(/size2?=[\d.]+,0\s/);
		const [column] = (await again.look(back.id, 4, 0)).columns;
		expect(column!.note.height).toBeCloseTo(column!.width, 0);
		const seen = (key: string, keys: number) => {
			const picture = decode(
				out.get(
					new RegExp(`^note-1\\s[^]*?\\s${key}=(\\S+)`, 'm').exec(
						text(out, `script-key-${keys}K.mui`)
					)![1]!
				)!
			);
			return [0.1, 0.9].map((y) => pixel(picture, 4, Math.floor(picture.height * y))[3]);
		};
		expect(seen('tex', 4)).toEqual([0, 255]);
		expect(seen('tex3', 4)).toEqual([255, 255]);
		// Up, where the hit line is above.
		expect(seen('tex', 7)).toEqual([255, 0]);
	});

	test('short holds stay as they are, or get their full length', async () => {
		const files = {
			...osuSkin,
			'mania-note2L.png': png(16, 4000, (_, y) => (y < 100 ? CLEAR : y < 105 ? RED : GREEN)),
			'mania-note2T.png': png(80, 40, CLEAR)
		};
		const file = (out: Map<string, Uint8Array>, tex: string) => {
			const [, node = ''] = text(out, 'script-key-4K.mui').split(/^note-2\s*$/m);
			return decode(out.get(new RegExp(`\\b${tex}=(.+)`).exec(node)![1]!.trim())!);
		};
		const kept = await write(files, 'a.osk');
		expect(file(kept.out, 'tex2').height).toBe(4000);
		const full = await write(files, 'a.osk', { percy: 'full' });
		const body = file(full.out, 'tex2');
		expect([body.height, pixel(body, 8, 0), pixel(body, 8, 15)]).toEqual([16, GREEN, GREEN]);
		const end = file(full.out, 'tex3');
		// Bodies end in the middle of an end.
		expect(pixel(end, end.width / 2, Math.floor(end.height * 0.45))).toEqual(RED);
		expect(pixel(end, end.width / 2, Math.floor(end.height * 0.55))[3]).toBe(0);
	});

	test('hit lighting is added to what is behind it, as in osu!', async () => {
		const { out } = await osu;
		expect(text(out, 'script-key-4K.mui')).toMatch(/^hit-1\s[^]*?\sblend=1\s/m);
	});

	test('six judgements become four, in one box', async () => {
		const { out } = await osu;
		const script = text(out, 'script-key-4K.mui');
		expect(script).toMatch(/type=1\s+frame=judge\/0-3/);
		const sizes = [0, 1, 2, 3].map((i) => {
			const { width, height } = decode(out.get(`judge-${i}.png`)!);
			return width / height;
		});
		for (const size of sizes) expect(size).toBeCloseTo(sizes[0]!, 1);
	});

	test('animated judgements keep their frames, and a still one stays as long', async () => {
		const frames = Object.fromEntries(
			GRADES.slice(0, 3).map((colour, i) => [`mania-hit300g-${i}.png`, png(100, 60, colour)])
		);
		const { out } = await write({ ...osuSkin, ...frames }, 'a.osk');
		const script = text(out, 'script-key-4K.mui');
		expect(script).toMatch(/type=3\s+frame=judge1\/0-2\s+frame2=judge2\/0-2/);
		expect(script).toContain('interval=50');
	});

	test('coloured column lights are painted', async () => {
		const { out } = await quaver;
		const light = (n: number) => {
			const script = text(out, 'script-key-4K.mui');
			const name = new RegExp(`^press-${n}\\s[^]*?frame=(\\S+)/0-0`, 'm').exec(script)![1];
			return pixel(decode(out.get(`${name}-0.png`)!), 5, 5);
		};
		expect([light(1), light(2)]).toEqual([[...RED], [...GREEN]]);
	});

	test('the colour of a rhythm', async () => {
		const { out } = await write(quaverSkin, 'a.qs', { rhythm: 3 });
		const script = text(out, 'script-key-4K.mui');
		const name = /^note-2\s[^]*?tex=(\S+)/m.exec(script)![1]!;
		expect(pixel(decode(out.get(name)!), 16, 2)).toEqual([...snapColour(3)]);
	});

	test('a skin from Etterna, which has no judgements or digits', async () => {
		const [session, { skins }] = await open(quaverSkin, 'a.qs');
		const { file } = await session.convertSkin(request(skins[0]!, 'etterna'));
		const { back } = await write(file, 'a.zip');
		expect(back.layouts.map(({ keys }) => keys)).toEqual([4, 7]);
	});

	test('a name cannot add lines to a script', async () => {
		const name = 'A"\n@include x';
		const { out, back } = await write(osuSkin, 'a.osk', { name, author: name });
		expect(JSON.parse(text(out, 'preview.json')).title).toBe(back.name);
		expect(back.name).toContain('A"');
		expect(text(out, 'script-key-4K.mui')).not.toMatch(/^@include/m);
	});

	test('colours are pictures of their full size', async () => {
		const { out } = await osu;
		const { width, height } = decode(out.get('4k-column-1.png')!);
		expect([width, height]).toEqual([80, 768]);
	});
});

test('caps frame lookups, zero-padding length and stage decorations', async () => {
	const zeros = '0'.repeat(16_000);
	const manyMissing = Array.from(
		{ length: 1_200 },
		(_, i) => `_d${i}\nframe=x/${zeros}0-239\nsize=10,10\npos=683,384`
	).join('\n');
	const start = performance.now();
	const missing = await changed(manyMissing);
	expect(performance.now() - start).toBeLessThan(2000);
	expect(missing.four.keys).toBe(4);

	const manySolid = Array.from(
		{ length: 1_200 },
		(_, i) => `_s${i}\ntype=2\ncolor=#ff0000\nsize=100,100\npos=683,384\nzindex=0`
	).join('\n');
	const solid = await changed(manySolid);
	const added = solid.four.backdrop?.art.parts?.layers.filter(({ art }) =>
		art.name.startsWith('_s')
	);
	expect(added).toBeDefined();
	expect(added!.length).toBeGreaterThan(900);
	expect(added!.length).toBeLessThan(1_000);
	expect(solid.four.backdrop?.art.parts?.layers.length).toBeLessThanOrEqual(1_000);
});

test('drops digits with negative fsize without NaN', async () => {
	const { skin } = await changed('score-combo\npos=500,300\nfsize=0,-20\nframe=num/0-9');
	expect(skin.combo).toBeNull();
});

test('shrinks plist frame parts whose sourceSize exceeds 4096', async () => {
	const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
	<key>frames</key><dict>
		<key>atlas-note.png</key><dict>
			<key>frame</key><string>{{0,0},{64,64}}</string>
			<key>offset</key><string>{0,0}</string>
			<key>rotated</key><false/>
			<key>sourceSize</key><string>{8192,1024}</string>
		</dict>
	</dict>
	<key>metadata</key><dict><key>textureFileName</key><string>sheet.png</string></dict>
</dict></plist>`;
	const { four } = await read({
		...malodySkin,
		'atlas.plist': plist,
		'sheet.png': png(64, 64, RED),
		'script-key-4K.mui': malodyScript('@texpack atlas.plist\nnote-[1-4]\n\ttex=atlas-note.png\n')
	});
	const art = four.columns[0]!.note[0].frames[0];
	expect(art.width).toBeLessThanOrEqual(4096);
	expect(art.parts).toBeDefined();
	expect(art.parts!.width).toBeLessThanOrEqual(4096);
	expect(art.parts!.height).toBeLessThanOrEqual(4096);
	const cutArt = art.parts!.layers[0]!.art;
	expect(cutArt.parts?.width).toBe(4096);
	expect(cutArt.parts?.height).toBe(512);
});

test('hit-light scale divides by the shared first frame width', async () => {
	const { four } = await read({
		...malodySkin,
		'flash-0.png': png(20, 20, RED),
		'flash2-0.png': png(40, 20, GREEN),
		'script-key-4K.mui': malodyScript(
			'hit-1\nsize=100,100\nframe=flash/0-0\nhit-2\nsize=100,100\nframe=flash2/0-0'
		)
	});
	expect(four.columns[0]!.tapScale).toBeCloseTo(four.columns[1]!.tapScale, 5);
	expect(four.columns[0]!.tapScale).toBeCloseTo(5, 5);
});

/** Real skins, which are not part of the repository. `MALODY_SKINS` is a folder with .msz files. */
const samples = fileURLToPath(new URL('../../../reference/', import.meta.url));
const folder = process.env.MALODY_SKINS ?? samples;
const real = existsSync(folder)
	? readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) =>
			path.endsWith('.msz')
		)
	: [];

test.skipIf(real.length === 0).each(real)('%s can be converted', async (path) => {
	const file = new Blob([readFileSync(join(folder, path))]);
	// Painting takes a while without a browser, and is tested above.
	const blank = new Blob([png(1, 1, RED)]);
	const painter = {
		paint: async () => blank,
		bitmap: async () => ({ close() {} }) as ImageBitmap,
		average: async () => RED,
		pixels: async () => new Uint8ClampedArray()
	};
	const session = new Session(new Converter(), painter);
	const { skins } = await session.open([{ path, file }]);
	expect(skins.length).toBeGreaterThan(0);
	for (const info of skins)
		for (const target of ['osu', 'quaver', 'etterna'] as const) {
			if (target === 'etterna' && !info.layouts.some(({ keys }) => keys === 4 || keys === 7))
				continue;
			const { file } = await session.convertSkin(request(info, target));
			const [, opened] = await open(file, 'x.zip');
			expect(opened.skins).toHaveLength(1);
		}
});
