import { BlobReader, ZipReader } from '@zip.js/zip.js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Budget, listArchive } from '../src/archive.ts';
import { BatchFile, sweep } from '../src/batch.ts';
import { Session } from '../src/session.ts';
import {
	MAP_DEFAULTS,
	OWN_PICTURES,
	type ChartChange,
	type Game,
	type MalodyVersion
} from '../src/types.ts';
import { Converter } from '../wasm/watari_maps.js';
import {
	audio,
	image,
	mc,
	media,
	open,
	png,
	request,
	sample,
	session,
	sets,
	unzip,
	zip,
	type Files
} from './helpers.ts';
import { NodePainter } from './raster.ts';
import { quaverSkin } from './skins.ts';

const games: Game[] = ['osu', 'quaver', 'etterna', 'malody'];
const extensions = { osu: 'osz', quaver: 'qp', etterna: 'zip', malody: 'mcz' };
const latin = (bytes: Uint8Array) => String.fromCharCode(...bytes);

describe.each(games)('from %s', (source) => {
	test.each(games.filter((game) => game !== source))('to %s', async (target) => {
		const [from, { songs, skipped }] = await open(sets[source]);
		expect(skipped).toEqual([]);
		expect(songs).toHaveLength(1);
		expect(songs[0]!.charts.map(({ keys }) => keys)).toEqual([4, 7]);
		const result = await from.convert(request(songs[0]!, target));
		expect(result.fileName).toMatch(new RegExp(`\\.${extensions[target]}$`));

		// SharpCompress, which Quaver uses, unpacks the rest of the archive into files whose size follows
		// after their data.
		const entries = await new ZipReader(new BlobReader(result.file)).getEntries();
		expect(entries.filter(({ bitFlag }) => bitFlag?.dataDescriptor !== false)).toEqual([]);
		const files = await unzip(result.file);
		const paths = [...files.keys()];
		const at = (name: string) => files.get(paths.find((path) => path.endsWith(name))!);
		expect(at('audio.mp3')).toBe(latin(audio));
		expect(at('bg.jpg')).toBe(latin(image));
		// Etterna installs one top folder, and sets of Malody have one; the others want the maps at the root.
		const depth = { osu: 1, quaver: 1, etterna: 3, malody: 2 }[target];
		for (const path of paths) expect(path.split('/')).toHaveLength(depth);

		const again = session();
		const read = await again.open([{ path: result.fileName, file: result.file }]);
		expect(read.skipped).toEqual([]);
		const facts = (song: (typeof songs)[0]) =>
			song.charts.map(({ keys, name, notes, mines, audio, background }) => ({
				keys,
				name,
				notes: notes - (target === 'osu' || target === 'malody' ? mines : 0),
				audio,
				background
			}));
		expect(read.songs[0]!.game).toBe(target);
		expect(facts(read.songs[0]!)).toEqual(facts(songs[0]!));
		expect(again.notes(0).length).toBe(read.songs[0]!.charts[0]!.notes * 4);
	});
});

test('difficulties with their own audio keep it', async () => {
	const other = new Uint8Array([1, 1, 1]);
	const files = {
		'a.osu': sample('osu/mania_4k.osu'),
		'b.osu': sample('osu/mania_4k.osu').replace('audio.mp3', 'Slow.mp3'),
		...media,
		'slow.mp3': other
	};
	const [from, { songs }] = await open(files);
	const result = await from.convert(request(songs[0]!, 'etterna'));
	const written = await unzip(result.file);
	const text = [...written].find(([path]) => path.endsWith('.ssc'))![1];
	expect(text.match(/#MUSIC:.*;/g)).toEqual(['#MUSIC:audio.mp3;', '#MUSIC:slow.mp3;']);
	expect([...written.values()]).toContain(latin(other));
});

test('missing media does not stop the conversion', async () => {
	const [from, { songs }] = await open({ 'a.osu': sample('osu/mania_4k.osu') });
	const { file } = await from.convert(request(songs[0]!, 'quaver'));
	expect([...(await unzip(file)).keys()]).toHaveLength(1);
});

test('Etterna falls back to the first audio file of the folder', async () => {
	const files: Files = { ...sets.etterna, 'Pack/Song/other.ogg': audio };
	delete files['Pack/Song/audio.mp3'];
	const [from, { songs }] = await open(files);
	const { file } = await from.convert(request(songs[0]!, 'osu'));
	expect([...(await unzip(file)).keys()]).toContain('other.ogg');
});

test('Unicode reaches the file names and the maps', async () => {
	const map = sample('osu/mania_4k.osu')
		.replace('Title:Sample 4K', 'Title:渡り: a/b')
		.replace('audio.mp3', '音楽.mp3');
	const [from, { songs }] = await open({ 'フォルダ/a.osu': map, 'フォルダ/音楽.mp3': audio });
	const { fileName, file } = await from.convert(request(songs[0]!, 'quaver'));
	expect(fileName).toBe('Watari - 渡り_ a_b.qp');
	expect([...(await unzip(file)).keys()]).toEqual([
		'Watari - 渡り_ a_b [4K Sample].qua',
		'音楽.mp3'
	]);
});

test('keysounds are copied, whatever their extension', async () => {
	const files = {
		'a.osu': sample('osu/mania_hitsound.osu'),
		'key0.wav': audio,
		'key1.ogg': image,
		'key2.wav': audio
	};
	const [from, { songs }] = await open(files);
	const { file } = await from.convert(request(songs[0]!, 'quaver'));
	const written = await unzip(file);
	expect([...written.keys()].sort()).toEqual(
		['Watari - Keysounds [4K Keysounds].qua', 'key0.wav', 'key1.ogg', 'key2.wav'].sort()
	);
	const map = [...written.values()].find((text) => text.includes('CustomAudioSamples'))!;
	expect(map).toContain('key1.ogg');
	expect(map).not.toContain('key3');
});

test('a .ssc is used instead of the .sm next to it', async () => {
	const [, { songs, skipped }] = await open({
		...sets.etterna,
		'Pack/Song/a.sm': sample('stepmania/4k.sm'),
		'Pack/Other/b.sm': sample('stepmania/4k.sm')
	});
	expect(songs.map(({ folder }) => folder)).toEqual(['Pack/Song', 'Pack/Other']);
	expect(skipped).toEqual([
		{ name: 'Pack/Song/a.sm', reason: expect.stringContaining('.ssc') as string }
	]);
});

test('finds the background of a song as Etterna does when its file does not', async () => {
	const song = 'Pack/Song/a.ssc';
	const rest = { ...sets.etterna };
	delete rest['Pack/Song/bg.jpg'];
	const found = async (named: string, files: string[]) => {
		const text = String(sets.etterna[song]).replace('#BACKGROUND:bg.jpg', `#BACKGROUND:${named}`);
		const pictures = Object.fromEntries(files.map((name) => [`Pack/Song/${name}`, image]));
		const [from, { songs }] = await open({ ...rest, ...pictures, [song]: text });
		const written = await unzip((await from.convert(request(songs[0]!, 'osu'))).file);
		const [map] = [...written].filter(([path]) => path.endsWith('.osu')).map(([, text]) => text);
		const { background } = songs[0]!.charts[0]!;
		return { background, used: /^0,0,"(.*)"/m.exec(map!)?.[1], files: [...written.keys()] };
	};
	for (const [named, name] of [
		['', 'song-bg.jpg'],
		['gone.png', 'Song-BG.jpg'],
		['', 'My Background 2.png']
	] as const) {
		const { background, used, files } = await found(named, ['bn.jpg', 'bgm.jpg', name]);
		expect([background, used]).toEqual([name, name]);
		expect(files).toContain(name);
	}
	// What is there and named goes first, and other pictures are no background.
	expect((await found('own.jpg', ['a-bg.jpg', 'own.jpg'])).used).toBe('own.jpg');
	expect((await found('', ['bn.jpg', 'bgm.jpg'])).used).toBeUndefined();
});

test('other modes and key counts are listed with a reason', async () => {
	const [, { songs, skipped }] = await open({
		'a.osu': sample('osu/taiko.osu'),
		'b.osu': sample('osu/mania_4k.osu').replace('CircleSize:4', 'CircleSize:12')
	});
	expect(songs).toEqual([]);
	expect(skipped[0]!.reason).toContain('osu!taiko');
	expect(skipped[1]!.reason).toContain('12K');
	// They can be read, so the page does not count them as broken.
	expect(skipped.some(({ broken }) => broken)).toBe(false);
});

test('a .mcz opens, and leaves out the other modes of Malody', async () => {
	const [from, { songs, skipped }] = await open(
		{ '0/key.mc': mc(4), '0/ring.mc': mc(8, 6), '0/audio.mp3': audio },
		'set.mcz'
	);
	expect(songs.map(({ charts }) => charts.map(({ keys }) => keys))).toEqual([[4]]);
	expect(skipped).toEqual([{ name: '0/ring.mc', reason: expect.stringContaining('Ring') }]);
	const files = await unzip((await from.convert(request(songs[0]!, 'osu'))).file);
	const map = [...files].find(([path]) => path.endsWith('.osu'))![1];
	expect(map).toContain('AudioFilename: audio.mp3');
	// Beat 0 is at 500 ms, a quarter of a beat is 100 ms.
	expect(map).toMatch(/^64,192,600,1,/m);
	await expect(open({ 'a/set.mcz': 'zip', 'readme.txt': 'x' })).resolves.toMatchObject([
		{},
		{ skipped: [{ name: 'a/set.mcz', reason: expect.stringContaining('inside an archive') }] }
	]);
});

test('loose files work without an archive', async () => {
	const one = session();
	const { songs } = await one.open([
		{ path: 'a.osu', file: new Blob([sample('osu/mania_4k.osu')]) },
		{ path: 'audio.mp3', file: new Blob([audio]) }
	]);
	const { file } = await one.convert(request(songs[0]!, 'quaver'));
	expect([...(await unzip(file)).keys()]).toContain('audio.mp3');
});

test('edits are written', async () => {
	const [from, { songs }] = await open(sets.osu);
	const edits = { title: 'New', titleOriginal: 'New', creator: 'Me', offsetMs: 1000 };
	const { file, fileName } = await from.convert(
		request(songs[0]!, 'quaver', { ...edits, charts: [{ id: songs[0]!.charts[0]!.id, name: 'X' }] })
	);
	expect(fileName).toBe('Watari - New.qp');
	const map = [...(await unzip(file)).values()][0]!;
	expect(map).toContain('Title: New\n');
	expect(map).toContain('Creator: Me\n');
	expect(map).toContain('DifficultyName: X\n');
	expect(map).toContain('- StartTime: 1500\n  Lane: 1');
});

test('chosen and removed pictures are applied', async () => {
	const [from, { songs }] = await open(sets.osu);
	const background = { path: 'x/new.png', file: new Blob([png(2, 2)]) };
	const { file } = await from.convert(request(songs[0]!, 'quaver', { background, banner: null }));
	expect([...(await unzip(file)).keys()]).toContain('new.png');
	const removed = await from.convert(
		request(songs[0]!, 'quaver', { background: null, banner: null })
	);
	expect([...(await unzip(removed.file)).keys()]).not.toContain('bg.jpg');
});

test('only a PNG or JPEG of a sane size can be chosen', async () => {
	const [from, { songs }] = await open({ ...sets.osu, 'bg.jpg': png(60_000, 2) });
	for (const [data, message] of [
		[audio, 'new.png is not a PNG or JPEG picture.'],
		[png(30_000, 30_000), 'new.png is too large (30000 x 30000 pixels).']
	] as const) {
		const background = { path: 'new.png', file: new Blob([data]) };
		await expect(from.picture(background)).rejects.toThrow(message);
		await expect(from.convert(request(songs[0]!, 'quaver', { background }))).rejects.toThrow(
			message
		);
	}
	// What the map has is copied all the same, and only not shown.
	const { id } = songs[0]!.charts[0]!;
	expect(await from.picture({ chart: id, kind: 'background' })).toBeNull();
	const [bare, opened] = await open({ 'a.osu': sample('osu/mania_4k.osu') });
	await expect(
		bare.picture({ chart: opened.songs[0]!.charts[0]!.id, kind: 'background' })
	).rejects.toThrow('bg.jpg is missing');
});

test('Opus audio is refused, which has the header of OGG', async () => {
	const ogg = (codec: string) => {
		const data = new Uint8Array(64);
		data.set(new TextEncoder().encode('OggS'));
		data.set(new TextEncoder().encode(codec), 28);
		return { path: 'song.ogg', file: new Blob([data]) };
	};
	const [from] = await open(sets.osu);
	await expect(from.audio(ogg('OpusHead'))).rejects.toThrow('song.ogg is Opus audio');
	expect(await from.audio(ogg('\x01vorbis'))).toBeInstanceOf(Blob);
});

test('a file chosen for several difficulties is stored once', async () => {
	const [from, { songs }] = await open(sets.osu);
	const chosen = (lastModified: number) => ({
		path: 'new.mp3',
		file: new File([audio], 'new.mp3', { lastModified })
	});
	const audioOf = async (times: number[]) => {
		const charts = songs[0]!.charts.map(({ id, name }, i) => ({
			...{ id, name },
			audio: chosen(times[i]!)
		}));
		const { file } = await from.convert(request(songs[0]!, 'quaver', { charts }));
		return [...(await unzip(file)).keys()].filter((path) => path.endsWith('.mp3'));
	};
	expect(await audioOf([1, 1])).toEqual(['new.mp3']);
	expect(await audioOf([1, 2])).toEqual(['new.mp3', 'new (2).mp3']);
});

test('only MP3, OGG or WAV audio can be chosen, and .flac is ignored as fallback', async () => {
	const mp3Sync = new Uint8Array([0xff, 0xfb, 0x90, 0x64]);
	const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0]);
	const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
	const flac = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22]);

	const [from, { songs }] = await open(sets.osu);
	const chart = songs[0]!.charts[0]!;
	expect(await (await from.audio({ chart: chart.id }))?.arrayBuffer()).toEqual(audio.buffer);

	for (const [name, data, expectedExt] of [
		['track.wav', audio, 'mp3'],
		['raw.bin', mp3Sync, 'mp3'],
		['track.mp3', ogg, 'ogg'],
		['track.ogg', wav, 'wav']
	] as const) {
		const choice = { path: name, file: new Blob([data]) };
		expect(await from.audio(choice)).toBeInstanceOf(Blob);
		const { file } = await from.convert(request(songs[0]!, 'quaver', { audio: choice }));
		const expectedName = name.replace(/\.[^.]+$/, `.${expectedExt}`);
		expect([...(await unzip(file)).keys()]).toContain(expectedName);
	}

	for (const [name, data] of [
		['song.flac', flac],
		['notes.txt', new TextEncoder().encode('hello')]
	] as const) {
		const choice = { path: name, file: new Blob([data]) };
		await expect(from.audio(choice)).rejects.toThrow(
			`${name} is not an MP3, OGG or WAV audio file.`
		);
		await expect(from.convert(request(songs[0]!, 'quaver', { audio: choice }))).rejects.toThrow(
			`${name} is not an MP3, OGG or WAV audio file.`
		);
	}

	// .flac is not picked up by AUDIO fallback when the referenced audio file is missing.
	const [onlyFlac, opened] = await open({
		'a.osu': sample('osu/mania_4k.osu'),
		'other.flac': flac
	});
	expect(await onlyFlac.audio({ chart: opened.songs[0]!.charts[0]!.id })).toBeNull();
	const converted = await onlyFlac.convert(request(opened.songs[0]!, 'quaver'));
	expect([...(await unzip(converted.file)).keys()]).not.toContain('other.flac');
});

test('a song of the target game is refused', async () => {
	const [from, { songs }] = await open(sets.osu);
	await expect(from.convert(request(songs[0]!, 'osu'))).rejects.toThrow('already for this game');
});

const nine = sample('osu/mania_4k.osu')
	.replace('CircleSize:4', 'CircleSize:9')
	.replace('Version:4K Sample', 'Version:Nine');

test('difficulties with too many keys for Etterna are left out', async () => {
	const [from, { songs }] = await open({ ...sets.osu, '9.osu': nine });
	expect(songs[0]!.charts.map(({ keys }) => keys)).toEqual([4, 7, 9]);
	const { file } = await from.convert(request(songs[0]!, 'etterna'));
	const text = [...(await unzip(file))].find(([path]) => path.endsWith('.ssc'))![1];
	expect(text.match(/#STEPSTYPE:.*;/g)).toEqual([
		'#STEPSTYPE:dance-single;',
		'#STEPSTYPE:kb7-single;'
	]);
	const [only, alone] = await open({ '9.osu': nine });
	await expect(only.convert(request(alone.songs[0]!, 'etterna'))).rejects.toThrow('9 keys');
});

test('osu! finds pictures and sounds that had a comma in their name', async () => {
	const [from, { songs }] = await open({
		'a.qua': `AudioFile: a.mp3
BackgroundFile: One, two.jpg
Mode: Keys4
CustomAudioSamples:
- Path: "kick, hard.wav"
TimingPoints:
- StartTime: 0
  Bpm: 150
HitObjects:
- StartTime: 100
  Lane: 1
  KeySounds:
  - Sample: 1
    Volume: 80
`,
		'a.mp3': audio,
		'One, two.jpg': image,
		'kick, hard.wav': audio
	});
	const files = await unzip((await from.convert(request(songs[0]!, 'osu'))).file);
	const map = [...files].find(([path]) => path.endsWith('.osu'))![1];
	expect(map).toContain('0,0,"One_ two.jpg",0,0');
	expect(map).toContain(':kick_ hard.wav');
	expect([...files.keys()]).toEqual(expect.arrayContaining(['One_ two.jpg', 'kick_ hard.wav']));

	const background = { path: 'my, own.jpg', file: new Blob([png(8, 8)]) };
	const chosen = await from.convert(request(songs[0]!, 'osu', { background }));
	expect([...(await unzip(chosen.file)).keys()]).toContain('my_ own.png');
});

test('a file that cannot be read does not stop the others', async () => {
	const gone = new Blob(['x']);
	gone.slice = () =>
		({ arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }) as never;
	const { songs, skipped } = await session().open([
		{ path: 'gone.mp3', file: gone },
		{ path: 'a.osu', file: new Blob([sample('osu/mania_4k.osu')]) }
	]);
	expect(songs).toHaveLength(1);
	expect(skipped).toEqual([
		{ name: 'gone.mp3', reason: 'The browser cannot read this file.', broken: true }
	]);
});

test('Etterna skips unpacking later differing backgrounds and banners', async () => {
	const base = sample('quaver/4K.qua');
	const withPics = (name: string, bg: string, bn: string) =>
		base
			.replace(/DifficultyName:.*/, `DifficultyName: ${name}`)
			.replace(/BackgroundFile:.*/, `BackgroundFile: ${bg}`) + `\nBannerFile: ${bn}\n`;
	const files: Files = {
		'0.qua': withPics('None', '', ''),
		'1.qua': withPics('First', 'b1.jpg', 'bn1.jpg'),
		'2.qua': withPics('Second', 'b2.jpg', 'bn2.jpg'),
		'b1.jpg': image,
		'bn1.jpg': image,
		'b2.jpg': image,
		'bn2.jpg': image
	};
	const [from, { songs }] = await open(files);
	const { file } = await from.convert(request(songs[0]!, 'etterna'));
	const written = [...(await unzip(file)).keys()].map((path) => path.split('/').at(-1));
	expect(written).toContain('b1.jpg');
	expect(written).toContain('bn1.jpg');
	expect(written).not.toContain('b2.jpg');
	expect(written).not.toContain('bn2.jpg');
});

test('a banner of any difficulty comes before the background in Etterna', async () => {
	const base = sample('quaver/4K.qua').replace(/BackgroundFile:.*/, 'BackgroundFile: bg.jpg');
	const [from, { songs }] = await open({
		'0.qua': base,
		'1.qua': `${base}\nBannerFile: bn.jpg\n`,
		'bg.jpg': image,
		'bn.jpg': image
	});
	const { file } = await from.convert(request(songs[0]!, 'etterna'));
	const files = await unzip(file);
	const [, chart] = [...files].find(([path]) => path.endsWith('.ssc'))!;
	expect(chart).toContain('#BANNER:bn.jpg;');
});

test('a banner that is missing gives way to the background, and is still named without one', async () => {
	const map = `${sample('quaver/4K.qua').replace(/BackgroundFile:.*/, 'BackgroundFile: bg.jpg')}\nBannerFile: gone.jpg\n`;
	const [, both] = await open({ '0.qua': map, 'bg.jpg': image });
	expect(both.songs[0]!.charts[0]!.banner).toBeNull();
	const [, neither] = await open({ '0.qua': map });
	expect(neither.songs[0]!.charts[0]!.banner).toBe('gone.jpg');
});

test('audio to play says what is in it, whatever its name', async () => {
	const wav = Buffer.from('RIFF\0\0\0\0WAVEfmt ');
	const [from, { songs }] = await open({ 'a.osu': sample('osu/mania_4k.osu'), 'audio.mp3': wav });
	const blob = await from.audio({ chart: songs[0]!.charts[0]!.id });
	expect(blob!.type).toBe('audio/wav');
	expect(blob!.size).toBe(wav.length);
});

describe('what stops a batch', () => {
	afterEach(() => vi.unstubAllGlobals());

	test('is only called a lack of space if it is one', async () => {
		const batch = await BatchFile.create();
		await batch.add([{ path: 'a', data: 'x' }]);
		await expect(batch.add([{ path: 'a', data: 'x' }])).rejects.toThrow('already exists');
		// The archive is damaged from then on.
		await expect(batch.finish()).rejects.toThrow('already exists');
	});

	test.each(['an error', 'nothing written'])(
		'says so when the storage is full, with %s',
		async (how) => {
			const log = vi.spyOn(console, 'error').mockImplementation(() => {});
			const write = () => {
				if (how === 'an error') throw new DOMException('full', 'QuotaExceededError');
				return 0;
			};
			const handle = { createSyncAccessHandle: async () => ({ write, close() {}, flush() {} }) };
			const root = { getFileHandle: async () => handle, removeEntry: async () => {} };
			vi.stubGlobal('navigator', {
				storage: { getDirectory: async () => root },
				locks: { request: async (_: string, held: () => void) => held() }
			});
			const batch = await BatchFile.create();
			await expect(batch.add([{ path: 'a', data: new Blob(['x']) }])).rejects.toThrow(
				'There is no space left'
			);
			await batch.discard();
			log.mockRestore();
		}
	);

	test('rethrows non-quota errors from access.write instead of claiming no space left', async () => {
		for (const failure of [
			new DOMException('closed', 'InvalidStateError'),
			new TypeError('io failed')
		]) {
			const handle = {
				createSyncAccessHandle: async () => ({
					write: () => {
						throw failure;
					},
					close() {},
					flush() {}
				})
			};
			const root = { getFileHandle: async () => handle, removeEntry: async () => {} };
			vi.stubGlobal('navigator', {
				storage: { getDirectory: async () => root },
				locks: { request: async (_: string, held: () => void) => held() }
			});
			const batch = await BatchFile.create();
			await expect(batch.add([{ path: 'a', data: new Blob(['x']) }])).rejects.toBe(failure);
			await batch.discard();
		}
	});

	test.each([
		['a TypeError', new TypeError('broken'), TypeError],
		['QuotaExceededError', new DOMException('full', 'QuotaExceededError'), 'There is no space left']
	] as const)('classifies finish() failure from %s correctly', async (_, failure, expected) => {
		const handle = {
			createSyncAccessHandle: async () => ({
				write: (chunk: Uint8Array) => chunk.length,
				close() {},
				flush() {
					throw failure;
				}
			})
		};
		const root = { getFileHandle: async () => handle, removeEntry: async () => {} };
		vi.stubGlobal('navigator', {
			storage: { getDirectory: async () => root },
			locks: { request: async (_: string, held: () => void) => held() }
		});
		const batch = await BatchFile.create();
		await batch.add([{ path: 'a', data: new Blob(['x']) }]);
		if (typeof expected === 'string') await expect(batch.finish()).rejects.toThrow(expected);
		else await expect(batch.finish()).rejects.toBeInstanceOf(expected);
		await batch.discard();
	});

	test('releases the lock and removes the file when createSyncAccessHandle fails', async () => {
		const removed: string[] = [];
		let lockSettled = false;
		const root = {
			getFileHandle: async () => ({
				createSyncAccessHandle: async () => {
					throw new Error('denied');
				}
			}),
			removeEntry: async (name: string) => {
				removed.push(name);
			}
		};
		vi.stubGlobal('navigator', {
			storage: { getDirectory: async () => root },
			locks: {
				request: async (_: string, held: () => Promise<void>) => {
					await held();
					lockSettled = true;
				}
			}
		});
		const batch = await BatchFile.create();
		expect(removed).toHaveLength(1);
		expect(lockSettled).toBe(true);
		await batch.discard();
	});

	test('releases the lock on discard()', async () => {
		let lockSettled = false;
		const handle = {
			createSyncAccessHandle: async () => ({ write: () => 0, close() {}, flush() {} })
		};
		const root = { getFileHandle: async () => handle, removeEntry: async () => {} };
		vi.stubGlobal('navigator', {
			storage: { getDirectory: async () => root },
			locks: {
				request: async (_: string, held: () => Promise<void>) => {
					await held();
					lockSettled = true;
				}
			}
		});
		const batch = await BatchFile.create();
		expect(lockSettled).toBe(false);
		await batch.discard();
		expect(lockSettled).toBe(true);
	});

	test('keeps finished batches, which may still be downloading, and only gives up their locks', async () => {
		const created: string[] = [];
		const removed: string[] = [];
		const held = new Set<string>();
		const files = new Map<string, Uint8Array<ArrayBuffer>>();
		const root = {
			getFileHandle: async (name: string) => {
				created.push(name);
				files.set(name, new Uint8Array());
				return {
					createSyncAccessHandle: async () => ({
						write: (chunk: Uint8Array, opts?: { at?: number }) => {
							const prev = files.get(name)!;
							const at = opts?.at ?? prev.length;
							const next = new Uint8Array(Math.max(prev.length, at + chunk.length));
							next.set(prev);
							next.set(chunk, at);
							files.set(name, next);
							return chunk.length;
						},
						close() {},
						flush() {}
					}),
					getFile: async () => new Blob([files.get(name)!])
				};
			},
			removeEntry: async (name: string) => {
				removed.push(name);
				files.delete(name);
			}
		};
		vi.stubGlobal('navigator', {
			storage: { getDirectory: async () => root },
			locks: {
				request: async (name: string, callback: () => Promise<void>) => {
					held.add(name);
					await callback();
					held.delete(name);
				}
			}
		});

		const [from, opened] = await open(sets.osu);
		const runBatch = async () => {
			await from.startBatch('quaver', MAP_DEFAULTS);
			await from.addToBatch({ song: opened.songs[0]!.id });
			const finished = await from.finishBatch();
			expect(finished.file).not.toBeNull();
		};

		// Batch 1 is in use until batch 2 starts.
		await runBatch();
		expect(created).toHaveLength(1);
		expect(removed).toEqual([]);
		expect(held.has(created[0]!)).toBe(true);

		// Starting batch 2 leaves batch 1 to be swept.
		await from.startBatch('quaver', MAP_DEFAULTS);
		expect(held.has(created[0]!)).toBe(false);
		await from.addToBatch({ song: opened.songs[0]!.id });
		await from.finishBatch();
		expect(created).toHaveLength(2);
		expect(held.has(created[1]!)).toBe(true);

		// open() leaves batch 2.
		await from.open([{ path: 'a.osz', file: await zip(sets.osu) }]);
		expect(held.has(created[1]!)).toBe(false);

		// close() leaves batch 3 and is idempotent.
		await runBatch();
		expect(created).toHaveLength(3);
		expect(held.has(created[2]!)).toBe(true);
		await from.close();
		expect(held.size).toBe(0);
		await from.close();
		expect(removed).toEqual([]);

		// One that is not finished is of no use to anybody.
		await from.startBatch('quaver', MAP_DEFAULTS);
		await from.cancelBatch();
		expect(removed).toEqual([created[3]!]);
		expect(held.size).toBe(0);
	});

	test('opened charts count their holds and mines', async () => {
		const [, opened] = await open(sets.osu);
		const chart = opened.songs[0]!.charts[0]!;
		const lines = sample('osu/mania_4k.osu').split('[HitObjects]')[1]!.trim().split(/\r?\n/);
		expect(chart.notes).toBe(lines.length);
		expect(chart.holds).toBe(lines.filter((line) => Number(line.split(',')[3]) & 128).length);
		expect(chart.mines).toBe(0);
	});

	test('a difficulty can have its own source, tags and genre, but not in Etterna', async () => {
		const [from, { songs }] = await open(sets.osu);
		const [first, second] = songs[0]!.charts;
		const charts = [
			{ id: first!.id, name: 'A', source: 'Album', tags: 'one two', genre: 'Rock' },
			{ id: second!.id, name: 'B' }
		];
		const reread = async (target: Game) => {
			const { fileName, file } = await from.convert(
				request(songs[0]!, target, { charts, genre: 'Pop' })
			);
			const opened = await session().open([{ path: fileName, file }]);
			return opened.songs[0]!.charts.map(({ source, tags, genre }) => [source, tags, genre]);
		};
		expect(await reread('quaver')).toEqual([
			['Album', 'one two', 'Rock'],
			['', first!.tags, 'Pop']
		]);
		expect((await reread('etterna')).map(([, , genre]) => genre)).toEqual(['Pop', 'Pop']);
	});

	test('a difficulty can go without its background and banner, but not in Etterna', async () => {
		const [from, { songs }] = await open(sets.osu);
		const [first, second] = songs[0]!.charts;
		const charts: ChartChange[] = [
			{ id: first!.id, name: 'A', background: null, banner: null },
			{ id: second!.id, name: 'B' }
		];
		const reread = async (target: Game) => {
			const { fileName, file } = await from.convert(request(songs[0]!, target, { charts }));
			const opened = await session().open([{ path: fileName, file }]);
			return opened.songs[0]!.charts.map(({ background, banner }) => [background, banner]);
		};
		expect(await reread('quaver')).toEqual([
			[null, null],
			['bg.jpg', 'bg.jpg']
		]);
		for (const [background] of await reread('etterna')) expect(background).toBe('bg.jpg');
		// Without a banner of its own it keeps the background there if only that is removed.
		charts[0] = { id: first!.id, name: 'A', background: null };
		expect((await reread('quaver'))[0]).toEqual([null, 'bg.jpg']);
	});

	test('groups mixed-case song folders and skips .sm when .ssc exists', async () => {
		const ssc =
			'#TITLE:Test;\n#BPMS:0=120;\n#NOTEDATA:;\n#STEPSTYPE:dance-single;\n#DIFFICULTY:Challenge;\n#METER:1;\n#NOTES:\n1000\n0000\n0000\n0000\n;\n';
		const sm = sample('stepmania/4k.sm');
		const [, opened] = await open({
			'Song/chart.ssc': ssc,
			'song/chart.sm': sm,
			'SONG/audio.mp3': 'audio'
		});
		expect(opened.songs).toHaveLength(1);
		expect(opened.songs[0]?.folder).toBe('Song');
		expect(
			opened.skipped.some(
				(item) =>
					item.name.endsWith('song/chart.sm') && item.reason.includes('Its folder has a .ssc file')
			)
		).toBe(true);
	});

	test('sweep keeps unrelated, young and locked files and skips failing entries', async () => {
		const now = Date.now();
		const old = now - 2 * 60 * 60 * 1000;
		const removed: string[] = [];
		const list: [string, { getFile: () => Promise<{ lastModified: number }> }][] = [
			['other-file', { getFile: async () => ({ lastModified: old }) }],
			['watari-batch-young', { getFile: async () => ({ lastModified: now }) }],
			['watari-batch-locked', { getFile: async () => ({ lastModified: old }) }],
			[
				'watari-batch-bad',
				{
					getFile: async () => {
						throw new DOMException('busy', 'NoModificationAllowedError');
					}
				}
			],
			['watari-batch-old', { getFile: async () => ({ lastModified: old }) }]
		];
		const root = {
			async *entries() {
				yield* list;
			},
			removeEntry: async (name: string) => {
				removed.push(name);
			}
		};
		vi.stubGlobal('navigator', {
			storage: { getDirectory: async () => root },
			locks: { query: async () => ({ held: [{ name: 'watari-batch-locked' }] }) }
		});
		await sweep();
		expect(removed).toEqual(['watari-batch-old']);
	});
});

describe('a batch', () => {
	const inside = (folder: string, files: Files): Files =>
		Object.fromEntries(Object.entries(files).map(([path, data]) => [`${folder}/${path}`, data]));

	/** Two songs of the same name, one Etterna cannot hold, one for Quaver, and one damaged. */
	async function mixed() {
		const from = session();
		const inputs = [
			['pack.zip', { ...inside('One', sets.osu), ...inside('Two', sets.osu) }],
			['nine.osz', { '9.osu': nine }],
			['set.qp', sets.quaver]
		] as const;
		const opened = await from.open([
			...(await Promise.all(
				inputs.map(async ([path, files]) => ({ path, file: await zip(files) }))
			)),
			{ path: 'broken.osz', file: new Blob(['PK nothing']) }
		]);
		return { from, opened };
	}

	test('puts everything it can into one archive', async () => {
		const { from, opened } = await mixed();
		expect(opened.songs).toHaveLength(4);
		expect(opened.skipped).toEqual([expect.objectContaining({ name: 'broken.osz', broken: true })]);
		expect(opened.songs[0]!.bytes).toBe(audio.length + image.length);

		await from.startBatch('etterna', MAP_DEFAULTS);
		for (const { id } of opened.songs) await from.addToBatch({ song: id });
		const { file, entries, fileName } = await from.finishBatch();
		expect(fileName).toBe('Watari for Etterna.zip');
		expect(entries.map(({ problem }) => problem === null)).toEqual([true, true, false, true]);
		expect(entries[2]!.problem).toContain('9 keys');
		const folders = new Set(
			[...(await unzip(file!)).keys()].map((path) => path.split('/').slice(0, -1).join('/'))
		);
		const [first, second, third] = [...folders];
		expect(folders.size).toBe(3);
		expect(first).toMatch(/^Songs\/Watari\/Watari - /);
		expect(second).toBe(`${first} (2)`);
		expect(third).toMatch(/^Songs\/Watari\//);

		// Quaver gets a file for each song, which opens again.
		await from.startBatch('quaver', MAP_DEFAULTS);
		for (const { id } of opened.songs) await from.addToBatch({ song: id });
		const again = await from.finishBatch();
		expect(again.entries[3]!.problem).toContain('already for this game');
		const outer = await listArchive('x.zip', again.file!);
		expect(outer.sources.map(({ path }) => path.slice(-3))).toEqual(['.qp', '.qp', '.qp']);
		const one = await session().open([{ path: 'x.qp', file: await outer.sources[0]!.read() }]);
		expect(one.songs[0]!.charts).toHaveLength(2);
	});

	test('makes a .mcz of each map for Malody', async () => {
		const { from, opened } = await mixed();
		await from.startBatch('malody', MAP_DEFAULTS);
		for (const { id } of opened.songs) await from.addToBatch({ song: id });
		const { file, fileName } = await from.finishBatch();
		expect(fileName).toBe('Watari for Malody.zip');
		const { sources } = await listArchive('x.zip', file!);
		expect(sources.map(({ path }) => path.slice(-4))).toEqual(Array(4).fill('.mcz'));
	});

	/** Two skins of one name, each with 4K, 5K and 7K, and a song. */
	async function skins(malody?: MalodyVersion) {
		const from = new Session(new Converter(), new NodePainter());
		const file = await zip(quaverSkin);
		await from.open([
			{ path: 'a.qs', file },
			{ path: 'b.qs', file },
			{ path: 'c.osz', file: await zip(sets.osu) }
		]);
		await from.startBatch('malody', { ...MAP_DEFAULTS, malody });
		for (const item of [{ skin: 0 }, { skin: 1 }, { song: 0 }]) await from.addToBatch(item);
		const { file: made, entries } = await from.finishBatch();
		expect(entries.map(({ problem }) => problem)).toEqual([null, null, null]);
		const { sources } = await listArchive('x.zip', made!);
		return { sources, entries };
	}

	test('has a .msp of each key count for Malody V, and none replaces another', async () => {
		const { sources } = await skins('V');
		expect(sources.map(({ path }) => path)).toEqual([
			...['Sample 4K.msp', 'Sample 5K.msp', 'Sample 7K.msp'],
			...['Sample (2) 4K.msp', 'Sample (2) 5K.msp', 'Sample (2) 7K.msp'],
			expect.stringMatching(/\.mcz$/)
		]);
		for (const [i, name, keys] of [
			[2, 'Sample', 7],
			[3, 'Sample (2)', 4]
		] as const) {
			const again = await session().open([{ path: 'x.msp', file: await sources[i]!.read() }]);
			expect(again.skins).toMatchObject([{ name, layouts: [{ keys }] }]);
		}
	});

	test('has a .msz of each skin without a version', async () => {
		const { sources } = await skins();
		expect(sources.map(({ path }) => path).slice(0, 2)).toEqual(['Sample.msz', 'Sample (2).msz']);
	});

	test('uses what was changed about one of them, and leaves the others alone', async () => {
		const { from, opened } = await mixed();
		const [first, second] = opened.songs;
		const [chart] = first!.charts;
		await from.startBatch('quaver', MAP_DEFAULTS);
		const changes = {
			charts: [{ id: chart!.id, name: 'Mine' }],
			title: 'Changed',
			titleOriginal: 'Changed',
			artist: 'Someone',
			artistOriginal: 'Someone',
			creator: 'Me',
			offsetMs: 0,
			...OWN_PICTURES
		};
		await from.addToBatch({ song: first!.id, changes });
		await from.addToBatch({ song: second!.id });
		const { file } = await from.finishBatch();
		const outer = await listArchive('x.zip', file!);
		expect(outer.sources[0]!.path).toBe('Someone - Changed.qp');
		const read = async (i: number) =>
			(await session().open([{ path: 'x.qp', file: await outer.sources[i]!.read() }])).songs[0]!
				.charts;
		const changed = await read(0);
		expect(changed.map(({ name, creator }) => [name, creator])).toEqual([['Mine', 'Me']]);
		const kept = await read(1);
		expect(kept.map(({ name }) => name)).toEqual(second!.charts.map(({ name }) => name));
	});

	test('has no file when nothing worked, and can be cancelled', async () => {
		const { from, opened } = await mixed();
		await from.startBatch('quaver', MAP_DEFAULTS);
		await from.addToBatch({ song: opened.songs[3]!.id });
		expect((await from.finishBatch()).file).toBeNull();
		await from.startBatch('osu', MAP_DEFAULTS);
		await from.cancelBatch();
		await expect(from.finishBatch()).rejects.toThrow('Nothing is being converted');
	});

	test('does not add up what single songs unpack', async () => {
		const files = Object.fromEntries(
			[1, 2, 3].map((n) => [`${n}/a.osu`, sample('osu/mania_4k.osu')])
		);
		const big = new Uint8Array(3000);
		for (const n of [1, 2, 3]) Object.assign(files, { [`${n}/audio.mp3`]: big });
		const budget = new Budget(4000);
		const { sources } = await listArchive('x.zip', await zip(files), budget);
		const music = sources.filter(({ path }) => path.endsWith('.mp3'));
		for (const source of music) {
			budget.refill();
			await source.read();
		}
		await expect(music[0]!.read()).rejects.toThrow('too large once unpacked');
	});

	test('says how far reading is', async () => {
		const seen: number[][] = [];
		await session().open([{ path: 'a.osz', file: await zip(sets.osu) }], (...step) =>
			seen.push(step)
		);
		expect(seen).toEqual([
			[0, 2],
			[1, 2]
		]);
	});

	test('ignores cancelBatch for an older batch id', async () => {
		const { from, opened } = await mixed();
		const first = await from.startBatch('quaver', MAP_DEFAULTS);
		const second = await from.startBatch('quaver', MAP_DEFAULTS);
		expect(second).not.toBe(first);
		await from.cancelBatch(first);
		await from.addToBatch({ song: opened.songs[0]!.id });
		expect((await from.finishBatch()).file).not.toBeNull();
		const third = await from.startBatch('quaver', MAP_DEFAULTS);
		await from.cancelBatch(third);
		await expect(from.finishBatch()).rejects.toThrow('Nothing is being converted');
	});

	test('frees the converter once on close()', async () => {
		const converter = new Converter();
		const free = vi.spyOn(converter, 'free');
		const from = new Session(converter);
		await from.close();
		await from.close();
		expect(free).toHaveBeenCalledTimes(1);
	});

	test('reads PNG header without loading the whole picture', async () => {
		const big = new Uint8Array(70_000);
		big.set([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0,
			0x00, 0x10, 0, 0, 0x00, 0x10, 8, 6, 0, 0, 0, 0, 0, 0, 0
		]);
		const data = await zip({
			'a.osu': sample('osu/mania_4k.osu'),
			'bg.jpg': big
		});
		const from = session();
		const { songs } = await from.open([{ path: 'a.osz', file: data }]);
		const chart = songs[0]!.charts[0]!;
		const sizes: number[] = [];
		const real = Blob.prototype.arrayBuffer;
		const spy = vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function (this: Blob) {
			sizes.push(this.size);
			return real.call(this);
		});
		try {
			const found = await from.picture({ chart: chart.id, kind: 'background' });
			expect(found).not.toBeNull();
			expect(sizes.every((size) => size <= 65_536)).toBe(true);
		} finally {
			spy.mockRestore();
		}
	});
});
