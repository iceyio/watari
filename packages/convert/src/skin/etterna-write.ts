import { safeName } from '../paths.ts';
import { InputError } from '../types.ts';
import { ETTERNA_COLUMN, ETTERNA_MODES, type Mode } from './etterna-read.ts';
import { drawn, type Layer } from './image.ts';
import { meanWidth, type Art, type Layout, type Placed, type Skin, type Strip } from './model.ts';
import { centred, first, Output } from './output.ts';
import { stretchedBody } from './quaver-write.ts';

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
	const width = meanWidth(layout);
	// Columns may overlap, but notes get no wider than two columns.
	return ETTERNA_COLUMN / Math.max(1, width / 2, width + gap);
}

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
	const chosen = skin.layouts.flatMap((layout) => {
		const mode = ETTERNA_MODES.find(({ keys }) => keys === layout.keys);
		return mode ? [{ layout, mode }] : [];
	});
	if (chosen.length === 0)
		throw new InputError('Etterna skins can be written for 4K and 7K only. Choose one of them.');
	for (const { layout, mode } of chosen)
		await new Writer(layout, mode, `NoteSkins/${mode.folder}/${folder}`, out).write(name, author);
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
		{
			box = even(height),
			exact = false,
			y = (box - height) / 2,
			rows
		}: { box?: number; exact?: boolean; y?: number; rows?: number } = {}
	): Promise<void> {
		const wide = Math.max(ETTERNA_COLUMN, even(width));
		const sharp = Math.min(4, Math.max(1, ...arts.map((art) => art.width / width)));
		const size = (value: number) =>
			exact ? Math.min(1024, power(value * sharp)) : even(value * sharp);
		const [w, h] = [size(wide), rows ?? size(box)];
		const layers = arts.map((art, i): Layer => {
			const [sx, sy] = [w / wide, h / box];
			return {
				art,
				x: ((wide - width) / 2) * sx,
				y: i * h + y * sy,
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
		const { columns, noteBase, bodyRepeats, flipNotes, flipTails } = this.#layout;
		const unit = this.#unit;
		const coloured = columns.some(({ note, head }) => note.length > 1 || head.length > 1);

		const caps = columns.some(({ cap }) => cap);
		const receptors: string[] = [];
		const lights: string[] = [];
		const sides: string[] = [];
		const ends: string[] = [];
		const places: string[] = [];
		for (const [i, button] of this.#buttons.entries()) {
			const column = columns[i];
			if (!column) continue;
			const width = column.width * unit;
			const tall = (art: Art) => (art.height / art.width) * noteBase * unit;
			for (const [what, strips] of [
				['Note', column.note],
				['Head', column.head]
			] as const) {
				const arts = coloured
					? Array.from({ length: COLOURS }, (_, rhythm) => first(strips[rhythm] ?? strips[0]))
					: [first(strips[0])];
				await this.#picture(`_${button} ${what}`, arts, width, tall(arts[0] ?? first(strips[0])), {
					exact: coloured
				});
			}
			await this.#body(button, column.body, width);
			// Etterna puts the middle of an end on the beat, the other games its lower edge.
			const early = (tall(first(column.note[0])) - (column.tail ? tall(column.tail) : 0)) / 2;
			const offset = Math.round(-early - (column.drop ?? 0) * unit);
			if (offset !== 0) ends.push('', `[${button}]`, `StopDrawingHoldBodyOffsetFromTail=${offset}`);
			if (column.tail) places.push(`${button} = ${lua(early)}`);
			if (column.tail) {
				// Without a border: Etterna would mix its black into the edge, as a line across the hold.
				const box = Math.max(1, Math.round(tall(column.tail)));
				const options = { box, exact: true };
				await this.#picture(`${button} Hold Tail`, [column.tail], width, box, options);
			}
			if (caps) {
				// Unlike a tail, Etterna leaves out what of it would be beyond the head of a short hold.
				const cap = column.cap ?? { art: drawn('blank', 'fill', [0, 0, 0, 0], 2, 2), height: 2 };
				const box = Math.max(1, Math.round(cap.height * unit));
				// The way up it is when notes rise, as the body.
				const arts = [{ ...cap.art, flip: true }];
				await this.#picture(`${button} Hold Bottomcap`, arts, width, box, { box, exact: true });
				// Etterna draws the lower edge of a cap one unit too low, which shows as a line over a body that
				// can be seen through. That part is empty. Etterna stretches caps of up to 16 units over it, and
				// a gap would be a dark line, so there are many rows and the last half of one is over the body.
				const rows = Math.min(1024, power(box * 20));
				const empty = Math.floor(rows / (box > 16 ? box : box + 1) - 0.5);
				const y = (empty * box) / rows;
				const options = { box, exact: true, y, rows };
				await this.#picture(`${button} Reverse Bottomcap`, arts, width, box - y, options);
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
			const { left, right, padding } = this.#layout;
			for (const [name, side, outer, sign] of [
				['Left', left, 0, -1],
				['Right', right, columns.length - 1, 1]
			] as const) {
				if (!side || i !== outer) continue;
				await this.#picture(`_Stage ${name}`, [side.art], side.width * unit, 768 * unit);
				const x = lua(sign * (column.width / 2 + padding + side.width / 2) * unit);
				const y = away({ art: side.art, height: 768, bottom: 768 });
				sides.push(`\t${button} = { "${name}", ${x}, ${y} },`);
			}
		}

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
			`UseStretchHolds=${bodyRepeats ? 0 : 1}`,
			...ends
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
			'\telement = plain(element)',
			...(caps
				? [`\tif element == "Hold Bottomcap" and ${REVERSE} then element = "Reverse Bottomcap" end`]
				: []),
			'\treturn button, element',
			'end',
			'',
			'-- The ends of holds are drawn as tails, over the body.',
			`local tails = ${tails}`,
			`local flipped = { ${flipped.join(', ')} }`,
			'-- How far the middle of an end is from the beat.',
			`local places = { ${places.join(', ')} }`,
			'ret.Blank = {}',
			'for _, kind in ipairs({ "Hold", "Roll" }) do',
			'\tfor _, state in ipairs({ "Active", "Inactive" }) do',
			'\t\tret.Blank[kind .. " Topcap " .. state] = true',
			`\t\tret.Blank[kind .. " Bottomcap " .. state] = ${!caps}`,
			'\t\tret.Blank[kind .. " Tail " .. state] = not tails',
			'\tend',
			'end',
			'',
			'-- Pictures are the way up they are when notes fall down.',
			'local load = ret.Load',
			'ret.Load = function()',
			'\tlocal t = load()',
			`\tlocal reverse = ${REVERSE}`,
			'\tlocal element = plain(Var "Element")',
			'\tif flipped[element] and not reverse then t.BaseRotationX = 180 end',
			'\tlocal y = element == "Hold Tail" and places[Var "Button"] or 0',
			'\tif y == 0 then return t end',
			'\tt.InitCommand = function(self) self:y(reverse and y or -y) end',
			'\treturn Def.ActorFrame { t }',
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
		this.#receptor(receptors, lights, sides);
		await this.#explosion();
	}

	async #body(button: string, body: Strip, width: number): Promise<void> {
		const art = first(stretchedBody(body, this.#layout));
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

	#receptor(receptors: string[], lights: string[], sides: string[]): void {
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
			'-- Pictures beside the stage hang on the outer columns. Menus show receptors too, without them.',
			'local sides = {',
			...sides,
			'}',
			'local t = Def.ActorFrame {}',
			'local picture = sides[button]',
			'if picture then',
			'\tt[#t + 1] = Def.Sprite {',
			'\t\tTexture = NOTESKIN:GetPath("_Stage", picture[1]),',
			'\t\tInitCommand = function(self)',
			'\t\t\tself:xy(picture[2], picture[3] * side):visible(false):queuecommand("Appear")',
			'\t\tend,',
			'\t\tAppearCommand = function(self)',
			'\t\t\tlocal screen = SCREENMAN:GetTopScreen()',
			'\t\t\tself:visible(screen ~= nil and screen:GetName():find("Gameplay") ~= nil)',
			'\t\tend',
			'\t}',
			'end',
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
		for (const [strip, file, scale] of [
			[tap, '_Tap Light', column.tapScale],
			[hold, '_Hold Light', column.holdScale]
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
		}
		this.#text('Fallback Explosion.lua', [...lines, 'return t']);
	}
}
