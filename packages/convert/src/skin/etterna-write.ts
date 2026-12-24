import { safeName } from '../paths.ts';
import { InputError } from '../types.ts';
import { ETTERNA_COLUMN, ETTERNA_MODES, ETTERNA_UNIT, type Mode } from './etterna-read.ts';
import type { Layer } from './image.ts';
import { meanWidth, type Art, type Layout, type Placed, type Skin, type Strip } from './model.ts';
import type { Report } from './folder.ts';
import { centred, first, Output } from './output.ts';

/** Etterna moves the texture by a fixed part of its height for each note value. */
const COLOURS = 8;
const even = (value: number): number => Math.max(2, 2 * Math.ceil(value / 2 - 0.01));
/** Textures of other sizes get empty space, which shows when they repeat or move. */
const power = (value: number): number =>
	2 ** Math.min(11, Math.max(1, Math.ceil(Math.log2(value) - 0.01)));
/** The options that Etterna looks for before noteskins, and the skins that all others build on. */
const TAKEN = new Set(
	(
		'default common clearall resetspeed life lives bar battery lifetime norecover power-drop suddendeath ' +
		'death normal-drain boost brake land wave expand dwiwave boomerang drunk dizzy confusion mini tiny ' +
		'flip invert tornado tipsy bumpy beat xmode twirl roll hidden hiddenoffset sudden suddenoffset ' +
		'stealth blink randomvanish turn mirror backwards left right shuffle softshuffle supershuffle ' +
		'hranshuffle little wide big quick bmrize skippy mines attackmines echo stomp jackjs anchorjs ' +
		'icyworld planted floored twister holdrolls nojumps nohands noquads reverse split alternate cross ' +
		'centered noholds norolls nomines nostretch nolifts nofakes dark blind cover randomattacks ' +
		'noattacks playerautoplay holdreleases passmark overhead incoming space hallway distant'
	).split(' ')
);
const lua = (value: number): string => String(Number(value.toFixed(3)));

const REVERSE =
	'string.find(GAMESTATE:GetPlayerState():GetPlayerOptionsString("ModsLevel_Preferred"), "Reverse") ~= nil';

/**
 * A folder name that can be chosen in the game. `PlayerOptions::FromString` cuts the name at commas
 * and spaces, and takes one like `Dark`, `C4` or `2x` for another option.
 */
export function noteskinName(name: string): string {
	const folder = safeName(name.replace(/[\s,]+/g, '_'), 'Skin');
	const option = /^([cm][+-]?(\.?\d|inf|nan)|\d+(\.\d+)?x$)/i;
	return TAKEN.has(folder.toLowerCase()) || option.test(folder) ? `Skin_${folder}` : folder;
}

/** Units of Etterna per unit of the layout. */
function scaleOf(layout: Layout): number {
	const gaps = layout.columns.slice(0, -1).map(({ gap }) => gap);
	const gap = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
	return ETTERNA_COLUMN / Math.max(1, meanWidth(layout) + gap);
}

/** The receptor size a player sets in Etterna to see the columns as wide as here, in percent. */
const receptorSize = (layout: Layout): number => Math.round(100 / (scaleOf(layout) * ETTERNA_UNIT));

/**
 * Writes a noteskin that builds on the one named `common`, which every Etterna has. Etterna also
 * looks in `default`, whose files for Down go before anything named Fallback, so every column has
 * files of its own.
 */
export async function writeEtterna(
	skin: Skin,
	name: string,
	author: string,
	out: Output,
	folder = noteskinName(name)
): Promise<void> {
	const { report } = out;
	const chosen = skin.layouts.flatMap((layout) => {
		const mode = ETTERNA_MODES.find(({ keys }) => keys === layout.keys);
		if (mode) return [{ layout, mode }];
		const why = 'Watari writes skins with 4K and 7K for Etterna.';
		report.add('dropped', `${layout.keys}K`, why, layout.keys);
		return [];
	});
	if (chosen.length === 0)
		throw new InputError('Etterna skins can be written for 4K and 7K only. Choose one of them.');
	if (folder !== safeName(name, 'Skin'))
		report.add(
			'approximated',
			`Name: ${folder}`,
			'Etterna cannot choose a noteskin whose name has spaces or commas, or is one of its options.'
		);
	for (const { layout, mode } of chosen) {
		await new Writer(layout, mode, `NoteSkins/${mode.folder}/${folder}`, out).write(name, author);
		reportTheme(skin, layout, report);
	}
}

function reportTheme(skin: Skin, layout: Layout, report: Report): void {
	const theme = [
		skin.judgements.size > 0 && 'judgements',
		skin.combo && 'combo digits',
		skin.score && 'score digits',
		(layout.backdrop || layout.left || layout.right || layout.lines) && 'stage',
		(layout.hint || layout.hitLine) && 'hit line',
		skin.extras.size > 0 && 'cursor, pause screen, grades and health bar',
		skin.sounds.size > 0 && 'sounds'
	].filter(Boolean);
	if (theme.length > 0)
		report.add(
			'dropped',
			'Everything around the notes',
			`In Etterna this belongs to the theme, not to the noteskin: ${theme.join(', ')}.`,
			layout.keys
		);
}

class Writer {
	#layout: Layout;
	#buttons: Mode['buttons'];
	#folder: string;
	#out: Output;
	/** Units of Etterna per unit of the neutral skin. A column and its gap fill one of Etterna's. */
	#unit: number;

	constructor(layout: Layout, { buttons }: Mode, folder: string, out: Output) {
		this.#buttons = buttons;
		this.#layout = layout;
		this.#folder = folder;
		this.#out = out;
		this.#unit = scaleOf(layout);
	}

	#text(file: string, lines: string[]): void {
		this.#out.files.set(`${this.#folder}/${file}`, lines.join('\r\n') + '\r\n');
	}

	/** Paints pictures of one column below each other. Sizes are in units of Etterna. */
	async #picture(
		name: string,
		arts: Art[],
		width: number,
		height: number,
		{ box = even(height), exact = false } = {}
	): Promise<void> {
		const wide = Math.max(ETTERNA_COLUMN, even(width));
		const sharp = Math.min(4, Math.max(1, ...arts.map((art) => art.width / width)));
		const size = (value: number) =>
			exact ? Math.min(1024, power(value * sharp)) : even(value * sharp);
		const [w, h] = [size(wide), size(box)];
		const layers = arts.map((art, i): Layer => {
			const [sx, sy] = [w / wide, h / box];
			return {
				art,
				x: ((wide - width) / 2) * sx,
				y: i * h + ((box - height) / 2) * sy,
				width: width * sx,
				height: height * sy
			};
		});
		const grid = arts.length > 1 ? ` 1x${arts.length}` : '';
		await this.#out.paint(
			`${this.#folder}/${name}${grid} (res ${wide}x${box * arts.length}, 32bpp).png`,
			w,
			h * arts.length,
			layers
		);
	}

	async write(name: string, author: string): Promise<void> {
		const { keys, columns, noteBase, bodyRepeats, flipNotes, flipTails, receptorsOnTop } =
			this.#layout;
		const { report } = this.#out;
		const unit = this.#unit;
		const coloured = columns.some(({ note, head }) => note.length > 1 || head.length > 1);
		const widths = columns.map(({ width }) => width);
		if (Math.max(...widths) - Math.min(...widths) > 0.5)
			report.add(
				'approximated',
				'Column widths',
				'Etterna has one width for all columns. The pictures keep their widths inside of it.',
				keys
			);

		const receptors: string[] = [];
		const lights: string[] = [];
		for (const [i, button] of this.#buttons.entries()) {
			const column = columns[i];
			if (!column) continue;
			const width = column.width * unit;
			const tall = (art: Art) => (art.height / art.width) * noteBase * unit;
			for (const [what, strips] of [
				['Note', column.note],
				['Head', column.head]
			] as const) {
				if (strips.some(({ frames }) => frames.length > 1))
					report.add('approximated', 'Animated notes', 'They stand still in Etterna.', keys);
				const arts = coloured
					? Array.from({ length: COLOURS }, (_, rhythm) => first(strips[rhythm] ?? strips[0]))
					: [first(strips[0])];
				await this.#picture(`_${button} ${what}`, arts, width, tall(arts[0] ?? first(strips[0])), {
					exact: coloured
				});
			}
			await this.#body(button, column.body, width);
			if (column.tail) {
				// Without a border: Etterna would mix its black into the edge, as a line across the hold.
				const box = Math.max(1, Math.round(tall(column.tail)));
				const options = { box, exact: true };
				await this.#picture(`${button} Hold Tail`, [column.tail], width, box, options);
			}

			// Etterna puts the middle of a note on the middle of the receptor.
			const middle = this.#layout.hitY - tall(first(column.note[0])) / unit / 2;
			const away = ({ bottom, height }: Placed) => lua((bottom - height / 2 - middle) * unit);
			await this.#picture(
				`_${button} Up`,
				[column.receptor.art],
				width,
				column.receptor.height * unit
			);
			await this.#picture(
				`_${button} Held`,
				[column.pressed.art],
				width,
				column.pressed.height * unit
			);
			receptors.push(`\t${button} = { ${away(column.receptor)}, ${away(column.pressed)} },`);
			const { light } = this.#layout;
			if (light && light.height >= 1 && column.light) {
				if (lights.length === 0)
					await this.#picture('_Light', [light.art], ETTERNA_COLUMN, light.height * unit);
				const colour = column.light.map((value) => lua(value / 255)).join(', ');
				const y = away({ art: light.art, height: light.height, bottom: light.bottom });
				lights.push(`\t${button} = { y = ${y}, colour = { ${colour} } },`);
			}
		}
		if (columns.some(({ note }) => note.length > COLOURS))
			report.add(
				'approximated',
				'Note colours',
				'Etterna gets eight. Notes finer than 64ths take the colour of the 64ths.',
				keys
			);
		if (receptorsOnTop)
			report.add(
				'approximated',
				'Order',
				'Etterna draws notes over the receptors, never below.',
				keys
			);

		const tails = columns.some(({ tail }) => tail);
		const sheet = ['TapNote', 'HoldHead'].map(
			(part) => `${part}NoteColorTextureCoordSpacingY=${coloured ? 1 / COLOURS : 0}`
		);
		this.#text('metrics.ini', [
			'[Global]',
			'FallbackNoteSkin=common',
			'',
			'[NoteDisplay]',
			...sheet,
			`TapNoteNoteColorCount=${COLOURS}`,
			`HoldHeadNoteColorCount=${COLOURS}`,
			'StartDrawingHoldBodyOffsetFromHead=0',
			'StopDrawingHoldBodyOffsetFromTail=0',
			'FlipHeadAndTailWhenReverse=1',
			'FlipHoldBodyWhenReverse=1',
			`UseStretchHolds=${bodyRepeats ? 0 : 1}`
		]);
		const flipped = [flipNotes && ['Tap Note', 'Hold Head'], flipTails && tails && ['Hold Tail']]
			.flatMap((list) => list || [])
			.map((element) => `["${element}"] = true`);
		this.#text('NoteSkin.lua', [
			`-- ${name.replace(/[\r\n]/g, ' ')} by ${author.replace(/[\r\n]/g, ' ')}, converted by Watari.`,
			'local ret = ... or {}',
			'',
			'-- Rolls look like holds.',
			'local function plain(element)',
			'\tif element == "Tap Lift" or element == "Tap Fake" then return "Tap Note" end',
			'\telement = element:gsub("^Roll ", "Hold ")',
			'\tif element:find("^Hold %a+ %a+$") then element = element:gsub(" %a+$", "") end',
			'\treturn element',
			'end',
			'ret.Redir = function(button, element)',
			'\treturn button, plain(element)',
			'end',
			'',
			'-- The ends of holds are drawn as tails, over the body.',
			`local tails = ${tails}`,
			`local flipped = { ${flipped.join(', ')} }`,
			'ret.Blank = {}',
			'for _, kind in ipairs({ "Hold", "Roll" }) do',
			'\tfor _, state in ipairs({ "Active", "Inactive" }) do',
			'\t\tret.Blank[kind .. " Topcap " .. state] = true',
			'\t\tret.Blank[kind .. " Bottomcap " .. state] = true',
			'\t\tret.Blank[kind .. " Tail " .. state] = not tails',
			'\tend',
			'end',
			'',
			'-- Pictures are the way up they are when notes fall down.',
			'local load = ret.Load',
			'ret.Load = function()',
			'\tlocal t = load()',
			`\tlocal reverse = ${REVERSE}`,
			'\tif flipped[plain(Var "Element")] and not reverse then t.BaseRotationX = 180 end',
			'\treturn t',
			'end',
			'return ret'
		]);
		for (const [element, file] of [
			['Tap Note', 'Note'],
			['Hold Head', 'Head']
		])
			for (const button of this.#buttons)
				this.#text(`${button} ${element}.lua`, [
					'return Def.Sprite {',
					`\tTexture = NOTESKIN:GetPath("_${button}", "${file}"),`,
					'\tFrame0000 = 0,',
					'\tDelay0000 = 1',
					'}'
				]);
		this.#receptor(receptors, lights);
		await this.#explosion();

		report.add('converted', 'Notes and holds', '', keys);
		report.add('converted', 'Receptors', '', keys);
		if (lights.length > 0) report.add('converted', 'Column lights', '', keys);
		report.add(
			'dropped',
			'Column width and hit position',
			`They are settings of the player in Etterna. For the size of the original, set the receptor size to ${receptorSize(this.#layout)}%.`,
			keys
		);
	}

	async #body(button: string, body: Strip, width: number): Promise<void> {
		if (body.frames.length > 1)
			this.#out.report.add(
				'approximated',
				'Animated holds',
				'They stand still in Etterna.',
				this.#layout.keys
			);
		const art = first(body);
		const height = Math.max(1, (art.height / art.width) * width);
		// The file is the way up it is when notes rise.
		const { flip, ...rest } = art;
		await this.#picture(
			`${button} Hold Body`,
			[{ ...rest, ...(flip ? {} : { flip: true }) }],
			width,
			Math.min(512, Math.round(height)),
			{ box: Math.min(512, Math.max(1, Math.round(height))), exact: true }
		);
	}

	#receptor(receptors: string[], lights: string[]): void {
		const lines = [
			`local reverse = ${REVERSE}`,
			'local side = reverse and 1 or -1',
			'local button = Var "Button"',
			'-- How far the pictures are from the middle of a note.',
			'local places = {',
			...receptors,
			'}',
			'local lights = {',
			...lights,
			'}',
			'local t = Def.ActorFrame {}',
			'local light = lights[button]',
			'if light then',
			'\tt[#t + 1] = Def.Sprite {',
			'\t\tTexture = NOTESKIN:GetPath("", "_Light"),',
			'\t\tInitCommand = function(self)',
			'\t\t\tlocal c = light.colour',
			'\t\t\tself:y(light.y * side):zoomy(side):diffuse(c[1], c[2], c[3], 0)',
			'\t\tend,',
			'\t\tPressCommand = function(self) self:finishtweening():diffusealpha(light.colour[4]) end,',
			'\t\tLiftCommand = function(self) self:stoptweening():linear(0.15):diffusealpha(0) end',
			'\t}',
			'end',
			...['Up', 'Held'].flatMap((name, i) => [
				't[#t + 1] = Def.Sprite {',
				`\tTexture = NOTESKIN:GetPath("_" .. button, "${name}"),`,
				`\tInitCommand = function(self) self:y(places[button][${i + 1}] * side):zoomy(side):visible(${i === 0}) end,`,
				`\tPressCommand = function(self) self:visible(${i === 1}) end,`,
				`\tLiftCommand = function(self) self:visible(${i === 0}) end`,
				'}'
			]),
			'return t'
		];
		for (const button of this.#buttons) this.#text(`${button} Receptor.lua`, lines);
	}

	async #explosion(): Promise<void> {
		const { tap, hold, glow, columns, noteBase, hitY } = this.#layout;
		const column = columns[0];
		if (!column) return;
		const unit = this.#unit;
		const lines = ['local t = Def.ActorFrame {}'];
		const art = first(column.note[0]);
		const middle = hitY - ((art.height / art.width) * noteBase) / 2;
		const place = `self:x(${lua(glow.x * unit)}):y(${lua((hitY + glow.y - middle) * unit)} * side):blend("BlendMode_Add")`;
		lines.push(`local side = ${REVERSE} and 1 or -1`);
		for (const [strip, file, scale, what] of [
			[tap, '_Tap Light', column.tapScale, 'Hit lighting'],
			[hold, '_Hold Light', column.holdScale, 'Hold lighting']
		] as const) {
			// Quaver skins switch the lighting off with a size of nothing.
			if (!strip || first(strip).width * scale * unit < 1) continue;
			const { width, height, frames } = centred(strip.frames);
			const across = Math.ceil(Math.sqrt(frames.length));
			const down = Math.ceil(frames.length / across);
			const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
			const layers = frames.flatMap((frame, i) =>
				frame.map((layer) => ({
					...layer,
					x: layer.x + (i % across) * w,
					y: layer.y + Math.floor(i / across) * h
				}))
			);
			const [rx, ry] = [width, height].map((side) => Math.max(1, Math.round(side * scale * unit)));
			await this.#out.paint(
				`${this.#folder}/${file} ${across}x${down} (res ${(rx ?? 1) * across}x${(ry ?? 1) * down}, 32bpp).png`,
				w * across,
				h * down,
				layers
			);
			const seconds = lua((frames.length * Math.max(1, strip.ms)) / 1000);
			const single = frames.length === 1;
			lines.push(
				't[#t + 1] = Def.Sprite {',
				`\tTexture = NOTESKIN:GetPath("", "${file}"),`,
				`\tFrames = Sprite.LinearFrames(${frames.length}, ${single ? 1 : seconds}),`,
				`\tInitCommand = function(self) ${place}:diffusealpha(0) end,`
			);
			if (strip === tap) {
				lines.push(
					'\tFlashCommand = function(self)',
					single
						? '\t\tself:finishtweening():diffusealpha(1):linear(0.2):diffusealpha(0)'
						: `\t\tself:finishtweening():setstate(0):diffusealpha(1):sleep(${seconds}):diffusealpha(0)`,
					'\tend,'
				);
				for (const rank of [1, 2, 3, 4, 5])
					lines.push(`\tW${rank}Command = function(self) self:playcommand("Flash") end,`);
			} else
				for (const kind of ['Holding', 'Roll'])
					lines.push(
						`\t${kind}OnCommand = function(self) self:finishtweening():diffusealpha(1) end,`,
						`\t${kind}OffCommand = function(self) self:finishtweening():diffusealpha(0) end,`
					);
			lines.push('}');
			this.#out.report.add('converted', what, '', this.#layout.keys);
		}
		this.#text('Fallback Explosion.lua', [...lines, 'return t']);
	}
}
