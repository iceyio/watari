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
import { open, png, request, sets, unzip, zip } from './helpers.ts';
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

		const removed = await convert({ background: null, banner: null });
		for (const chart of removed.charts)
			expect(chart).toMatchObject({ background: null, banner: null });
		expect([...removed.files.keys()].some((path) => path.endsWith('bg.jpg'))).toBe(false);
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
