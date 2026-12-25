import { Folder, MOST_FRAMES, Report, reportUnused } from './folder.ts';
import { drawn } from './image.ts';
import { colour, number, parseOsuIni, plain, Section, type OsuIni } from './ini.ts';
import {
	RANKS,
	SCREEN_WIDTH,
	type Art,
	type Column,
	type Colour,
	type Digits,
	type Extra,
	type Layout,
	type Placed,
	type Rank,
	type Skin,
	type Some,
	type Sound,
	type Strip
} from './model.ts';

/** skin.ini counts in a screen 480 high. */
export const OSU_UNIT = 1.6;
/** The column width at which hit lighting has its own size. */
export const LIGHTING_WIDTH = 30;
/** osu! stretches the hint by this. */
export const HINT_STRETCH = 0.9 * 1.6025;
/** The score is drawn at this size. */
export const SCORE_SCALE = 0.96;
/** Judgements shrink to this part of their size, except the miss. */
export const settled = (rank: Rank): number => (rank === 'miss' ? 1 : 0.7);
export const JUDGEMENT_NAMES: Record<Rank, [key: string, image: string]> = {
	marvellous: ['Hit300g', 'mania-hit300g'],
	perfect: ['Hit300', 'mania-hit300'],
	great: ['Hit200', 'mania-hit200'],
	good: ['Hit100', 'mania-hit100'],
	okay: ['Hit50', 'mania-hit50'],
	miss: ['Hit0', 'mania-hit0']
};
export const OSU_EXTRAS: Record<Extra, string> = {
	cursor: 'cursor',
	'pause-continue': 'pause-continue',
	'pause-retry': 'pause-retry',
	'pause-back': 'pause-back',
	'pause-background': 'pause-overlay',
	'health-background': 'scorebar-bg',
	'health-foreground': 'scorebar-colour',
	'grade-x': 'ranking-X-small',
	'grade-ss': 'ranking-SS-small',
	'grade-s': 'ranking-S-small',
	'grade-a': 'ranking-A-small',
	'grade-b': 'ranking-B-small',
	'grade-c': 'ranking-C-small',
	'grade-d': 'ranking-D-small'
};
export const OSU_SOUNDS: Record<Sound, string> = {
	hit: 'normal-hitnormal',
	clap: 'normal-hitclap',
	whistle: 'normal-hitwhistle',
	finish: 'normal-hitfinish',
	miss: 'combobreak'
};

const WHITE: Colour = [255, 255, 255, 255];
type Style = '1' | '2' | 'S';
/** Colours of the plain notes that stand in for missing ones, by column style. */
const PLAIN: Record<Style, Colour> = {
	'1': [235, 238, 242, 255],
	'2': [120, 180, 235, 255],
	S: [245, 205, 95, 255]
};

/** Which of its three default notes osu! gives a column. */
function columnStyle(column: number, keys: number): Style {
	if (keys % 2 === 1 && column === (keys - 1) / 2) return 'S';
	return Math.min(column, keys - 1 - column) % 2 === 0 ? '1' : '2';
}

/** The skin.ini, empty if the skin has none. */
export async function osuIni(folder: Folder): Promise<OsuIni> {
	const text = await (await folder.file('skin.ini', 4 * 1024 * 1024))?.text();
	return parseOsuIni(text ?? '');
}

export async function readOsu(
	folder: Folder,
	report: Report,
	ini: OsuIni,
	keyCounts: Some<number>
): Promise<Skin> {
	const versionText = ini.general.get('Version')?.toLowerCase();
	const version = versionText === 'latest' ? 2.7 : (number(versionText) ?? 1);
	const reader = new Reader(folder, report, version);

	const layouts: Layout[] = [];
	for (const keys of keyCounts)
		layouts.push(await reader.layout(keys, ini.mania.get(keys) ?? new Section()));

	const first = ini.mania.get(keyCounts[0]) ?? new Section();
	const judgements: Skin['judgements'] = new Map();
	for (const rank of RANKS) {
		const [key, image] = JUDGEMENT_NAMES[rank];
		const strip = await reader.strip(first.get(key) ?? image, 50);
		if (strip) judgements.set(rank, { strip, height: units(strip.frames[0]) * settled(rank) });
	}

	const scorePrefix = ini.fonts.get('ScorePrefix') || 'score';
	const comboPrefix = ini.fonts.get('ComboPrefix') || 'score';
	const extras: Skin['extras'] = new Map();
	for (const [extra, image] of Object.entries(OSU_EXTRAS) as [Extra, string][]) {
		const art = (await reader.strip(image, 0))?.frames[0];
		if (art) extras.set(extra, art);
	}
	const sounds: Skin['sounds'] = new Map();
	for (const [sound, name] of Object.entries(OSU_SOUNDS) as [Sound, string][])
		for (const extension of ['wav', 'mp3', 'ogg']) {
			const file = await folder.file(`${name}.${extension}`);
			if (!file) continue;
			sounds.set(sound, { file, extension });
			break;
		}

	return {
		game: 'osu',
		name: plain(ini.general.get('Name') ?? ''),
		author: plain(ini.general.get('Author') ?? ''),
		layouts,
		judgements,
		score: await reader.digits(
			scorePrefix,
			number(ini.fonts.get('ScoreOverlap')) ?? 0,
			SCORE_SCALE
		),
		combo: await reader.digits(comboPrefix, number(ini.fonts.get('ComboOverlap')) ?? 0),
		extras,
		sounds,
		cursorCentred: ini.general.get('CursorCentre') !== '0'
	};
}

/** Height on the screen of a picture osu! draws at its own size. */
const units = (art: Art): number => art.height / art.density;

class Reader {
	#folder: Folder;
	#report: Report;
	#version: number;

	constructor(folder: Folder, report: Report, version: number) {
		this.#folder = folder;
		this.#report = report;
		this.#version = version;
	}

	/** The @2x picture if there is one, as osu! does. */
	async image(name: string): Promise<Art | null> {
		const stem = name
			.replaceAll('\\', '/')
			.replaceAll('@2x', '')
			.replace(/\.(png|jpe?g)$/i, '');
		for (const extension of ['png', 'jpg']) {
			const double = await this.#folder.art(`${stem}@2x.${extension}`, 2);
			if (double) {
				// The small version is the same picture.
				this.#folder.use(`${stem}.${extension}`);
				return double;
			}
		}
		return (await this.#folder.art(`${stem}.png`)) ?? this.#folder.art(`${stem}.jpg`);
	}

	/** The frames `name-0`, `name-1` and so on, or else the single picture. */
	async strip(name: string, ms: number): Promise<Strip | null> {
		const stem = name.replace(/\.(png|jpe?g)$/i, '');
		const frames: Art[] = [];
		for (let art; (art = await this.image(`${stem}-${frames.length}`));) {
			frames.push(art);
			if (frames.length === MOST_FRAMES) {
				this.#report.add('dropped', stem, `Only the first ${MOST_FRAMES} frames are converted.`);
				break;
			}
		}
		// Looked up in any case, so that it counts as used.
		const single = await this.image(stem);
		const [first = single, ...rest] = frames;
		return first && { frames: [first, ...rest], ms };
	}

	async digits(prefix: string, overlap: number, scale = 1): Promise<Digits | null> {
		const glyphs: Digits['glyphs'] = new Map();
		for (const glyph of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'percent', 'dot']) {
			const art = await this.image(`${prefix}-${glyph}`);
			if (art) glyphs.set(glyph, { art, height: units(art) * scale });
		}
		return glyphs.has('0') ? { glyphs, overlap: overlap * scale } : null;
	}

	async layout(keys: number, cfg: Section): Promise<Layout> {
		const report = this.#report;
		const value = (key: string, otherwise: number) => number(cfg.get(key)) ?? otherwise;
		const list = (key: string, count: number, otherwise: number) => {
			const given = cfg.get(key)?.split(',');
			// Entries that are no numbers count as 0, entries that are not there keep the default.
			return Array.from({ length: count }, (_, i) =>
				given && i < given.length ? (number(given[i]) ?? 0) : otherwise
			);
		};
		const widths = list('ColumnWidth', keys, 30).map((width) => Math.max(1, width) * OSU_UNIT);
		const gaps = list('ColumnSpacing', keys - 1, 0).map((gap) => gap * OSU_UNIT);
		const hitY = Math.min(480, Math.max(240, value('HitPosition', 402))) * OSU_UNIT;
		const noteWidth = value('WidthForNoteHeightScale', 0) * OSU_UNIT;
		const oldLighting = this.#version < 2.5;
		const tapWidths = list('LightingNWidth', keys, 0);
		const holdWidths = list('LightingLWidth', keys, 0);

		/**
		 * What stands for a picture that is not there. A name that leads nowhere is how skins leave
		 * something out. Without a name osu! would show its own picture.
		 */
		const instead = (
			key: string,
			what: string,
			style: Style,
			height: number,
			faint = false
		): Art => {
			if (cfg.get(key)) return drawn('blank', 'fill', [0, 0, 0, 0], 256, height);
			report.add(
				'approximated',
				what,
				'The skin has no picture for some columns. osu! would use its own there, which may not be copied, so Watari drew a plain one.',
				keys
			);
			const [r, g, b] = PLAIN[style];
			// A border would leave gaps in a hold, whose body is repeated.
			const shape = what === 'Hold bodies' ? 'fill' : 'bar';
			return drawn(what, shape, [r, g, b, faint ? 70 : 255], 256, height);
		};

		const columns: Column[] = [];
		for (const [i, width] of widths.entries()) {
			const style = columnStyle(i, keys);
			const name = (key: string, image: string) => cfg.get(key) || image;
			const note = (await this.strip(name(`NoteImage${i}`, `mania-note${style}`), 60)) ?? {
				frames: [instead(`NoteImage${i}`, 'Notes', style, 84)],
				ms: 60
			};
			// Without a picture of their own, the head is a note and the end is a head.
			const head = (await this.strip(name(`NoteImage${i}H`, `mania-note${style}H`), 60)) ?? note;
			const tail = (await this.strip(name(`NoteImage${i}T`, `mania-note${style}T`), 60)) ?? head;
			const body = (await this.strip(name(`NoteImage${i}L`, `mania-note${style}L`), 30)) ?? {
				frames: [instead(`NoteImage${i}L`, 'Hold bodies', style, 64)],
				ms: 30
			};
			const place = (art: Art): Placed => ({ art, height: units(art), bottom: 768 });
			const key = await this.image(name(`KeyImage${i}`, `mania-key${style}`));
			const receptor: Placed = key
				? place(key)
				: {
						art: instead(`KeyImage${i}`, 'Receptors', style, 84, true),
						height: width * 0.33,
						bottom: hitY
					};
			const down = await this.image(name(`KeyImage${i}D`, `mania-key${style}D`));
			const scale = (own = 0) => (oldLighting ? 1 : (own || width / OSU_UNIT) / 30);
			columns.push({
				width,
				gap: gaps[i] ?? 0,
				note: [note],
				head: [head],
				body,
				// osu! turns the picture of the end over.
				tail: { ...tail.frames[0], flip: true },
				receptor,
				pressed: down ? place(down) : receptor,
				tapScale: scale(tapWidths[i]),
				holdScale: scale(holdWidths[i]),
				background: doubled(colour(cfg.get(`Colour${i + 1}`))) ?? [0, 0, 0, 255],
				light: opaque(colour(cfg.get(`ColourLight${i + 1}`))) ?? WHITE
			});
		}

		const width = widths.reduce((a, b) => a + b) + gaps.reduce((a, b) => a + b, 0);
		const lighting = async (key: string) => {
			const strip = await this.strip(cfg.get(key) || key.replace('L', 'l'), 0);
			if (!strip) return null;
			const ms = Math.max(1000 / 60, 170 / strip.frames.length);
			return { frames: strip.frames, ms };
		};
		const tap = await lighting('LightingN');
		const hold = await lighting('LightingL');
		for (const [strip, key, scale, what] of [
			[tap, 'LightingN', 'tapScale', 'Hit lighting'],
			[hold, 'LightingL', 'holdScale', 'Hold lighting']
		] as const) {
			const density = strip?.frames[0].density ?? 1;
			for (const column of columns) column[scale] /= density;
			if (!strip && !cfg.get(key))
				report.add(
					'dropped',
					what,
					'The skin has none. osu! would show its own, which may not be copied.',
					keys
				);
		}

		const missing: string[] = [];
		const stage = async (key: string, image: string, what: string) => {
			const strip = await this.strip(cfg.get(key) || image, 0);
			if (!strip && !cfg.get(key)) missing.push(what);
			return strip?.frames[0] ?? null;
		};
		const left = await stage('StageLeft', 'mania-stage-left', 'left border');
		const right = await stage('StageRight', 'mania-stage-right', 'right border');
		const hint = await stage('StageHint', 'mania-stage-hint', 'hit line');
		const light = await stage('StageLight', 'mania-stage-light', 'column light');
		if (missing.length > 0)
			report.add(
				'dropped',
				'Pictures of the stage',
				`The skin has none for: ${missing.join(', ')}. osu! would show its own, which may not be copied.`,
				keys
			);
		const bottom = await this.strip(cfg.get('StageBottom') || 'mania-stage-bottom', 0);
		if (bottom && bottom.frames[0].width > 1)
			report.add('dropped', 'Stage bottom', 'Other games have no picture there.', keys);

		return {
			keys,
			columns,
			centre: value('ColumnStart', 136) * OSU_UNIT + width / 2 - SCREEN_WIDTH / 2,
			hitY,
			noteBase: noteWidth > 0 ? noteWidth : Math.min(...widths),
			scroll: cfg.get('UpsideDown') === '1' ? 'up' : 'down',
			receptorsOnTop: cfg.get('KeysUnderNotes') !== '1',
			flipNotes: cfg.get('NoteFlipWhenUpsideDown') !== '0',
			flipTails: (cfg.get('NoteFlipWhenUpsideDownT') ?? cfg.get('NoteFlipWhenUpsideDown')) !== '0',
			bodyRepeats: cfg.has('NoteBodyStyle')
				? value('NoteBodyStyle', 0) !== 0
				: this.#version >= 2.5,
			comboY: value('ComboPosition', 111) * OSU_UNIT,
			judgementY: value('ScorePosition', 300) * OSU_UNIT,
			// Quaver has no height for these lines, only a colour.
			barLine:
				value('BarlineHeight', 1.2) > 0 ? (colour(cfg.get('ColourBarline')) ?? null) : [0, 0, 0, 0],
			lines: {
				widths: list('ColumnLineWidth', keys + 1, 2).map((line) => Math.max(0, line) * 0.74),
				colour: doubled(colour(cfg.get('ColourColumnLine'))) ?? WHITE
			},
			backdrop: null,
			left: left && { art: left, width: left.width / left.density },
			right: right && { art: right, width: right.width / right.density },
			padding: 0,
			hint: hint && { art: hint, height: units(hint) * HINT_STRETCH, y: 0 },
			hitLine:
				cfg.get('JudgementLine') === '0'
					? null
					: (opaque(colour(cfg.get('ColourJudgementLine'))) ?? WHITE),
			light: light
				? { art: light, height: units(light), bottom: value('LightPosition', 413) * OSU_UNIT }
				: null,
			tap,
			hold,
			glow: { x: 0, y: 0 }
		};
	}
}

/** osu! takes a transparent colour for an opaque one here. */
function opaque(value: Colour | undefined): Colour | undefined {
	return value?.[3] === 0 ? [value[0], value[1], value[2], 255] : value;
}

/** osu! applies the alpha of these colours twice. */
function doubled(value: Colour | undefined): Colour | undefined {
	return value && [value[0], value[1], value[2], (value[3] * value[3]) / 255];
}

export function reportUnusedOsu(folder: Folder, report: Report): void {
	folder.use('skin.ini');
	reportUnused(folder, report, [
		[/^(mania|comboburst-mania)/, 'Other mania images', 'The other games have no place for them.'],
		[
			/^(taiko|pippidon|fruit|hitcircle|approachcircle|slider|spinner|reversearrow|followpoint|default-\d)/,
			'Images of the other osu! modes',
			'They are not used in osu!mania.'
		],
		[/\.(wav|mp3|ogg)$/, 'Other sounds', 'The other games have no matching sound in a skin.'],
		[
			/^(menu|selection|button|ranking|mode-|songselect|options|star|section|count|ready|go|play|inputoverlay|scoreentry|cursor|particle|comboburst|hit\d|lighting|masking|multi|score)/,
			'Menus, results and other interface images',
			'Skins of the other games cover the playfield only, or name them differently.'
		]
	]);
}
