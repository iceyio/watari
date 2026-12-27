import { describe, expect, test } from 'vitest';
import { parsePlist } from '../src/skin/atlas.ts';
import { parseMui, type Mui } from '../src/skin/mui.ts';
import { SCREEN_WIDTH } from '../src/skin/model.ts';

const parse = (files: string | Record<string, string>, keys = 4): Promise<Mui> => {
	const all = typeof files === 'string' ? { 'a/main.mui': files } : files;
	return parseMui(async (path) => all[path], 'a/main.mui', keys);
};
const point = async (text: string, name: string, key = 'pos') => {
	const { nodes } = await parse(text);
	const { x, y } = nodes.get(name)!.point(key)!;
	return [x, y].map((value) => Math.round(value * 1000) / 1000);
};
const W = Math.round(SCREEN_WIDTH * 1000) / 1000;

describe('places and sizes', () => {
	test('a bare number counts in @unit, which is 720 at first', async () => {
		expect(await point('a\npos=720,720', 'a')).toEqual([768, 768]);
		expect(await point('@unit 1080\na\n pos=108,1080', 'a')).toEqual([76.8, 768]);
	});

	test('percent, pixels and parts of the width', async () => {
		expect(await point('a\npos=50%,50%', 'a')).toEqual([Math.round(W * 500) / 1000, 384]);
		expect(await point('@unit 1080\na\npos=50%+54,100%-36px', 'a')).toEqual([721.067, 729.6]);
		expect(await point('a\npos=640w,36px', 'a')).toEqual([682.667, 38.4]);
		expect(await point('a\npos=20%+78+39,(10+20)*2/3', 'a')).toEqual([397.867, 21.333]);
	});

	test('one number stands for both sides', async () => {
		expect(await point('a\nsize=60', 'a', 'size')).toEqual([64, 64]);
	});

	test('what is no number is not given', async () => {
		const { nodes } = await parse('a\npos=foo,1\nsize=1,1');
		expect(nodes.get('a')!.point('pos')).toBeUndefined();
		expect(nodes.get('a')!.point('size')).toBeDefined();
		expect(nodes.get('a')!.point('size2')).toBeUndefined();
	});

	test('steps from node to node', async () => {
		const { nodes } = await parse('note-[1-4]\npos=30$60,720\nzindex=3$2\nopacity=40');
		const xs = [1, 2, 3, 4].map((n) => nodes.get(`note-${n}`)!.point('pos')!.x);
		expect(xs.map((x) => Math.round(x))).toEqual([32, 96, 160, 224]);
		expect(nodes.get('note-4')!.point('pos')!.y).toBe(768);
		expect([1, 2, 3].map((n) => nodes.get(`note-${n}`)!.number('zindex', 0))).toEqual([3, 5, 7]);
		expect(nodes.get('note-1')!.number('opacity', 100)).toBe(40);
		expect(nodes.get('note-1')!.number('rotate', 7)).toBe(7);
	});

	test('from the place of another node, or within one', async () => {
		expect(await point('a\npos=90,90\nb\npos=a 30,-30', 'b')).toEqual([128, 64]);
		expect(await point('a\npos=90,90\nb\npos2=a 30,0', 'b', 'pos2')).toEqual([128, 96]);
		expect(await point('_a\nsize=300,150\n_b\nparent=_a\npos=50%,100%', '_b')).toEqual([160, 160]);
	});
});

describe('nodes', () => {
	test('groups, and later changes to some of them', async () => {
		const { nodes } = await parse(
			'key-[1,3-5]\ntex=a.png\nKey-[3,4]\nTEX = b.png # why\n\tcolor=#ff0000'
		);
		expect([...nodes.keys()]).toEqual(['key-1', 'key-3', 'key-4', 'key-5']);
		expect(nodes.get('key-1')!.get('tex')).toBe('a.png');
		expect(nodes.get('key-3')!.get('tex')).toBe('b.png');
		expect(nodes.get('key-3')!.get('color')).toBe('#ff0000');
	});

	test('motions are no nodes, and @del takes one away', async () => {
		const { nodes } = await parse(':turn\nname=rotate,from=0\n_a\nmotion=turn\nb\n@del b');
		expect([...nodes.keys()]).toEqual(['_a']);
	});

	test('files are looked for from the folder of the script, and not outside of the skin', async () => {
		const { nodes } = await parse('a\ntex=x/b.png\nb\ntex=../c.png\nc\ntex=../../d.png');
		expect(nodes.get('a')!.path('tex')).toBe('a/x/b.png');
		expect(nodes.get('b')!.path('tex')).toBe('c.png');
		expect(nodes.get('c')!.path('tex')).toBeUndefined();
		expect(nodes.get('c')!.path('tex2')).toBeUndefined();
	});

	test('ranges above Number.MAX_SAFE_INTEGER are rejected without hanging', async () => {
		const { nodes } = await parse('a[9007199254740992]\nb[9007199254740992-9007199254740995]');
		expect(nodes.size).toBe(0);
	});
});

describe('directives', () => {
	test('@define', async () => {
		expect(await point('@define gap 9\na\npos={gap}+6,{gap}*2', 'a')).toEqual([16, 19.2]);
		const { nodes } = await parse('@define a {a}+1\nb\npos={a},1');
		expect(nodes.get('b')!.point('pos')).toBeUndefined();
	});

	test.each([
		['>1.5', true],
		['<1.5', false],
		['1.5', true],
		['phone', false],
		['windows', true],
		['4k', true],
		['7k', false]
	])('@if %s', async (condition, yes) => {
		const { nodes } = await parse(`@if ${condition}\na\n@if windows\n@endif\nb`);
		expect(nodes.has('a')).toBe(yes);
		expect(nodes.has('b')).toBe(true);
	});

	test('@include and @includex', async () => {
		const { nodes } = await parse({
			'a/main.mui': 'a\n@include my sub/b.mui\n@includex <1.5 no.mui\nc\n@includex >1.5 d.mui\ne',
			'a/my sub/b.mui': 'b\ntex=b.png',
			'a/d.mui': 'd'
		});
		expect([...nodes.keys()]).toEqual(['a', 'b', 'c', 'd']);
		expect(nodes.get('b')!.path('tex')).toBe('a/my sub/b.png');
	});

	test('scripts that include each other, are missing or are outside', async () => {
		const loop = await parse({
			'a/main.mui': 'a\n@include b.mui\nc',
			'a/b.mui': '@include main.mui'
		});
		expect([...loop.nodes.keys()]).toEqual(['a', 'c']);
		const outside = await parse('@include ../../x.mui\na\n@include /shared.mui\n@include none.mui');
		expect(outside.nodes.has('a')).toBe(true);
		const files: Record<string, string> = {
			'a/sub/main.mui': '@include ./../shared.mui\nmain',
			'a/shared.mui': 'shared'
		};
		const relative = await parseMui(async (path) => files[path], 'a/sub/main.mui', 4);
		expect([...relative.nodes.keys()]).toEqual(['shared', 'main']);
	});

	test('atlases, sounds, tilt, author and version', async () => {
		const flat = await parse('#Made by Someone\n@angle 40\n@texpack x/pack\n@best hit.wav\na');
		expect(flat).toMatchObject({ author: 'Someone', tilt: null, atlases: ['a/x/pack.plist'] });
		expect(flat.sounds.get('best')).toBe('a/hit.wav');
		expect((await parse('@apply 3d')).tilt).toBe(30);
		expect((await parse('@apply 3d\n@angle 0')).tilt).toBe(30);
		expect((await parse('@angle 45\n@apply 3d')).tilt).toBe(45);
		const newer = await parse('@version 4.0.0\na\n@version 9.0\nb');
		expect([...newer.nodes.keys()]).toEqual(['a']);
	});
});

test('limits', async () => {
	const wide = await parse('a\nnote-[1-999999]\nb');
	expect([...wide.nodes.keys()]).toEqual(['a', 'b']);
	const many = await parse(Array.from({ length: 10_000 }, (_, i) => `n${i}`).join('\n'));
	expect(many.nodes.size).toBe(6000);
	const long = await parse(`a-[1-1000]\n${'pos=1,1\n'.repeat(300)}b`);
	expect(long.nodes.has('b')).toBe(false);
	const deep = await parse(`a\npos=${'('.repeat(5000)}1,1`);
	expect(deep.nodes.get('a')!.point('pos')).toBeUndefined();
});

test('lines made to be slow are read at once', async () => {
	const long = 16_000;
	const lines = [
		`tex=a${' '.repeat(long)}b`,
		`@include ${'1'.repeat(long)}`,
		`@if ${'1'.repeat(long)}x`
	];
	const start = performance.now();
	for (const line of lines) await parse(`a\n${`${line}\n`.repeat(20)}`);
	parsePlist(`<${'a'.repeat(200_000)}`);
	// It took minutes before.
	expect(performance.now() - start).toBeLessThan(2000);
});

test('parsePlist handles empty dicts, invalid sizes and unknown entities', () => {
	const parsed = parsePlist(
		`<?xml version="1.0"?><plist><dict>
			<key>frames</key><dict>
				<key>empty.png</key><dict/>
				<key>bad.png</key><dict><key>frame</key><string>{{50,50},{-10,-10}}</string></dict>
				<key>badSource.png</key><dict><key>frame</key><string>{{0,0},{10,10}}</string><key>sourceSize</key><string>{-5,10}</string></dict>
				<key>good.png</key><dict><key>frame</key><string>{{0,0},{10,10}}</string></dict>
			</dict>
			<key>metadata</key><dict>
				<key>textureFileName</key><string>&toString;.png</string>
			</dict>
		</dict></plist>`
	);
	expect(parsed.image).toBe('&toString;.png');
	expect([...parsed.frames.keys()]).toEqual(['good.png']);
});

test('the length of a script counts each time it is included', async () => {
	const files = { 'a/main.mui': '@include b.mui\n'.repeat(50_000), 'a/b.mui': 'x'.repeat(1e6) };
	const start = performance.now();
	await parse(files);
	expect(performance.now() - start).toBeLessThan(2000);
});
