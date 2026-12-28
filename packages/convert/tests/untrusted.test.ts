import * as fc from 'fast-check';
import { describe, expect, test, vi } from 'vitest';
import { Budget, LIMITS, listArchive } from '../src/archive.ts';
import { Folder } from '../src/skin/folder.ts';
import { number } from '../src/skin/ini.ts';
import { Names, safeName, safePath } from '../src/paths.ts';
import { InputError } from '../src/types.ts';
import { Session } from '../src/session.ts';
import { Converter } from '../wasm/watari_maps.js';
import { open, request, sample, session, sets, zip, type Files } from './helpers.ts';
import { png } from './raster.ts';
import { vAsm, vPictures } from './skins.ts';

/** Changes a name in the raw archive, both times it occurs. */
async function renamed(file: Blob, from: string, to: string): Promise<Blob> {
	expect(to).toHaveLength(from.length);
	const text = Buffer.from(await file.arrayBuffer()).toString('latin1');
	return new Blob([Buffer.from(text.replaceAll(from, to), 'latin1')]);
}

describe('archives', () => {
	test('a path outside of the archive is refused alone', async () => {
		const file = await renamed(
			await zip({ ...sets.osu, 'xx/xx/evil.osu': sample('osu/mania_4k.osu') }),
			'xx/xx/evil.osu',
			'../../evil.osu'
		);
		const { songs, skipped } = await session().open([{ path: 'a.osz', file }]);
		expect(songs[0]!.charts).toHaveLength(2);
		expect(skipped).toEqual([
			{ name: '../../evil.osu', reason: 'Its path points outside of the archive.' }
		]);
	});

	test('a file that unpacks to more than the limit stops there', async () => {
		const bomb = await zip({ 'a.osu': new Uint8Array(3_000_000) });
		expect(bomb.size).toBeLessThan(10_000);
		const { sources } = await listArchive('a.zip', bomb);
		await expect(sources[0]!.read(1_000_000)).rejects.toThrow('too large');
		const small = await listArchive('a.zip', bomb, new Budget(2_000_000));
		await expect(small.sources[0]!.read()).rejects.toThrow('too large once unpacked');
	});

	test('too many files are refused', async () => {
		const files = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}`, 'x']));
		const limits = { ...LIMITS, entries: 5 };
		await expect(listArchive('a.zip', await zip(files), new Budget(), limits)).rejects.toThrow(
			'more than 5 files'
		);
	});

	test('a broken archive gives a clear error', async () => {
		const file = await zip(sets.osu);
		for (const broken of [file.slice(0, file.size / 2), new Blob(['no zip']), new Blob([])])
			await expect(session().open([{ path: 'a.osz', file: broken }])).rejects.toThrow(
				/^a\.osz is not a readable archive/
			);
	});

	test('names that every object has are not settings, and a fault in one skin stops no other', async () => {
		const skins = async (files: Files) => (await open(files, 'a.zip'))[1];
		const note = png(10, 10, [255, 0, 0, 255]);
		const osu = await skins({
			'skin.ini': '[constructor]\nKeys: 4\n[__proto__]\nKeys: 4\n[Mania]\nKeys: 4\n',
			'mania-note1.png': note
		});
		expect(osu.skins).toHaveLength(1);
		const quaver = await skins({
			'skin.ini': '[4K]\nDefaultSkin = constructor\nFlipNoteImagesOnUpscroll = constructor\n',
			'4k/HitObjects/note-hitobject-1.png': note
		});
		expect(quaver.skins).toHaveLength(1);

		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const fault = vi.spyOn(Folder.prototype, 'file').mockRejectedValueOnce(new TypeError('odd'));
		const both = await session().open([
			{ path: 'odd.osk', file: await zip({ 'skin.ini': '[Mania]\nKeys: 4\n' }) },
			{ path: 'good.osz', file: await zip(sets.osu) }
		]);
		expect(log).toHaveBeenCalledOnce();
		fault.mockRestore();
		log.mockRestore();
		expect(both.songs).toHaveLength(1);
		expect(both.skins).toHaveLength(0);
		expect(both.skipped).toEqual([
			{ name: 'odd.osk', reason: 'Watari ran into a fault of its own with this skin.' }
		]);
	});

	test('damaged media is left out, the rest is converted', async () => {
		const noise = Uint8Array.from({ length: 300 }, (_, i) => (i * i * 37) % 251);
		const file = await zip({ 'a.osu': sample('osu/mania_4k.osu'), 'audio.mp3': noise });
		const bytes = new Uint8Array(await file.arrayBuffer());
		const at = Buffer.from(bytes).indexOf('audio.mp3') + 100;
		bytes[at] = bytes[at]! ^ 0xff;
		const one = session();
		const { songs } = await one.open([{ path: 'a.osz', file: new Blob([bytes]) }]);
		const { file: out } = await one.convert(request(songs[0]!, 'quaver'));
		expect(out.size).toBeGreaterThan(0);
	});

	test('random damage never causes anything but a clear error', async () => {
		const original = new Uint8Array(await (await zip(sets.quaver)).arrayBuffer());
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.tuple(fc.nat(original.length - 1), fc.nat(255)), {
					minLength: 1,
					maxLength: 8
				}),
				async (changes) => {
					const bytes = original.slice();
					for (const [at, value] of changes) bytes[at] = value;
					try {
						const one = session();
						const { songs } = await one.open([{ path: 'a.qp', file: new Blob([bytes]) }]);
						for (const song of songs) await one.convert(request(song, 'etterna'));
					} catch (error) {
						expect(error).toBeInstanceOf(InputError);
					}
				}
			),
			{ numRuns: 300 }
		);
	});
});

describe('names', () => {
	test.each(['/etc/passwd', '..', 'a/../../b', 'C:\\x', '..\\x', '\\\\host\\x', 'a\0b', ''])(
		'%j is not a safe path',
		(path) => expect(safePath(path)).toBeNull()
	);

	test('a safe path is normalised', () => {
		expect(safePath('a\\b//./c.osu')).toBe('a/b/c.osu');
	});

	test('names are safe for every file system', () => {
		fc.assert(
			fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (text) => {
				const name = safeName(text, 'x');
				expect(name).not.toBe('');
				// eslint-disable-next-line no-control-regex
				expect(name).not.toMatch(/[\0-\x1f<>:"/\\|?*]|^\.|[. ]$/);
				expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(181);
				expect(safePath(name)).toBe(name);
			})
		);
		expect(safeName('CON', 'x')).toBe('_CON');
		expect(safeName('a\u202egpj.exe', 'x')).toBe('agpj.exe');
	});

	test('names never repeat', () => {
		const names = new Names();
		expect(['a.mp3', 'A.mp3', 'a.mp3'].map((name) => names.take(name))).toEqual([
			'a.mp3',
			'A (2).mp3',
			'a (3).mp3'
		]);
	});
});

test('skin.ini number parsing rejects long digit runs quickly', () => {
	const start = performance.now();
	expect(number(`${'1'.repeat(30_000)}x`)).toBeUndefined();
	expect(performance.now() - start).toBeLessThan(500);
	expect([number('42'), number('42.'), number('42.5'), number('.5'), number('-3.14')]).toEqual([
		42, 42, 42.5, 0.5, -3.14
	]);
});

test('hostile metadata stays inside the map', async () => {
	await fc.assert(
		fc.asyncProperty(fc.string({ unit: 'binary', maxLength: 60 }), async (title) => {
			const [from, { songs }] = await open(sets.osu);
			for (const target of ['quaver', 'etterna'] as const) {
				const edits = { title, titleOriginal: title, artist: title, artistOriginal: title };
				const { file, fileName } = await from.convert(request(songs[0]!, target, edits));
				const read = await session().open([{ path: fileName, file }]);
				expect(read.skipped).toEqual([]);
				expect(read.songs).toHaveLength(1);
				expect(read.songs[0]!.charts.map(({ notes }) => notes)).toEqual(
					songs[0]!.charts.map(({ notes }) => notes)
				);
			}
		}),
		{ numRuns: 100 }
	);
});

describe('skins for Malody V', () => {
	/** Painting would take most of the time, and is tested elsewhere. */
	const blank = new Blob([png(1, 1, [0, 0, 0, 255])]);
	const painter = {
		paint: async () => blank,
		bitmap: async () => ({ close() {} }) as ImageBitmap,
		average: async (): Promise<[number, number, number, number]> => [0, 0, 0, 255],
		pixels: async () => new Uint8ClampedArray()
	};
	const tried = async (asm: Uint8Array<ArrayBuffer>) => {
		const one = new Session(new Converter(), painter);
		const file = await zip({ ...vPictures, 'info.asm': asm });
		const { skins, skipped } = await one.open([{ path: 'a.msp', file }]);
		expect(skins.length + skipped.length).toBeGreaterThan(0);
		for (const { id, name, author, layouts } of skins) {
			const rest = { name, author, layouts, rhythm: 0 };
			for (const target of ['osu', 'quaver', 'etterna'] as const)
				await one.convertSkin({ skin: id, target, ...rest }).catch((error) => {
					expect(error).toBeInstanceOf(InputError);
				});
			await one.look(id, layouts[0]!.keys, 0);
		}
	};

	test('random damage never causes anything but a reason or a clear error', async () => {
		const original = vAsm();
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.tuple(fc.nat(original.length - 1), fc.nat(255)), {
					minLength: 1,
					maxLength: 8
				}),
				async (changes) => {
					const bytes = original.slice();
					for (const [at, value] of changes) bytes[at] = value;
					await tried(bytes);
				}
			),
			{ numRuns: 100 }
		);
	});

	test('nor do numbers that make no sense', async () => {
		const odd = fc.constantFrom(NaN, Infinity, -Infinity, 1e38, -1e38, 1e-38, -1, 0, 1, 1e5, 9e4);
		const whole = fc.constantFrom(-(2 ** 31), 2 ** 31 - 1, -161, -160, 0, 1500, 89, 90, 180);
		await fc.assert(
			fc.asyncProperty(odd, whole, whole, async (scale, angle, judgePos) => {
				await tried(vAsm({ stage: { scale, angle, judgePos, use3d: 1 } }));
			}),
			{ numRuns: 60 }
		);
	});
});
