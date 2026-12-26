import { Folder, MOST_FRAMES, Report, reportUnused } from './folder.ts';
import { drawn } from './image.ts';
import { colour, number, parseQuaverIni, plain, Section } from './ini.ts';
import {
	mapSome,
	RANKS,
	RHYTHMS,
	type Art,
	type Colour,
	type Column,
	type Digits,
	type Extra,
	type Layout,
	type Placed,
	type Rank,
	type Shape,
	type Skin,
	type Some,
	type Sound,
	type Strip
} from './model.ts';

/** Raw texture pixels and a few whole-number keys count in a screen 1080 high. */
export const QUAVER_PIXEL = 768 / 1080;

export const QUAVER_JUDGEMENTS: Record<Rank, string> = {
	marvellous: 'judge-marv',
	perfect: 'judge-perf',
	great: 'judge-great',
	good: 'judge-good',
	okay: 'judge-okay',
	miss: 'judge-miss'
};
export const QUAVER_EXTRAS: Record<Extra, string> = {
	cursor: 'Cursor/main-cursor',
	'pause-continue': 'Pause/pause-continue',
	'pause-retry': 'Pause/pause-retry',
	'pause-back': 'Pause/pause-back',
	'pause-background': 'Pause/pause-background',
	'health-background': 'Health/health-background',
	'health-foreground': 'Health/health-foreground',
	'grade-x': 'Grades/grade-small-x',
	'grade-ss': 'Grades/grade-small-ss',
	'grade-s': 'Grades/grade-small-s',
	'grade-a': 'Grades/grade-small-a',
	'grade-b': 'Grades/grade-small-b',
	'grade-c': 'Grades/grade-small-c',
	'grade-d': 'Grades/grade-small-d'
};
export const QUAVER_SOUNDS: Record<Sound, string> = {
	hit: 'SFX/sound-hit',
	clap: 'SFX/sound-hitclap',
	whistle: 'SFX/sound-hitwhistle',
	finish: 'SFX/sound-hitfinish',
	miss: 'SFX/sound-combobreak'
};
/** Quaver's names for RHYTHMS after the first, which is the picture without a suffix. */
export const SNAPS = ['2nd', '3rd', '4th', '6th', '8th', '12th', '16th', '48th'];

/** What a skin gets for keys it leaves out: the settings of Quaver's own skins. */
interface Defaults {
	/** For 4K, and for every other key count. */
	columnSize: [four: number, others: number];
	hitPosOffsetY: [number, number];
	receptorPosOffsetY: number;
	receptorsOnTop: boolean;
	flipNotes: boolean;
	bySnap: boolean;
	/** Whether notes are turned by TURNS. */
	rotations: boolean;
	/** Heights of the default pictures for a width of 1. */
	note: number;
	receptor: [number, number];
	shape: Shape;
}
const DEFAULTS: Record<'Bar' | 'Arrow' | 'Circle', Defaults> = {
	Bar: {
		columnSize: [85, 58],
		hitPosOffsetY: [0, 0],
		receptorPosOffsetY: 0,
		receptorsOnTop: true,
		flipNotes: true,
		bySnap: false,
		rotations: false,
		note: 100 / 256,
		receptor: [277 / 256, 436 / 256],
		shape: 'bar'
	},
	Arrow: {
		columnSize: [90, 58],
		hitPosOffsetY: [90, 58],
		receptorPosOffsetY: 5,
		receptorsOnTop: false,
		flipNotes: false,
		bySnap: true,
		rotations: true,
		note: 1,
		receptor: [1, 1],
		shape: 'arrow'
	},
	Circle: {
		columnSize: [90, 58],
		hitPosOffsetY: [90, 58],
		receptorPosOffsetY: 5,
		receptorsOnTop: false,
		flipNotes: true,
		bySnap: false,
		rotations: false,
		note: 1,
		receptor: [1, 1],
		shape: 'circle'
	}
};

/** How the arrow skin turns its notes, by key count. */
const TURNS: Record<number, number[]> = {
	1: [0],
	2: [90, 270],
	3: [90, 0, 270],
	4: [90, 0, 180, 270],
	5: [45, 135, 0, 225, 315],
	6: [90, 135, 180, 0, 225, 270],
	7: [90, 135, 180, 0, 180, 225, 270],
	8: [90, 0, 180, 270, 90, 0, 180, 270],
	9: [90, 45, 135, 0, 0, 180, 225, 315],
	10: [45, 135, 0, 225, 315, 45, 135, 0, 225, 315]
};
/** Which shared picture each lane takes. Only 4K and 7K have pictures of their own in the game. */
const SHARED_LANES: Record<number, number[]> = {
	1: [3],
	3: [1, 3, 1],
	5: [2, 1, 3, 1, 2],
	6: [1, 2, 1, 1, 2, 1],
	8: [2, 1, 2, 1, 1, 2, 1, 2],
	9: [2, 1, 2, 1, 3, 1, 2, 1, 2],
	10: [2, 1, 3, 1, 2, 2, 1, 3, 1, 2]
};
/** The same for the notes and receptors of the arrow skin. Its holds have one picture. */
const SHARED_ARROWS: Record<number, number[]> = {
	1: [2],
	3: [1, 2, 1],
	5: [1, 1, 2, 1, 1],
	9: [1, 1, 1, 1, 2, 1, 1, 1, 1],
	10: [1, 1, 2, 1, 1, 1, 1, 2, 1, 1]
};

/** The first value one of the sections has. Quaver keeps the earlier value if one does not parse. */
class Settings {
	#sections: Section[];

	constructor(sections: (Section | undefined)[]) {
		this.#sections = sections.filter((section) => section !== undefined);
	}

	#first<T>(key: string, parse: (text: string) => T | undefined): T | undefined {
		for (const section of this.#sections) {
			const text = section.get(key);
			const value = text === undefined ? undefined : parse(text);
			if (value !== undefined) return value;
		}
		return undefined;
	}

	text(key: string): string | undefined {
		return this.#first(key, (text) => text || undefined);
	}

	/** Quaver ignores numbers with a fraction in most places. */
	whole(key: string, otherwise: number): number {
		return (
			this.#first(key, (text) => {
				const value = number(text);
				return Number.isInteger(value) && !text.includes('.') ? value : undefined;
			}) ?? otherwise
		);
	}

	decimal(key: string, otherwise: number): number {
		return this.#first(key, number) ?? otherwise;
	}

	flag(key: string, otherwise: boolean): boolean {
		return (
			this.#first(key, (text) =>
				new Map([
					['true', true],
					['false', false]
				]).get(text.toLowerCase())
			) ?? otherwise
		);
	}

	colour(key: string): Colour | undefined {
		return this.#first(key, colour);
	}

	list(key: string): number[] | undefined {
		return this.#first(key, (text) => text.split(',').map((part) => number(part) ?? 0));
	}
}

export async function quaverIni(folder: Folder): Promise<Map<string, Section>> {
	const text = await (await folder.file('skin.ini', 4 * 1024 * 1024))?.text();
	return parseQuaverIni(text ?? '');
}

export async function readQuaver(
	folder: Folder,
	report: Report,
	ini: Map<string, Section>,
	keyCounts: Some<number>
): Promise<Skin> {
	const general = ini.get('GENERAL') ?? new Section();
	const layouts: Layout[] = [];
	for (const keys of keyCounts) layouts.push(await new Reader(folder, report, ini, keys).layout());

	const first = new Settings([ini.get(`${keyCounts[0]}K`)]);
	const judgements: Skin['judgements'] = new Map();
	const size = first.whole('JudgementHitBurstScale', 100);
	const height = size >= 0 && size <= 255 ? size : 100;
	const ms = 1000 / Math.max(1, first.whole('JudgementHitBurstFps', 30));
	for (const rank of RANKS) {
		const strip = await stripOf(folder, report, 'Judgements', QUAVER_JUDGEMENTS[rank], ms);
		if (strip) judgements.set(rank, { strip, height });
	}

	const digits = async (name: string, scale: number): Promise<Digits | null> => {
		const glyphs: Digits['glyphs'] = new Map();
		for (const glyph of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'percent', 'decimal']) {
			const art = await folder.art(`Numbers/${name}-${glyph}.png`);
			if (art) glyphs.set(glyph === 'decimal' ? 'dot' : glyph, { art, height: art.height * scale });
		}
		return glyphs.has('0') ? { glyphs, overlap: 0 } : null;
	};

	const extras: Skin['extras'] = new Map();
	for (const [extra, path] of Object.entries(QUAVER_EXTRAS) as [Extra, string][]) {
		const slash = path.indexOf('/');
		const strip = await stripOf(folder, report, path.slice(0, slash), path.slice(slash + 1), 0);
		if (strip) extras.set(extra, strip.frames[0]);
	}
	const sounds: Skin['sounds'] = new Map();
	for (const [sound, path] of Object.entries(QUAVER_SOUNDS) as [Sound, string][]) {
		const file = await folder.file(`${path}.wav`);
		if (file) sounds.set(sound, { file, extension: 'wav' });
	}

	return {
		game: 'quaver',
		name: plain(general.get('Name') ?? ''),
		author: plain(general.get('Author') ?? ''),
		layouts,
		judgements,
		combo: await digits('combo', Math.max(0, first.whole('ComboDisplayScale', 45)) / 100),
		score: await digits('score', Math.max(0, first.whole('ScoreDisplayScale', 18)) / 100),
		extras,
		sounds,
		cursorCentred: general.get('CenterCursor')?.toLowerCase() === 'true'
	};
}

const still = (art: Art): Strip => ({ frames: [art], ms: 0 });

/** `name@ROWSxCOLUMNS.png` cut into its frames, or the single picture. */
async function stripOf(
	folder: Folder,
	report: Report,
	directory: string,
	name: string,
	ms: number
): Promise<Strip | null> {
	const prefix = `${directory}/${name}@`.toLowerCase();
	for (const path of folder.paths()) {
		if (!path.startsWith(prefix)) continue;
		const grid = /^(\d{1,4})x(\d{1,4})\.png$/.exec(path.slice(prefix.length));
		const [rows, columns] = [Number(grid?.[1]), Number(grid?.[2])];
		if (!rows || !columns) continue;
		const sheet = await folder.art(path);
		if (!sheet) return null;
		const [width, height] = [Math.floor(sheet.width / columns), Math.floor(sheet.height / rows)];
		if (width < 1 || height < 1) {
			report.add('dropped', path, 'The sheet has fewer pixels than frames.');
			return null;
		}
		const count = Math.min(rows * columns, MOST_FRAMES);
		if (count < rows * columns)
			report.add('dropped', path, `Only the first ${MOST_FRAMES} frames are converted.`);
		if (rows * columns === 1) return { frames: [sheet], ms };
		const frame = (i: number): Art => ({
			...sheet,
			width,
			height,
			crop: { x: (i % columns) * width, y: Math.floor(i / columns) * height }
		});
		const rest = Array.from({ length: count - 1 }, (_, i) => frame(i + 1));
		return { frames: [frame(0), ...rest], ms };
	}
	const single = await folder.art(`${directory}/${name}.png`);
	return single && { frames: [single], ms };
}

class Reader {
	#folder: Folder;
	#report: Report;
	#keys: number;
	#settings: Settings;
	#own: Section | undefined;
	#common: Section | undefined;
	#shared: boolean;

	constructor(folder: Folder, report: Report, ini: Map<string, Section>, keys: number) {
		this.#folder = folder;
		this.#report = report;
		this.#keys = keys;
		this.#own = ini.get(`${keys}K`);
		// Quaver's own skins ask for the shared pictures in all key counts but these two. For the two
		// they also have every setting, which goes before the shared ones of this skin.
		const complete = keys === 4 || keys === 7;
		this.#shared = new Settings([this.#own]).flag('UseFallback', !complete);
		this.#common = this.#shared ? ini.get('SHAREDK') : undefined;
		this.#settings = new Settings([this.#own, complete ? undefined : this.#common]);
	}

	/** Looks in the folder of the key count, then in the shared one if the skin asks for it. */
	async #strip(kind: string, name: string, sharedName = name, ms = 0): Promise<Strip | null> {
		const strip = await stripOf(this.#folder, this.#report, `${this.#keys}k/${kind}`, name, ms);
		if (strip || !this.#shared) return strip;
		return stripOf(this.#folder, this.#report, `sharedk/${kind}`, sharedName, ms);
	}

	async #image(kind: string, name: string, sharedName = name): Promise<Art | null> {
		const art = await this.#folder.art(`${this.#keys}k/${kind}/${name}.png`);
		if (art || !this.#shared) return art;
		return this.#folder.art(`sharedk/${kind}/${sharedName}.png`);
	}

	async layout(): Promise<Layout> {
		const [keys, settings, report] = [this.#keys, this.#settings, this.#report];
		const base = settings.text('DefaultSkin') ?? '';
		const defaults = DEFAULTS[Object.hasOwn(DEFAULTS, base) ? (base as 'Bar') : 'Bar'];
		const at = keys === 4 ? 0 : 1;
		const complete = keys === 4 || keys === 7;
		// The few settings that Quaver's own skins do not have for 4K and 7K.
		const rare = new Settings([this.#own, this.#common]);
		const size = Math.max(1, settings.whole('ColumnSize', defaults.columnSize[at]));
		const gap = settings.whole('NotePadding', 0);
		const padding = settings.whole('StageReceptorPadding', 0);
		const receptorBottom = 768 - settings.whole('ReceptorPosOffsetY', defaults.receptorPosOffsetY);
		const noteWidth = settings.whole('WidthForNoteHeightScale', 0) * QUAVER_PIXEL;
		const bySnap = settings.flag('ColorObjectsBySnapDistance', defaults.bySnap);
		const sheets = settings.flag('UseHitObjectSheet', defaults.rotations);
		const perLane = rare.flag('UsePerLaneSpriteSheets', defaults.rotations && !complete);
		/** Lists come from the skin, then from Quaver's for this key count, then from the shared part. */
		const list = (key: string, otherwise: number[] | undefined) =>
			new Settings([this.#own]).list(key) ??
			otherwise ??
			(this.#common && new Settings([this.#common]).list(key));
		const turns = (rotated: boolean, by: string, otherwise: number[] | undefined) => {
			const angles = list(by, defaults.rotations ? otherwise : undefined);
			return (lane: number) => (rotated ? (angles?.[lane] ?? 0) : 0);
		};
		const noteTurn = turns(
			settings.flag('RotateHitObjectsByColumn', defaults.rotations),
			'HitObjectRotations',
			TURNS[keys]
		);
		const receptorTurn = turns(
			rare.flag('RotateReceptorsByColumn', defaults.rotations && !complete),
			'ReceptorRotations',
			// Not a mistake here: the arrow skin has these two for 2K.
			complete ? undefined : keys === 2 ? [90, 0] : TURNS[keys]
		);
		const lanesOf = (key: string, arrows?: Record<number, number[]>) => {
			const lanes = list(key, (defaults.shape === 'arrow' ? arrows : SHARED_LANES)?.[keys]);
			return (lane: number) => lanes?.[lane] || 1;
		};
		const sharedNote = lanesOf('HitObjectFallbacks', SHARED_ARROWS);
		const sharedBody = lanesOf('HoldBodyFallbacks');
		const sharedEnd = lanesOf('HoldEndFallbacks');
		const sharedReceptor = lanesOf('ReceptorFallbacks', SHARED_ARROWS);
		const tint = (lane: number): Colour =>
			settings.colour(`ColumnColor${lane + 1}`) ?? [225, 230, 235, 255];
		const plainArt = (what: string, lane: number, height: number, shape = defaults.shape): Art => {
			report.add(
				'approximated',
				what,
				'The skin has no picture for some columns. Quaver would use its own there, which may not be copied, so Watari drew a plain one.',
				keys
			);
			const [r, g, b] = tint(lane);
			return drawn(what, shape, [r, g, b, 255], 256, Math.max(1, Math.round(256 * height)));
		};

		/** The pictures of one lane, one per note value if the skin is coloured by rhythm. */
		const objects = async (name: string, lane: number): Promise<Some<Art> | null> => {
			const shared = sharedNote(lane);
			const turn = noteTurn(lane);
			const turned = (art: Art): Art => (turn ? { ...art, turn } : art);
			if (sheets) {
				const suffix = (of: number) => (perLane ? `-sheet-${of}` : '-sheet');
				const strip = await this.#strip(
					'HitObjects',
					`${name.replace('holdhitobject', 'holdobject')}${suffix(lane + 1)}`,
					`${name.replace('holdhitobject', 'holdobject')}${suffix(shared)}`
				);
				if (!strip) return null;
				const [first, ...others] = strip.frames;
				if (!bySnap) return [turned(first)];
				// The last picture fills up a sheet that is too short.
				const last = strip.frames.at(-1) ?? first;
				return [turned(first), ...RHYTHMS.slice(1).map((_, i) => turned(others[i] ?? last))];
			}
			const first = await this.#image('HitObjects', `${name}-${lane + 1}`, `${name}-${shared}`);
			if (!first) return null;
			const arts: Some<Art> = [turned(first)];
			for (const snap of bySnap ? SNAPS : [])
				arts.push(
					turned(
						(await this.#image(
							'HitObjects',
							`${name}-${lane + 1}-${snap}`,
							`${name}-${shared}-${snap}`
						)) ?? first
					)
				);
			return arts;
		};

		const columns: Column[] = [];
		for (let lane = 0; lane < keys; lane++) {
			const note: Some<Art> = (await objects('note-hitobject', lane)) ?? [
				{ ...plainArt('Notes', lane, defaults.note), turn: noteTurn(lane) }
			];
			const head = (await objects('note-holdhitobject', lane)) ?? note;
			const body = (await this.#strip(
				'HitObjects',
				`note-holdbody-${lane + 1}`,
				`note-holdbody-${sharedBody(lane)}`,
				30
			)) ?? { frames: [plainArt('Hold bodies', lane, 0.4, 'fill')], ms: 30 };
			const tail = settings.flag('DrawLongNoteEnd', true)
				? await this.#image(
						'HitObjects',
						`note-holdend-${lane + 1}`,
						`note-holdend-${sharedEnd(lane)}`
					)
				: null;
			if (!tail && settings.flag('DrawLongNoteEnd', true))
				report.add(
					'approximated',
					'Ends of holds',
					'The skin has no picture for some columns. The holds end without one there.',
					keys
				);
			const shared = sharedReceptor(lane);
			const turn = receptorTurn(lane);
			const receptor = async (state: string): Promise<Placed | null> => {
				const name = `receptor-${state}`;
				const art = await this.#image('Receptors', `${name}-${lane + 1}`, `${name}-${shared}`);
				return (
					art && {
						art: turn ? { ...art, turn } : art,
						height: (art.height / art.width) * size,
						bottom: receptorBottom
					}
				);
			};
			const up = (await receptor('up')) ?? {
				art: {
					...plainArt('Receptors', lane, defaults.receptor[at]),
					turn: noteTurn(lane),
					colour: [...tint(lane).slice(0, 3), 70] as unknown as Colour
				},
				height: defaults.receptor[at] * size,
				bottom: receptorBottom
			};
			const pixel = (key: string, otherwise: number) =>
				(Math.max(0, settings.whole(key, otherwise)) / 100) * QUAVER_PIXEL;
			const tapPercent = settings.whole('HitLightingScale', 100);
			columns.push({
				width: size,
				gap: lane < keys - 1 ? gap : 0,
				note: mapSome(note, still),
				head: mapSome(head, still),
				body,
				tail,
				receptor: up,
				// Quaver swaps the picture and keeps the size.
				pressed: { ...up, art: (await receptor('down'))?.art ?? up.art },
				tapScale: pixel('HitLightingScale', 100),
				holdScale: pixel('HoldLightingScale', tapPercent),
				background: null,
				// The light takes this colour, and without one it cannot be seen.
				light: colour(this.#own?.get(`ColumnColor${lane + 1}`)) ?? null
			});
		}

		const height = columns[0]?.receptor.height ?? 0;
		if (columns.some(({ receptor }) => Math.abs(receptor.height - height) > 1))
			report.add(
				'approximated',
				'Hit position',
				'The receptors have different heights, which gives every column its own hit position in Quaver. The one of the first column is used for all.',
				keys
			);
		const receptorTop = receptorBottom - height;
		const hitY = receptorTop + settings.whole('HitPosOffsetY', defaults.hitPosOffsetY[at]);
		const width = size * keys + gap * (keys - 1);
		const lighting = (name: string, fps: string) =>
			this.#strip('Lighting', name, name, 1000 / Math.max(1, settings.whole(fps, 60)));
		const beside = async (side: string) => {
			const art = await this.#image('Stage', `stage-${side}-border`);
			// As high as the screen, at its own proportions.
			return art && { art, width: (art.width / art.height) * 768 };
		};
		const mask = await this.#image('Stage', 'stage-bgmask');
		const alpha = Math.min(1, Math.max(0, settings.decimal('BgMaskAlpha', 1)));
		const overlay = await this.#image('Stage', 'stage-hitposition-overlay');
		const overlayHeight = overlay
			? Math.max(0, (overlay.height / overlay.width) * (width + 2 * padding))
			: 0;
		const light = await this.#image('Lighting', 'column-lighting');
		if (settings.whole('ScratchLaneSize', 0) > 0 && keys === 7)
			report.add('dropped', 'Scratch lane', 'The 7K+1 layout is not converted.', keys);
		if (settings.whole('ComboPosX', 0) !== 0)
			report.add('approximated', 'Combo', 'It stands in the middle of the stage.', keys);

		return {
			keys,
			columns,
			centre: settings.whole('ColumnAlignment', 0),
			hitY,
			noteBase: noteWidth > 0 ? noteWidth : size,
			scroll: 'down',
			receptorsOnTop: settings.flag('ReceptorsOverHitObjects', defaults.receptorsOnTop),
			flipNotes: settings.flag('FlipNoteImagesOnUpscroll', defaults.flipNotes),
			flipTails: settings.flag('FlipNoteEndImagesOnUpscroll', true),
			bodyRepeats: false,
			comboY: 384 + settings.whole('ComboPosY', -40),
			judgementY: 384 + settings.whole('JudgementBurstPosY', 108),
			barLine: settings.colour('TimingLineColor') ?? [255, 255, 255, 255],
			lines: null,
			backdrop: mask
				? { art: mask, alpha }
				: { art: drawn('stage', 'fill', [20, 20, 20, 255], 8, 8), alpha },
			left: await beside('left'),
			right: await beside('right'),
			padding,
			// Its lower edge is on the hit line.
			hint:
				overlay && overlayHeight >= 1
					? { art: overlay, height: overlayHeight, y: -overlayHeight / 2 }
					: null,
			hitLine: null,
			light: light && {
				art: light,
				height: (light.height / light.width) * size * settings.decimal('ColumnLightingScale', 1),
				bottom: receptorTop - settings.whole('ColumnLightingOffsetY', 0)
			},
			tap: await lighting('hitlighting', 'HitLightingFps'),
			hold: await lighting('holdlighting', 'HoldLightingFps'),
			glow: {
				x: settings.whole('HitLightingX', 0),
				y:
					receptorBottom -
					height / 2 +
					settings.whole('HitLightingY', defaults.shape === 'circle' && keys !== 4 ? 28 : 0) -
					hitY
			}
		};
	}
}

export function reportUnusedQuaver(folder: Folder, report: Report): void {
	folder.use('skin.ini');
	reportUnused(folder, report, [
		[/(^|\/)hitobjects\/note-mine/, 'Mines', 'Watari does not convert the look of mines.'],
		[/^\d+k\/editor\//, 'Editor images', 'Skins of the other games have none.'],
		[/^\d+k\/lanecover\//, 'Lane covers', 'The other games draw their own.'],
		[/^sharedk\//, 'Shared images', 'The key counts of this skin do not use them.'],
		[/distant-overlay|timingbar/, 'Stage overlays', 'The other games have no place for them.'],
		[/^judgements\//, 'Judgement counter images', 'The other games have no place for them.'],
		[/^sfx\//, 'Other sounds', 'The other games have no matching sound, or take it from the map.'],
		[
			/^(hitbubbles|multiplayer|scoreboard|skip|grades|numbers|health|pause|cursor|comboalert|backgrounds|warnings?|lighting)\//,
			'Interface images',
			'The other games have no matching image.'
		]
	]);
}
