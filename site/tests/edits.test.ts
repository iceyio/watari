import { OWN_SIZES, type Chart, type SkinInfo, type Song, type Tuning } from '@watari/convert';
import { describe, expect, it } from 'vitest';
import {
	formatPreviewTime,
	nameProblem,
	numberProblem,
	parsePreviewTime,
	previewProblem,
	SkinEdit,
	SongEdit,
	twoScripts
} from '../src/lib/edits.svelte.ts';

function chart(overrides: Partial<Chart> = {}): Chart {
	return {
		id: 0,
		game: 'osu',
		keys: 4,
		title: 'Song',
		titleOriginal: 'Song',
		artist: 'Artist',
		artistOriginal: 'Artist',
		subtitle: '',
		source: 'Source',
		tags: 'tag',
		genre: 'Genre',
		creator: 'Mapper',
		name: 'Normal',
		audio: 'audio.mp3',
		background: 'bg.png',
		banner: null,
		previewMs: 30_000,
		audioLeadInMs: 0,
		od: 8,
		hp: 8,
		sounds: [],
		notes: 10,
		holds: 2,
		mines: 0,
		lengthMs: 120_000,
		bpmMin: 120,
		bpmMax: 120,
		...overrides
	};
}

function song(charts: Chart[]): Song {
	return { id: 0, game: 'osu', folder: '', charts, bytes: 0 };
}

function tuning(overrides: Partial<Tuning> = {}): Tuning {
	return {
		hitY: 600,
		columnWidth: 64,
		spacing: 0,
		centre: 0,
		judgementY: 400,
		comboY: 200,
		scroll: 'down',
		receptorsOnTop: false,
		...overrides
	};
}

function skinInfo(overrides: Partial<SkinInfo> = {}): SkinInfo {
	return {
		id: 0,
		game: 'osu',
		folder: '',
		name: 'Skin',
		author: 'Author',
		byRhythm: false,
		hitSounds: false,
		soundSets: [],
		layouts: [
			{ keys: 4, tuning: tuning() },
			{ keys: 7, tuning: tuning({ columnWidth: 50 }) }
		],
		...overrides
	};
}

describe('time and number helpers', () => {
	it('formats and parses preview times', () => {
		expect(formatPreviewTime(null)).toBe('');
		expect(formatPreviewTime(-1)).toBe('');
		expect(formatPreviewTime(NaN)).toBe('');
		expect(formatPreviewTime(65_900)).toBe('1:05');
		expect(parsePreviewTime('1:05')).toBe(65_000);
		expect(parsePreviewTime('12.5')).toBe(12_500);
		expect(parsePreviewTime('1:60')).toBeNull();
		expect(parsePreviewTime('bad')).toBeNull();
		expect(parsePreviewTime('9999999999')).toBeNull();
	});

	it('validates preview times, numbers and names', () => {
		expect(previewProblem('', 60)).toBe('');
		expect(previewProblem('bad', 60)).toBe('Write it like 1:05');
		expect(previewProblem('1:00', 60)).toBe('The song ends at 1:00');
		expect(previewProblem('0:59', 60)).toBe('');
		expect(numberProblem(null, 'od')).toBe('');
		expect(numberProblem(8.5, 'od')).toBe('');
		expect(numberProblem(8.55, 'od')).toBe('One decimal at most');
		expect(numberProblem(11, 'hp')).toBe('0 to 10');
		expect(numberProblem(1.5, 'offset')).toBe('Only whole numbers');
		expect(nameProblem('   ')).toBe('Cannot be empty');
		expect(nameProblem('ok')).toBe('');
	});

	it('detects songs with two scripts', () => {
		expect(twoScripts(song([chart()]))).toBe(false);
		expect(twoScripts(song([chart({ titleOriginal: '曲' })]))).toBe(true);
	});
});

describe('SongEdit', () => {
	it('tracks song-level vs per-difficulty overrides across targets', () => {
		const a = chart({ id: 1, name: 'Easy', previewMs: 10_000, genre: 'Pop', audio: 'a.mp3' });
		const b = chart({ id: 2, name: 'Hard', previewMs: 20_000, genre: 'Rock', audio: 'b.mp3' });
		const edit = new SongEdit(song([a, b]));
		expect(edit.changed).toBe(false);
		expect(edit.isOwn('audio', 'osu')).toBe(true);
		expect(edit.isOwn('preview', 'osu')).toBe(true);
		expect(edit.isOwn('preview', 'etterna')).toBe(false);
		expect(edit.isOwn('genre', 'etterna')).toBe(false);
		expect(edit.isOwn('background', 'etterna')).toBe(false);
		expect(edit.isOwn('background', 'quaver')).toBe(true);

		edit.setPreview('etterna', '0:15');
		edit.setGenre('etterna', 'Electronic');
		expect(edit.songChanged).toBe(true);
		expect(edit.previewText('etterna')).toBe('0:15');
		expect(edit.genreText('etterna')).toBe('Electronic');
		const etternaChanges = edit.changes('etterna');
		expect(etternaChanges.previewMs).toBe(15_000);
		expect(etternaChanges.genre).toBe('Electronic');
		const osuChanges = edit.changes('osu');
		expect(osuChanges.previewMs).toBeUndefined();
		expect(osuChanges.genre).toBeUndefined();

		edit.resetSong();
		expect(edit.songChanged).toBe(false);
	});

	it('deduplicates difficulty names and validates per-target fields', () => {
		const a = chart({ id: 1, name: 'Main' });
		const b = chart({ id: 2, name: 'Main' });
		const edit = new SongEdit(song([a, b]));
		expect(edit.namesFor('osu')).toEqual({ 1: 'Main', 2: 'Main (2)' });

		const first = edit.rows[0]!;
		first.od = 12;
		first.offset = 99_999;
		expect(edit.problemsOf(first, 'osu')).toMatchObject({
			od: '0 to 10',
			offset: '-10000 to 10000'
		});
		expect(edit.problemsOf(first, 'quaver').od).toBeUndefined();
		expect(edit.changes('quaver').charts[0]!.offsetMs).toBeUndefined();
	});
});

describe('SkinEdit', () => {
	it('tracks edits and returns only picked layouts', () => {
		const edit = new SkinEdit(skinInfo());
		expect(edit.changed).toBe(false);
		edit.layouts[1]!.picked = false;
		edit.sizes.combo = 1.25;
		expect(edit.changed).toBe(true);
		const out = edit.changes();
		expect(out.layouts.map(({ keys }) => keys)).toEqual([4]);
		expect(out.sizes).toEqual({ ...OWN_SIZES, combo: 1.25 });
	});
});
