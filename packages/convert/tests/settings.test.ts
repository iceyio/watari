/** Every setting of the page, in every direction, read back from what was written. */
import { describe, expect, test } from 'vitest';
import { Converter } from '../wasm/watari_maps.js';
import { Session } from '../src/session.ts';
import { TUNABLE } from '../src/skin/model.ts';
import { isArchive, listArchive } from '../src/archive.ts';
import {
	InputError,
	skinKeys,
	type ConvertRequest,
	type Game,
	type InputFile,
	type MalodyVersion,
	type SkinInfo,
	type SkinRequest
} from '../src/types.ts';
import { open, png, request, sets, unzip, zip, type Files } from './helpers.ts';
import { NodePainter } from './raster.ts';
import { malodySkin, osuSkin, quaverSkin } from './skins.ts';

const games: Game[] = ['osu', 'quaver', 'etterna', 'malody'];
const directions = <G extends Game>(games: G[]) =>
	games.flatMap((from) => games.filter((to) => to !== from).map((to) => [from, to] as const));

describe.each(directions(games))('a map from %s to %s', (from, to) => {
	/** The difficulties in the result, 4K first, and when their first notes come. */
	async function convert(edits: Partial<ConvertRequest> = {}) {
		const [session, { songs }] = await open(sets[from]);
		const { file } = await session.convert(request(songs[0]!, to, edits));
		const again = new Session(new Converter());
		const opened = await again.open([{ path: `x.${to === 'etterna' ? 'zip' : 'osz'}`, file }]);
		const charts = opened.songs.flatMap(({ charts }) => charts).sort((a, b) => a.keys - b.keys);
		const files = await unzip(file);
		return {
			files,
			source: songs[0]!.charts,
			charts,
			first: charts.map(({ id }) => again.notes(id)[0]!)
		};
	}

	test('title and artist, in both scripts', async () => {
		const edits = { title: 'New', titleOriginal: '新', artist: 'Who', artistOriginal: '誰' };
		const { charts } = await convert(edits);
		expect(charts.length).toBeGreaterThan(0);
		// Quaver has one title.
		const originals = to === 'quaver' ? { titleOriginal: 'New', artistOriginal: 'Who' } : {};
		for (const chart of charts) expect(chart).toMatchObject({ ...edits, ...originals });
	});

	test('creator', async () => {
		const { charts } = await convert({ creator: 'Someone' });
		for (const { creator } of charts) expect(creator).toBe('Someone');
	});

	test('difficulties and their names', async () => {
		const { source } = await convert();
		for (const { id, keys } of source) {
			const { charts } = await convert({ charts: [{ id, name: 'Renamed' }] });
			expect(charts).toHaveLength(1);
			expect(charts[0]).toMatchObject({ keys, name: 'Renamed' });
		}
	});

	test('OD, HP and pack', async () => {
		const plain = await convert();
		const { files } = await convert({ od: 7.3, hp: 0, pack: 'My: pack' });
		if (to === 'osu')
			for (const text of files.values()) {
				if (!text.startsWith('osu file')) continue;
				expect(text).toContain('OverallDifficulty:7.3');
				expect(text).toContain('HPDrainRate:0');
			}
		else if (to === 'etterna')
			for (const path of files.keys()) expect(path).toMatch(/^My_ pack\/[^/]+\/[^/]+$/);
		else expect(files).toEqual(plain.files);
	});

	test('background and banner', async () => {
		const banners = to === 'quaver' || to === 'etterna';
		const file = new Blob([png(256, 80)]);
		const chosen = await convert({
			// The extension is wrong, and both have the same name.
			background: { path: 'new: one.jpg', file },
			banner: { path: 'new: one.jpg', file }
		});
		for (const chart of chosen.charts)
			expect(chart).toMatchObject({
				background: 'new_ one.png',
				banner: banners ? 'new_ one (2).png' : null
			});
		const names = [...chosen.files.keys()].map((path) => path.split('/').at(-1));
		expect(names).toContain('new_ one.png');
		expect(names.includes('new_ one (2).png')).toBe(banners);
		// The one of the map is not needed any more.
		expect(names).not.toContain('bg.jpg');

		// A map without a banner gets its background, whichever that is.
		const [own] = (await convert()).charts;
		expect(own).toMatchObject({ background: 'bg.jpg', banner: banners ? 'bg.jpg' : null });
		const both = await convert({ background: { path: 'one.png', file } });
		expect(both.charts[0]!.banner).toBe(banners ? 'one.png' : null);
		expect((await convert({ banner: null })).charts[0]!.banner).toBeNull();

		const kept = await convert({ background: null });
		for (const chart of kept.charts)
			expect(chart).toMatchObject({ background: null, banner: to === 'quaver' ? 'bg.jpg' : null });

		const removed = await convert({ background: null, banner: null });
		for (const chart of removed.charts)
			expect(chart).toMatchObject({ background: null, banner: null });
		expect([...removed.files.keys()].some((path) => path.endsWith('bg.jpg'))).toBe(false);
	});

	test('song audio replacement and removal', async () => {
		const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 9, 8, 7]);
		const replaced = await convert({
			audio: { path: 'new, track.wav', file: new Blob([mp3]) }
		});
		for (const chart of replaced.charts) expect(chart.audio).toBe('new_ track.mp3');
		const names = [...replaced.files.keys()].map((path) => path.split('/').at(-1));
		expect(names).toContain('new_ track.mp3');
		expect(names).not.toContain('audio.mp3');

		const removed = await convert({ audio: null });
		for (const chart of removed.charts) expect(chart.audio).toBe('');
		expect([...removed.files.keys()].some((path) => path.endsWith('audio.mp3'))).toBe(false);
	});

	test('per-difficulty media overrides', async () => {
		const plain = await convert();
		expect(plain.source.length).toBeGreaterThanOrEqual(2);
		const [firstSrc, secondSrc] = [...plain.source].sort((a, b) => a.keys - b.keys);
		const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
		const pic = new Blob([png(16, 16)]);
		const edited = await convert({
			charts: [
				{ id: firstSrc!.id, name: 'First' },
				{
					id: secondSrc!.id,
					name: 'Second',
					audio: { path: 'alt.mp3', file: new Blob([wav]) },
					background: { path: 'alt-bg.jpg', file: pic },
					banner: { path: 'alt-bn.jpg', file: pic }
				}
			]
		});
		const [c0, c1] = edited.charts;
		expect(c0!.audio).toBe('audio.mp3');
		expect(c1!.audio).toBe('alt.wav');
		const names = [...edited.files.keys()].map((path) => path.split('/').at(-1));
		expect(names).toEqual(expect.arrayContaining(['audio.mp3', 'alt.wav']));
		if (to === 'etterna') {
			const ssc = [...edited.files.values()].find((text) => text.startsWith('#VERSION:'))!;
			expect(ssc).toContain('#MUSIC:alt.wav;');
			expect(names).not.toContain('alt-bg.png');
			expect(names).not.toContain('alt-bn.png');
		} else {
			expect(c0!.background).toBe('bg.jpg');
			expect(c1!.background).toBe('alt-bg.png');
			expect(names).toContain('alt-bg.png');
			if (to === 'quaver') {
				expect(c1!.banner).toBe('alt-bn.png');
				expect(names).toContain('alt-bn.png');
			} else {
				expect(names).not.toContain('alt-bn.png');
			}
		}
	});

	test('offset', async () => {
		const { first } = await convert();
		for (const offsetMs of [100, -100]) {
			const moved = await convert({ offsetMs });
			expect(moved.first).toHaveLength(first.length);
			for (const [i, time] of moved.first.entries())
				expect(Math.abs(time - first[i]! - offsetMs)).toBeLessThanOrEqual(1);
		}
	});

	test('source, tags, genre and subtitle', async () => {
		const plain = await convert();
		const { charts, files } = await convert({
			source: 'Album X',
			tags: 'alpha beta',
			genre: 'Electronic',
			subtitle: 'Remix'
		});
		if (to === 'osu') {
			for (const chart of charts) {
				expect(chart.source).toBe('Album X');
				expect(chart.tags).toBe('alpha beta');
				expect(chart.genre).toBe('');
				expect(chart.subtitle).toBe('');
			}
		} else if (to === 'quaver') {
			for (const chart of charts) {
				expect(chart.source).toBe('Album X');
				expect(chart.tags).toBe('alpha beta');
				expect(chart.genre).toBe('Electronic');
				expect(chart.subtitle).toBe('');
			}
		} else if (to === 'etterna') {
			for (const chart of charts) {
				expect(chart.genre).toBe('Electronic');
				expect(chart.subtitle).toBe('Remix');
				expect(chart.source).toBe('');
				expect(chart.tags).toBe('');
			}
		} else {
			expect(files).toEqual(plain.files);
		}
	});

	test('previewMs set and cleared', async () => {
		const set = await convert({ previewMs: 12345 });
		for (const chart of set.charts) expect(chart.previewMs).toBe(12345);
		const cleared = await convert({ previewMs: null });
		for (const chart of cleared.charts) expect(chart.previewMs).toBeNull();
	});

	test('audioLeadInMs', async () => {
		const plain = await convert();
		const { charts, files } = await convert({ audioLeadInMs: 1500 });
		if (to === 'osu') {
			for (const chart of charts) expect(chart.audioLeadInMs).toBe(1500);
			for (const text of files.values()) {
				if (text.startsWith('osu file')) expect(text).toContain('AudioLeadIn: 1500');
			}
		} else {
			expect(files).toEqual(plain.files);
		}
	});

	test('svMode const', async () => {
		const { files } = await convert({ svMode: 'const' });
		if (to === 'osu') {
			for (const text of files.values()) {
				if (!text.startsWith('osu file')) continue;
				const timing = text
					.split('[TimingPoints]')[1]!
					.split('[HitObjects]')[0]!
					.trim()
					.split('\n')
					.filter(Boolean);
				const green = timing.filter((line) => line.split(',')[6] === '0');
				// Single-BPM sources need no compensating green lines; multi-BPM (Etterna) gets them.
				if (from !== 'etterna') expect(green).toHaveLength(0);
				else expect(green.length).toBeGreaterThan(0);
			}
		} else if (to === 'quaver') {
			for (const text of files.values()) {
				if (!text.includes('HitObjects:')) continue;
				expect(text).toContain('BPMDoesNotAffectScrollVelocity: true');
				expect(text).toContain('SliderVelocities: []');
			}
		} else if (to === 'etterna') {
			for (const text of files.values()) {
				if (!text.startsWith('#VERSION:')) continue;
				if (from !== 'etterna') expect(text).not.toContain('#SCROLLS:');
				else expect(text).toContain('#SCROLLS:');
			}
		} else {
			for (const text of files.values()) {
				if (!text.trim().startsWith('{')) continue;
				const parsed = JSON.parse(text) as { effect: { scroll?: number }[] };
				const scrolls = parsed.effect.filter((entry) => entry.scroll !== undefined);
				if (from !== 'etterna') expect(scrolls).toHaveLength(0);
				else expect(scrolls.length).toBeGreaterThan(0);
			}
		}
	});

	test('soundMode filters hitsounds and keysounds', async () => {
		const keySound = new Uint8Array([
			0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45
		]);
		const sourceFiles: Files =
			from === 'osu'
				? {
						'a.osu':
							'osu file format v14\n\n[General]\nAudioFilename: audio.mp3\nMode: 3\n\n[Metadata]\nTitle:S\nArtist:A\nVersion:4K\n\n[Difficulty]\nCircleSize:4\n\n[TimingPoints]\n0,500,4,1,0,100,1,0\n\n[HitObjects]\n64,192,500,1,2,0:0:0:80:kick.wav\n192,192,1000,1,8,0:0:0:0:\n',
						'audio.mp3': new Uint8Array([0x49, 0x44, 0x33, 4]),
						'kick.wav': keySound
					}
				: from === 'quaver'
					? {
							'a.qua':
								'AudioFile: audio.mp3\nMode: Keys4\nTitle: S\nArtist: A\nDifficultyName: 4K\nCustomAudioSamples:\n- Path: kick.wav\nTimingPoints:\n- StartTime: 0\n  Bpm: 120\nHitObjects:\n- StartTime: 500\n  Lane: 1\n  HitSound: Whistle\n  KeySounds:\n  - Sample: 1\n    Volume: 80\n- StartTime: 1000\n  Lane: 2\n  HitSound: Clap\n',
							'audio.mp3': new Uint8Array([0x49, 0x44, 0x33, 4]),
							'kick.wav': keySound
						}
					: from === 'malody'
						? {
								'0/a.mc': JSON.stringify({
									meta: {
										mode: 0,
										mode_ext: { column: 4 },
										version: '4K',
										song: { title: 'S', artist: 'A' }
									},
									time: [{ beat: [0, 0, 1], bpm: 120 }],
									note: [
										{ beat: [1, 0, 1], column: 0, sound: 'kick.wav', vol: 80 },
										{ beat: [0, 0, 1], type: 1, sound: 'audio.mp3', offset: 0 }
									]
								}),
								'0/audio.mp3': new Uint8Array([0x49, 0x44, 0x33, 4]),
								'0/kick.wav': keySound
							}
						: sets.etterna;

		const [session, { songs }] = await open(sourceFiles);
		for (const soundMode of ['both', 'hitsounds', 'keysounds', 'none'] as const) {
			const { file } = await session.convert(request(songs[0]!, to, { soundMode }));
			const files = await unzip(file);
			const hasKick = [...files.keys()].some((path) => path.endsWith('kick.wav'));
			const expectKs =
				to !== 'etterna' &&
				from !== 'etterna' &&
				(soundMode === 'both' || soundMode === 'keysounds');
			expect(hasKick, `${from}->${to} ${soundMode} kick.wav`).toBe(expectKs);

			if (to === 'osu') {
				const osuText = [...files.values()].find((t) => t.startsWith('osu file'))!;
				const objects = osuText.split('[HitObjects]')[1]!.trim().split('\n').filter(Boolean);
				const hsFlags = objects.map((line) => Number(line.split(',')[4]));
				const keepHs = soundMode === 'both' || soundMode === 'hitsounds';
				if ((from === 'osu' || from === 'quaver') && keepHs)
					expect(hsFlags.some((flag) => flag !== 0)).toBe(true);
				else expect(hsFlags.every((flag) => flag === 0)).toBe(true);
			} else if (to === 'quaver') {
				const quaText = [...files.values()].find((t) => t.includes('HitObjects:'))!;
				const keepHs = soundMode === 'both' || soundMode === 'hitsounds';
				if ((from === 'osu' || from === 'quaver') && keepHs)
					expect(quaText).toMatch(/HitSound: (Whistle|Clap)/);
				else expect(quaText).not.toMatch(/HitSound:/);
			}
		}
	});

	test('per-difficulty overrides', async () => {
		const plain = await convert();
		expect(plain.source.length).toBeGreaterThanOrEqual(2);
		const [firstSrc, secondSrc] = [...plain.source].sort((a, b) => a.keys - b.keys);
		const edited = await convert({
			od: 8,
			hp: 7,
			creator: 'SongCreator',
			offsetMs: 0,
			previewMs: 4000,
			charts: [
				{ id: firstSrc!.id, name: 'First' },
				{
					id: secondSrc!.id,
					name: 'Second',
					creator: 'DiffCreator',
					od: 6,
					hp: 5.5,
					offsetMs: 250,
					previewMs: 9000
				}
			]
		});
		const [c0, c1] = edited.charts;
		expect(c0!.creator).toBe('SongCreator');
		expect(c1!.creator).toBe('DiffCreator');
		expect(Math.abs(edited.first[0]! - plain.first[0]!)).toBeLessThanOrEqual(1);
		expect(Math.abs(edited.first[1]! - plain.first[1]! - 250)).toBeLessThanOrEqual(1);
		if (to === 'osu') {
			expect(c0!.od).toBeCloseTo(8);
			expect(c0!.hp).toBeCloseTo(7);
			expect(c1!.od).toBeCloseTo(6);
			expect(c1!.hp).toBeCloseTo(5.5);
		}
		if (to === 'etterna') {
			expect(c0!.previewMs).toBe(4000);
			expect(c1!.previewMs).toBe(4000);
		} else {
			expect(c0!.previewMs).toBe(4000);
			expect(c1!.previewMs).toBe(9000);
		}
		// Etterna has one for the song, also if the first difficulty has its own from another game.
		const leading = await convert({
			previewMs: 4000,
			charts: [
				{ id: firstSrc!.id, name: 'First', previewMs: 9000 },
				{ id: secondSrc!.id, name: 'Second' }
			]
		});
		expect(leading.charts[0]!.previewMs).toBe(to === 'etterna' ? 4000 : 9000);
	});

	test('batch defaults and per-song overrides', async () => {
		const [session, { songs }] = await open(sets[from]);
		const [song] = songs;
		const base = song!.charts[0]!;
		const settings = {
			od: 6.5,
			hp: 5,
			audioLeadInMs: 800,
			pack: 'BatchPack',
			svMode: 'const' as const,
			soundMode: 'none' as const
		};
		await session.startBatch(to, settings);
		await session.addToBatch({ song: song!.id });
		const { file } = await session.finishBatch();
		const files = await unzip(file!);
		if (to === 'osu') {
			for (const text of files.values()) {
				if (!text.startsWith('osu file')) continue;
				expect(text).toContain('OverallDifficulty:6.5');
				expect(text).toContain('HPDrainRate:5');
				expect(text).toContain('AudioLeadIn: 800');
			}
		} else if (to === 'quaver') {
			for (const text of files.values()) {
				if (!text.includes('HitObjects:')) continue;
				expect(text).toContain('BPMDoesNotAffectScrollVelocity: true');
				expect(text).not.toContain('HitSound:');
			}
		} else if (to === 'etterna') {
			for (const path of files.keys()) expect(path).toMatch(/^Songs\/BatchPack\//);
		}

		// Now override batch defaults on the single song.
		await session.startBatch(to, settings);
		await session.addToBatch({
			song: song!.id,
			changes: {
				charts: song!.charts.map(({ id, name }) => ({ id, name })),
				title: base.title,
				titleOriginal: base.titleOriginal,
				artist: base.artist,
				artistOriginal: base.artistOriginal,
				creator: null,
				offsetMs: 0,
				background: 'keep',
				banner: 'keep',
				od: 9,
				hp: 9.5,
				audioLeadInMs: 300,
				svMode: 'sv',
				soundMode: 'both'
			}
		});
		const overridden = await session.finishBatch();
		const ofiles = await unzip(overridden.file!);
		if (to === 'osu') {
			for (const text of ofiles.values()) {
				if (!text.startsWith('osu file')) continue;
				expect(text).toContain('OverallDifficulty:9');
				expect(text).toContain('HPDrainRate:9.5');
				expect(text).toContain('AudioLeadIn: 300');
			}
		} else if (to === 'quaver') {
			for (const text of ofiles.values()) {
				if (!text.includes('HitObjects:')) continue;
				expect(text).not.toContain('BPMDoesNotAffectScrollVelocity: true');
			}
		} else if (to === 'etterna') {
			for (const path of ofiles.keys()) expect(path).toMatch(/^Songs\/BatchPack\//);
		}
	});
});

const skinDirections: { from: Game; to: Game; name: string; malody?: MalodyVersion }[] = directions(
	games
).flatMap(([from, to]) => [
	{ from, to, name: to },
	...(to === 'malody' ? [{ from, to, name: 'malody V', malody: 'V' as const }] : [])
]);

describe.each(skinDirections)('a skin from $from to $name', ({ from, to, malody }) => {
	async function openSkin(name: string, file: Blob): Promise<[Session, SkinInfo]> {
		const session = new Session(new Converter(), new NodePainter());
		const { skins } = await session.open([{ path: name, file }]);
		return [session, skins[0]!];
	}

	/** The archives in a result, which holds several if a skin of the target has one key count. */
	async function packages(path: string, file: Blob): Promise<InputFile[]> {
		if (!path.endsWith('.zip') || malody !== 'V') return [{ path, file }];
		const { sources } = await listArchive(path, file);
		return Promise.all(sources.map(async ({ path, read }) => ({ path, file: await read() })));
	}

	/** The noteskin is one that Watari wrote. Painting takes a while, so it is opened once. */
	let opened: ReturnType<typeof source> | undefined;
	async function source(): Promise<[Session, SkinInfo]> {
		if (from === 'osu') return openSkin('a.osk', await zip(osuSkin));
		if (from === 'malody') return openSkin('a.msz', await zip(malodySkin));
		const quaver = await openSkin('a.qs', await zip(quaverSkin));
		if (from === 'quaver') return quaver;
		const { file } = await quaver[0].convertSkin(all(quaver[1], 'etterna'));
		return openSkin('a.zip', file);
	}

	const all = (skin: SkinInfo, target: Game): SkinRequest => {
		const { id, name, author, layouts } = skin;
		return { skin: id, target, name, author, layouts, rhythm: 0 };
	};

	let plain: ReturnType<typeof convert> | undefined;
	const unchanged = () => (plain ??= convert(() => ({})));

	async function convert(change: (skin: SkinInfo) => Partial<SkinRequest>) {
		const [session, skin] = await (opened ??= source());
		const made = await session.convertSkin({ ...all(skin, to), malody, ...change(skin) });
		const inputs = await packages(made.fileName, made.file);
		const { skins } = await new Session(new Converter(), new NodePainter()).open(inputs);
		const files = new Map<string, string>();
		for (const { path, file } of inputs) {
			expect(await isArchive({ path: '', file })).toBe(true);
			for (const [name, data] of await unzip(file))
				files.set(inputs.length > 1 ? `${path}/${name}` : name, data);
		}
		const back = { ...skins[0]!, layouts: skins.flatMap(({ layouts }) => layouts) };
		return { skin, back, files };
	}

	test('name and author', async () => {
		const { back, files } = await convert(() => ({ name: 'Renamed', author: 'Someone' }));
		expect(back.name).toBe('Renamed');
		// A noteskin has no place for the author but a comment.
		if (to === 'etterna')
			expect(files.get('NoteSkins/dance/Renamed/NoteSkin.lua')).toContain('Someone');
		else expect(back.author).toBe('Someone');
	});

	test('key counts', async () => {
		const { skin, back } = await unchanged();
		const keys = skin.layouts.map(({ keys }) => keys);
		expect(back.layouts.map(({ keys }) => keys)).toEqual(
			keys.filter((count) => skinKeys(to, malody).includes(count))
		);
		const four = await convert(({ layouts }) => ({
			layouts: layouts.filter(({ keys }) => keys === 4)
		}));
		expect(four.back.layouts.map(({ keys }) => keys)).toEqual([4]);
	});

	test('note colour', async () => {
		const { skin, files } = await unchanged();
		const other = await convert(() => ({ rhythm: 3 }));
		if ((to === 'osu' || to === 'malody') && skin.byRhythm) expect(other.files).not.toEqual(files);
		else expect(other.files).toEqual(files);
	});

	test('sliders', async () => {
		const by = {
			...{ hitY: -40, columnWidth: 20, judgementY: -60, comboY: 50, spacing: 8, centre: 60 }
		};
		const { skin, back, files } = await convert(({ layouts }) => ({
			layouts: layouts.map(({ keys, tuning }) => {
				const moved = { ...tuning };
				for (const key of TUNABLE) moved[key] += by[key];
				return { keys, tuning: moved };
			})
		}));
		if (to === 'etterna') {
			// They belong to the player there, so the page does not offer them.
			expect(files).toEqual((await unchanged()).files);
			return;
		}
		for (const { keys, tuning } of skin.layouts) {
			const written = back.layouts.find((layout) => layout.keys === keys)!.tuning;
			// Settings of osu! are whole numbers on a screen 480 high.
			// Etterna skins have no judgements and digits, and Malody has no place for them without pictures.
			const pictures = !(from === 'etterna' && to === 'malody');
			for (const key of TUNABLE) {
				const vertical = key === 'judgementY' || key === 'comboY';
				if (vertical && !pictures) continue;
				// A stage of Malody V is in the middle and has no gaps, so the page does not offer them.
				if ((key === 'spacing' || key === 'centre') && malody === 'V') {
					expect(written[key]).toBeCloseTo(0);
					continue;
				}
				// osu! and Malody turn these over with the notes, Quaver does not.
				const turned = vertical && to === 'quaver' && tuning.scroll === 'up';
				const place = turned ? 768 - tuning[key] - by[key] : tuning[key] + by[key];
				expect(Math.abs(written[key] - place), `${keys}K ${key}`).toBeLessThan(1.7);
			}
		}
	});

	test('scroll direction and keys above the notes', async () => {
		const other = ({ tuning }: SkinInfo['layouts'][number]) => ({
			scroll: tuning.scroll === 'up' ? ('down' as const) : ('up' as const),
			receptorsOnTop: !tuning.receptorsOnTop
		});
		const { skin, back, files } = await convert(({ layouts }) => ({
			layouts: layouts.map((layout) => ({
				keys: layout.keys,
				tuning: { ...layout.tuning, ...other(layout) }
			}))
		}));
		if (to === 'etterna') {
			expect(files).toEqual((await unchanged()).files);
			return;
		}
		for (const { keys, tuning } of back.layouts) {
			const wanted = other(skin.layouts.find((layout) => layout.keys === keys)!);
			expect(tuning.receptorsOnTop).toBe(wanted.receptorsOnTop);
			// The player chooses it in Quaver, and none is known for Malody V.
			expect(tuning.scroll).toBe(to === 'quaver' || malody === 'V' ? 'down' : wanted.scroll);
		}
	});

	test('sizes', async () => {
		if (to === 'etterna') return;
		const heights = async (judgement: number, combo: number) => {
			const [session, skin] = await (opened ??= source());
			const made = await session.convertSkin({
				...{ ...all(skin, to), malody, sizes: { judgement, combo } },
				layouts: skin.layouts.filter(({ keys }) => keys === 4)
			});
			const again = new Session(new Converter(), new NodePainter());
			const { skins } = await again.open([{ path: made.fileName, file: made.file }]);
			const look = await again.look(skins[0]!.id, 4, 0);
			return [look.judgement?.height ?? 0, look.combo?.digits[0]?.height ?? 0];
		};
		const [judgement, combo] = await heights(100, 100);
		const changed = await heights(50, 150);
		if (from === 'etterna') expect([judgement, combo, ...changed]).toEqual([0, 0, 0, 0]);
		else {
			expect(judgement! * combo!).toBeGreaterThan(0);
			expect(Math.abs(changed[0]! - judgement! / 2)).toBeLessThan(1.1);
			expect(Math.abs(changed[1]! - combo! * 1.5)).toBeLessThan(1.1);
		}
		await expect(heights(10, 100)).rejects.toThrow(InputError);
	});

	test('no hit sounds', async () => {
		const { skin, files } = await convert(() => ({ hitSounds: 'none' }));
		expect(skin.hitSounds).toBe(from !== 'etterna');
		const names = {
			...{ osu: 'soft-hitclap.wav', quaver: 'SFX/sound-hitclap.wav', malody: 'hit.wav' },
			etterna: ''
		};
		if (to === 'etterna' || malody === 'V') expect(files).toEqual((await unchanged()).files);
		else expect(files.get(names[to])).toMatch(/^RIFF.{4}WAVEfmt .{20}data.{4}\0+$/s);
	});

	test('custom hit sounds', async () => {
		const ogg = new Uint8Array(64);
		ogg.set([0x4f, 0x67, 0x67, 0x53]);
		ogg.set(new TextEncoder().encode('hit-tag'), 12);
		const mp3 = new Uint8Array(64);
		mp3.set([0x49, 0x44, 0x33, 4, 0, 0]);
		mp3.set(new TextEncoder().encode('clap-tag'), 12);
		const { files } = await convert(() => ({
			hitSounds: 'custom',
			customHitSounds: {
				hit: { path: 'normal.ogg', file: new Blob([ogg]) },
				clap: { path: 'clap.mp3', file: new Blob([mp3]) }
			}
		}));
		if (to === 'etterna' || malody === 'V') {
			expect(files).toEqual((await unchanged()).files);
		} else if (to === 'osu') {
			for (const set of ['normal', 'soft', 'drum']) {
				expect(files.get(`${set}-hitnormal.ogg`)).toContain('hit-tag');
				expect(files.get(`${set}-hitclap.mp3`)).toContain('clap-tag');
			}
		} else if (to === 'quaver') {
			expect(files.get('SFX/sound-hit.wav')).toContain('hit-tag');
			expect(files.get('SFX/sound-hitclap.wav')).toContain('clap-tag');
		} else {
			expect(files.get('hit.ogg')).toContain('hit-tag');
			expect(files.get('script-key-4K.mui')).toContain('@best hit.ogg');
		}
	});
});

test('without a version a skin for Malody is an .msz for 4.3.7', async () => {
	expect(skinKeys('malody')).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
	expect(skinKeys('malody', 'V')).toEqual([4, 5, 6, 7, 8, 9, 10]);
	// It says nothing about the other games.
	expect(skinKeys('etterna', 'V')).toEqual([4, 7]);
	const session = new Session(new Converter(), new NodePainter());
	const { skins } = await session.open([{ path: 'a.osk', file: await zip(osuSkin) }]);
	const { id, name, author, layouts } = skins[0]!;
	const plain = { skin: id, target: 'malody', name, author, layouts, rhythm: 0 } as const;
	const [first, second] = [
		await session.convertSkin(plain),
		await session.convertSkin({ ...plain, malody: '4.3.7' })
	];
	expect(first.fileName).toBe('Sample skin.msz');
	expect(second.fileName).toBe(first.fileName);
	const files = await unzip(first.file);
	expect([...files.keys()]).toContain('script-key-4K.mui');
	expect(await unzip(second.file)).toEqual(files);
});
