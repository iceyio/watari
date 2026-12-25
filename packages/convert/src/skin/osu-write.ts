import {
	HINT_STRETCH,
	JUDGEMENT_NAMES,
	LIGHTING_WIDTH,
	OSU_EXTRAS,
	OSU_SOUNDS,
	OSU_UNIT,
	SCORE_SCALE,
	settled
} from './osu-read.ts';
import type { Layer } from './image.ts';
import {
	RHYTHMS,
	SCREEN_WIDTH,
	stageWidth,
	type Art,
	type Colour,
	type Digits,
	type Layout,
	type Placed,
	type Rank,
	type Skin,
	type Strip
} from './model.ts';
import { first, look, Output, retimed } from './output.ts';

/** Quaver shows its cursor at 40 of 1080 pixels, osu! at its own size. */
const CURSOR = (40 * 768) / 1080;

const text = ([r, g, b, a]: Colour): string => [r, g, b, a].map(Math.round).join(',');
/** osu! applies the alpha of some colours twice. */
const halved = ([r, g, b, a]: Colour): Colour => [r, g, b, Math.sqrt(a / 255) * 255];

export async function writeOsu(
	skin: Skin,
	name: string,
	author: string,
	rhythm: number,
	out: Output
): Promise<void> {
	const sections: string[] = [];
	for (const layout of skin.layouts) sections.push(await new Writer(out, layout, rhythm).write());

	const fonts: string[] = [];
	if (skin.score) {
		await digits(out, 'score', skin.score, 1 / SCORE_SCALE);
		fonts.push('ScorePrefix: score', `ScoreOverlap: ${overlap(skin.score, 1 / SCORE_SCALE)}`);
	}
	if (skin.combo) {
		await digits(out, 'combo', skin.combo, 1);
		fonts.push('ComboPrefix: combo', `ComboOverlap: ${overlap(skin.combo, 1)}`);
	}
	await judgements(out, skin);
	await shared(out, skin);

	const general = [
		`Name: ${name}`,
		`Author: ${author}`,
		'Version: latest',
		`CursorCentre: ${skin.cursorCentred ? 1 : 0}`,
		'CursorRotate: 0',
		'CursorTrailRotate: 0'
	];
	out.files.set(
		'skin.ini',
		[
			['[General]', ...general].join('\r\n'),
			...(fonts.length > 0 ? [['[Fonts]', ...fonts].join('\r\n')] : []),
			...sections
		].join('\r\n\r\n') + '\r\n'
	);
}

const overlap = (font: Digits, scale: number) => Math.round(font.overlap * scale);

/**
 * A picture osu! draws at its own size, with a second one of twice the size for large screens.
 * Sizes are in units.
 */
async function sized(
	out: Output,
	name: string,
	width: number,
	height: number,
	layers: Layer[]
): Promise<void> {
	if (width < 0.5 || height < 0.5) {
		await out.blank(`${name}.png`);
		await out.blank(`${name}@2x.png`);
		return;
	}
	const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
	const at = (factor: number) =>
		layers.map((layer) => ({
			...layer,
			x: (layer.x * w * factor) / width,
			y: (layer.y * h * factor) / height,
			width: (layer.width * w * factor) / width,
			height: (layer.height * h * factor) / height
		}));
	await out.paint(`${name}.png`, w, h, at(1));
	await out.paint(`${name}@2x.png`, w * 2, h * 2, at(2));
}

/** The whole picture with that height, at its own proportions. */
async function tall(out: Output, name: string, art: Art, height: number): Promise<void> {
	if (height < 0.5) {
		await out.blank(`${name}.png`);
		await out.blank(`${name}@2x.png`);
		return;
	}
	const width = (art.width / art.height) * height;
	await sized(out, name, width, height, [{ art, x: 0, y: 0, width, height }]);
}

async function digits(out: Output, prefix: string, font: Digits, scale: number): Promise<void> {
	for (const [glyph, { art, height }] of font.glyphs)
		await tall(out, `${prefix}-${glyph}`, art, height * scale);
	out.report.add('converted', prefix === 'score' ? 'Score digits' : 'Combo digits', '');
}

async function judgements(out: Output, skin: Skin): Promise<void> {
	if (skin.judgements.size === 0) {
		out.report.add('dropped', 'Judgements', 'The skin has none. osu! shows its own instead.');
		return;
	}
	for (const [rank, { strip, height }] of skin.judgements) {
		const [, name] = JUDGEMENT_NAMES[rank as Rank];
		const { frames } = strip;
		for (const [i, art] of frames.entries())
			await tall(out, frames.length > 1 ? `${name}-${i}` : name, art, height / settled(rank));
		if (retimed(strip, 50))
			out.report.add(
				'approximated',
				'Judgement animations',
				'osu! always plays them at 20 frames per second.'
			);
	}
	if (skin.judgements.size < 6)
		out.report.add(
			'dropped',
			'Some judgements',
			`The skin has ${skin.judgements.size} of 6. osu! shows its own for the others.`
		);
	out.report.add('converted', 'Judgements', '');
}

async function shared(out: Output, skin: Skin): Promise<void> {
	const cursor = skin.extras.get('cursor');
	if (cursor) {
		const side = Math.max(cursor.width, cursor.height);
		const scale = CURSOR / side;
		const [width, height] = [cursor.width * scale, cursor.height * scale];
		const x = skin.cursorCentred ? (CURSOR - width) / 2 : 0;
		const y = skin.cursorCentred ? (CURSOR - height) / 2 : 0;
		await sized(out, 'cursor', CURSOR, CURSOR, [{ art: cursor, x, y, width, height }]);
		await out.blank('cursortrail.png');
		await out.blank('cursormiddle.png');
	}
	for (const [extra, art] of skin.extras) {
		const name = OSU_EXTRAS[extra];
		if (extra.startsWith('health')) {
			// osu! turns the bar on its side next to the stage.
			const [width, height] = [art.height, art.width];
			const x = (width - art.width) / 2;
			const y = (height - art.height) / 2;
			const layer = { art: { ...art, turn: 90 }, x, y, width: art.width, height: art.height };
			await out.paint(`${name}.png`, width, height, [layer]);
		} else if (extra !== 'cursor') await out.copy(`${name}.png`, art);
	}
	if (skin.extras.has('health-background') || skin.extras.has('health-foreground')) {
		for (const name of ['scorebar-ki', 'scorebar-kidanger', 'scorebar-kidanger2'])
			await out.blank(`${name}.png`);
		out.report.add(
			'approximated',
			'Health bar',
			'The games place it differently. Its pictures are turned to fit.'
		);
	}
	const others = [...skin.extras.keys()].filter((extra) => !extra.startsWith('health'));
	if (others.length > 0)
		out.report.add('converted', 'Cursor, pause screen and grades', others.join(', '));
	for (const [sound, { file, extension }] of skin.sounds)
		out.files.set(`${OSU_SOUNDS[sound]}.${extension}`, file);
	if (skin.sounds.size > 0)
		out.report.add('converted', 'Sounds', [...skin.sounds.keys()].join(', '));
	// Without these, osu! would add its own effects.
	for (const name of ['particle50', 'particle100', 'particle300', 'comboburst-mania', 'star2'])
		await out.blank(`${name}.png`);
	await out.blank('mania-stage-bottom.png');
}

class Writer {
	#out: Output;
	#layout: Layout;
	#rhythm: number;
	/** Names of pictures that are written already, since columns often share them. */
	#names = new Map<string, string>();
	#lines: string[] = [];

	constructor(out: Output, layout: Layout, rhythm: number) {
		this.#out = out;
		this.#layout = layout;
		this.#rhythm = rhythm;
	}

	#set(key: string, value: string | number): void {
		this.#lines.push(`${key}: ${value}`);
	}

	#name(what: string): string {
		return `${this.#layout.keys}k-${what}`;
	}

	/** Writes a picture under a name of its own unless the same one is there. */
	async #once(key: unknown, name: string, write: (name: string) => Promise<void>): Promise<string> {
		const known = this.#names.get(JSON.stringify(key));
		if (known !== undefined) return known;
		await write(this.#name(name));
		this.#names.set(JSON.stringify(key), this.#name(name));
		return this.#name(name);
	}

	/** Notes keep their pixels, since osu! makes them as wide as the column. */
	#strip({ frames }: Strip, name: string): Promise<string> {
		return this.#once(['strip', frames.map(look)], name, async (path) => {
			for (const [i, art] of frames.entries())
				await this.#out.copy(frames.length > 1 ? `${path}-${i}.png` : `${path}.png`, art);
		});
	}

	#receptor({ art, height, bottom }: Placed, width: number, name: string): Promise<string> {
		// osu! puts the lower edge at the end of the screen.
		const all = Math.max(1, height + 768 - bottom);
		return this.#once(['receptor', look(art), width, height, all], name, (path) =>
			sized(this.#out, path, width, all, [{ art, x: 0, y: 0, width, height }])
		);
	}

	async write(): Promise<string> {
		const layout = this.#layout;
		const { keys, columns } = layout;
		const report = this.#out.report;
		const widths = columns.map(({ width }) => Math.max(1, Math.round(width / OSU_UNIT)));
		const gaps = columns.slice(0, -1).map(({ gap }) => Math.round(gap / OSU_UNIT));
		const stage = [...widths, ...gaps].reduce((a, b) => a + b);
		const left = (SCREEN_WIDTH / 2 + layout.centre) / OSU_UNIT - stage / 2;
		const wanted = Math.round(layout.hitY / OSU_UNIT);
		const hit = Math.min(480, Math.max(240, wanted));
		if (hit !== wanted)
			report.add(
				'approximated',
				'Hit position',
				`osu! takes 240 to 480. This skin would need ${wanted}, so it gets ${hit}.`,
				keys
			);

		this.#lines = ['[Mania]'];
		this.#set('Keys', keys);
		this.#set('ColumnStart', Math.round(left));
		this.#set('ColumnWidth', widths.join(','));
		this.#set('ColumnSpacing', gaps.join(','));
		this.#set('WidthForNoteHeightScale', Math.max(1, Math.round(layout.noteBase / OSU_UNIT)));
		this.#set('HitPosition', hit);
		this.#set('ScorePosition', Math.round(layout.judgementY / OSU_UNIT));
		this.#set('ComboPosition', Math.round(layout.comboY / OSU_UNIT));
		this.#set('NoteBodyStyle', layout.bodyRepeats ? 2 : 0);
		this.#set('KeysUnderNotes', layout.receptorsOnTop ? 0 : 1);
		this.#set('UpsideDown', layout.scroll === 'up' ? 1 : 0);
		this.#set('NoteFlipWhenUpsideDown', layout.flipNotes ? 1 : 0);
		this.#set('NoteFlipWhenUpsideDownT', layout.flipTails ? 1 : 0);
		this.#set('BarlineHeight', '1.4');
		if (layout.barLine) this.#set('ColourBarline', text(layout.barLine));
		this.#set('ColourHold', '255,255,255,255');
		this.#set('ColourBreak', '0,0,0,0');

		await this.#stage(widths.map((width) => width * OSU_UNIT));
		for (const [i, column] of columns.entries()) await this.#column(i, column, widths[i] ?? 1);
		await this.#lighting('tap', 'LightingN', 'Hit lighting');
		await this.#lighting('hold', 'LightingL', 'Hold lighting');

		report.add('converted', 'Notes and holds', '', keys);
		report.add('converted', 'Receptors', '', keys);
		report.add(
			'converted',
			'Layout',
			`Columns ${[...new Set(widths)].join(' and ')} wide, hit position ${hit}, judgements at ${Math.round(layout.judgementY / OSU_UNIT)}, combo at ${Math.round(layout.comboY / OSU_UNIT)}.`,
			keys
		);
		return this.#lines.join('\r\n');
	}

	async #column(i: number, column: Layout['columns'][number], width: number): Promise<void> {
		if (column.note.length > 1)
			this.#out.report.add(
				'approximated',
				'Note colours',
				`The skin colours notes by rhythm. osu! colours them by column only, so every note gets the colour of ${RHYTHMS[this.#rhythm]} notes.`,
				this.#layout.keys
			);
		const n = i + 1;
		const note = column.note[this.#rhythm] ?? column.note[0];
		const head = column.head[this.#rhythm] ?? column.head[0];
		this.#set(`NoteImage${i}`, await this.#strip(note, `note-${n}`));
		this.#set(`NoteImage${i}H`, await this.#strip(head, `head-${n}`));
		this.#set(`NoteImage${i}L`, await this.#strip(column.body, `body-${n}`));
		// osu! turns the end over.
		const tail = column.tail && { ...column.tail, flip: !column.tail.flip };
		this.#set(
			`NoteImage${i}T`,
			tail
				? await this.#strip({ frames: [tail], ms: 0 }, `end-${n}`)
				: await this.#once('blank', 'blank', async (path) => {
						await this.#out.blank(`${path}.png`);
					})
		);
		const units = width * OSU_UNIT;
		this.#set(`KeyImage${i}`, await this.#receptor(column.receptor, units, `key-${n}`));
		this.#set(`KeyImage${i}D`, await this.#receptor(column.pressed, units, `key-${n}-down`));
	}

	async #stage(widths: number[]): Promise<void> {
		const { columns, padding, backdrop, hint, hitLine, light, lines, keys } = this.#layout;
		const out = this.#out;
		const gaps = columns.slice(0, -1).reduce((sum, { gap }) => sum + gap, 0);
		const stage = Math.max(1, widths.reduce((a, b) => a + b) + gaps);

		// osu! has one colour per column instead of a picture.
		let behind: Colour | null = null;
		if (backdrop) {
			const [r, g, b, a] = await out.painter.average(backdrop.art);
			behind = [r, g, b, a * backdrop.alpha];
			if (!backdrop.art.shape)
				out.report.add(
					'approximated',
					'Stage background',
					`osu! takes a colour instead of a picture. It gets the mean colour, ${r}, ${g}, ${b}.`,
					keys
				);
		}
		if (behind && behind[3] > 0 && gaps > 0)
			out.report.add(
				'approximated',
				'Space between columns',
				'osu! draws no background there, so the gaps show what is behind the stage.',
				keys
			);
		for (const [i, { background, light }] of columns.entries()) {
			this.#set(`Colour${i + 1}`, text(halved(behind ?? background ?? [0, 0, 0, 0])));
			// osu! shows a colour without alpha as an opaque one.
			this.#set(`ColourLight${i + 1}`, text(light ?? [0, 0, 0, 1]));
		}
		const none = Array.from({ length: keys + 1 }, () => 0);
		this.#set(
			'ColumnLineWidth',
			(lines?.widths.map((width) => Math.round(width / 0.74)) ?? none).join(',')
		);
		this.#set('ColourColumnLine', text(lines ? halved(lines.colour) : [0, 0, 0, 0]));

		for (const [key, side, x] of [
			['StageLeft', this.#layout.left, 0],
			['StageRight', this.#layout.right, padding]
		] as const) {
			const name = this.#name(key === 'StageLeft' ? 'stage-left' : 'stage-right');
			this.#set(key, name);
			if (!side) await out.blank(`${name}.png`);
			else
				await sized(out, name, Math.max(1, side.width + padding), 768, [
					{ art: side.art, x, y: 0, width: side.width, height: 768 }
				]);
		}

		const hintName = this.#name('stage-hint');
		this.#set('StageHint', hintName);
		if (hint) {
			// osu! puts the middle on the hit line, so there has to be as much below as above.
			const reach = Math.abs(hint.y) + hint.height / 2;
			await sized(out, hintName, stage, (reach * 2) / HINT_STRETCH, [
				{
					art: hint.art,
					x: 0,
					y: (reach + hint.y - hint.height / 2) / HINT_STRETCH,
					width: stage,
					height: hint.height / HINT_STRETCH
				}
			]);
		} else await out.blank(`${hintName}.png`);
		this.#set('JudgementLine', hitLine ? 1 : 0);
		if (hitLine) this.#set('ColourJudgementLine', text(hitLine));

		const lightName = this.#name('stage-light');
		this.#set('StageLight', lightName);
		if (light && columns.some((column) => column.light) && light.height >= 1) {
			const width = stageWidth(this.#layout) / keys;
			await sized(out, lightName, width, light.height, [
				{ art: light.art, x: 0, y: 0, width, height: light.height }
			]);
			this.#set('LightPosition', Math.round(light.bottom / OSU_UNIT));
		} else {
			await out.blank(`${lightName}.png`);
			if (light)
				out.report.add(
					'dropped',
					'Column lights',
					'The skin gives them no colour, so the source game does not show them either.',
					keys
				);
		}
		out.report.add('converted', 'Stage', '', keys);
	}

	async #lighting(kind: 'tap' | 'hold', key: string, what: string): Promise<void> {
		const { columns, glow, keys } = this.#layout;
		const strip = this.#layout[kind];
		const name = this.#name(key.toLowerCase());
		this.#set(key, name);
		const scales = columns.map((column) => column[`${kind}Scale`]);
		const widths = scales.map((scale) => Math.max(1, Math.round(scale * LIGHTING_WIDTH)));
		// One pixel in both directions is how skins switch it off.
		if (!strip || Math.min(...scales) <= 0 || first(strip).width * first(strip).height <= 4) {
			await this.#out.blank(`${name}-0.png`);
			return;
		}
		// osu! puts the middle on the hit line. Space on one side moves the picture to the other.
		const scale = scales.reduce((a, b) => a + b) / keys;
		const [dx, dy] = [glow.x / scale, glow.y / scale];
		const most = 2048;
		for (const [i, art] of strip.frames.entries()) {
			const width = Math.min(most, art.width + 2 * Math.abs(dx));
			const height = Math.min(most, art.height + 2 * Math.abs(dy));
			await this.#out.paint(`${name}-${i}.png`, width, height, [
				{
					art,
					x: (width - art.width) / 2 + dx,
					y: (height - art.height) / 2 + dy,
					width: art.width,
					height: art.height
				}
			]);
		}
		this.#set(`${key}Width`, widths.join(','));
		if (retimed(strip, Math.max(1000 / 60, 170 / strip.frames.length)))
			this.#out.report.add(
				'approximated',
				`${what} animation`,
				'osu! sets the speed itself: 0.17 seconds, or 60 frames per second for long ones.',
				keys
			);
		this.#out.report.add('converted', what, '', keys);
	}
}
