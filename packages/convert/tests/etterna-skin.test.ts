import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js';
import { describe, expect, it } from 'vitest';
import { Converter } from '../wasm/watari_maps.js';
import { Session } from '../src/session.ts';
import {
	callsOf,
	LuaError,
	readLua,
	redirected,
	Script,
	Table,
	type Host
} from '../src/skin/lua.ts';
import { noteskinName } from '../src/skin/etterna-write.ts';
import { RHYTHMS, type Colour } from '../src/skin/model.ts';
import type { Game, SkinInfo, SkinRequest } from '../src/types.ts';
import { zip, type Files } from './helpers.ts';
import { decode, NodePainter, pixel, png, type Pixels } from './raster.ts';
import { BLUE, CLEAR, GREEN, GREY, osuSkin, quaverSkin, RED, snapColour } from './skins.ts';

const WHITE: Colour = [255, 255, 255, 255];

const metrics = `[Global]
FallbackNoteSkin=common
[NoteDisplay]
TapNoteNoteColorTextureCoordSpacingY=.125 // eighths
HoldHeadNoteColorTextureCoordSpacingY=.125
FlipHoldBodyWhenReverse=1
StopDrawingHoldBodyOffsetFromTail=0
[Mine]
ShowGlass=off
[ReceptorOverlay]
InitCommand=visible,false
PressCommand=visible,true
`;
const script = `
--[[ Down is turned for the others. ]]
local skin = {}
skin.ButtonRedir = { Up = "Down", Down = "Down", Left = "Down", Right = "Down" }
skin.Rotate = { Up = 180, Down = 0, Left = 90, Right = -90 }
skin.ElementRedir = { ["Hold Body Inactive"] = "Hold Body Active"; ["Hold Bottomcap Inactive"] = "Hold Bottomcap Active"; }
skin.PartsToRotate = { ["Receptor"] = true, ["Tap Note"] = true, ["Hold Head Inactive"] = true }
skin.Blank = { ["Hold Tail Inactive"] = true }
function skin.Load()
	local sElement = Var "Element"
	if string.find(sElement, "Head") then sElement = "Tap Note" end
	local t = LoadActor(NOTESKIN:GetPath("Down", sElement))
	if skin.PartsToRotate[Var "Element"] then t.BaseRotationZ = skin.Rotate[Var "Button"] end
	return t
end
return skin`;

/** An arrow skin in the usual form. The lower quarter of a note is white, which shows the turn. */
const arrows: Files = {
	'Arrows/NoteSkin.lua': script,
	'Arrows/metrics.ini': metrics,
	'Arrows/_arrow 1x8 (doubleres).png': png(128, 1024, (_, y) =>
		y % 128 >= 96 ? WHITE : snapColour(Math.floor(y / 128))
	),
	'Arrows/Down Tap Note.lua':
		'return Def.ActorFrame { Def.Sprite { Texture = "_arrow", Frame0000 = 0, Delay0000 = 1 } }',
	// Red at the head of the hold, blue at its end.
	'Arrows/Down Hold Body Active.png': png(64, 64, (_, y) => (y < 32 ? RED : BLUE)),
	'Arrows/Down Hold BottomCap Active.png': png(64, 32, (_, y) => (y < 16 ? RED : BLUE)),
	'Arrows/Looks/idle.png': png(64, 64, GREY),
	'Arrows/Looks/pressed.png': png(64, 64, GREEN),
	'Arrows/Looks/glass.png': png(64, 64, RED),
	'Arrows/Looks/off.png': png(4, 4, CLEAR),
	'Arrows/Looks/stage.png': png(400, 400, RED),
	'Arrows/Down Receptor.lua': `
local reverse = string.find(GAMESTATE:GetPlayerState():GetPlayerOptionsString("ModsLevel_Preferred"), "Reverse")
local glass = tostring(NOTESKIN:GetMetric("Mine", "ShowGlass")) == "off" and "off" or "glass"
local t = Def.ActorFrame {
	Def.Sprite { Texture = "Looks/idle", InitCommand = function(self) if reverse then self:zoomto(32, 32):y(16) end end },
	Def.Sprite { Texture = "Looks/" .. glass },
	Def.Sprite { Texture = "Looks/stage", InitCommand = cmd(x,96) }
}
t[#t + 1] = Def.Sprite {
	Texture = "Looks/pressed",
	InitCommand = NOTESKIN:GetMetricA("ReceptorOverlay", "InitCommand"),
	PressCommand = NOTESKIN:GetMetricA("ReceptorOverlay", "PressCommand")
}
return t`,
	'Arrows/Down Roll Body Active.png': png(64, 64, RED)
};

async function convert(files: Files, target: Game, edits: Partial<SkinRequest> = {}) {
	const session = new Session(new Converter(), new NodePainter());
	const opened = await session.open([{ path: 'skin.zip', file: await zip(files) }]);
	const info = opened.skins[0] as SkinInfo;
	expect(opened.skins).toHaveLength(1);
	const { name, author, layouts } = info;
	const result = await session.convertSkin({
		...{ skin: info.id, target, name, author, layouts, rhythm: 0 },
		...edits
	});
	const out = new Map<string, Uint8Array>();
	for (const entry of await new ZipReader(new BlobReader(result.file)).getEntries())
		if (!entry.directory)
			out.set(
				entry.filename,
				new Uint8Array(await (await entry.getData(new BlobWriter())).arrayBuffer())
			);
	const picture = (path: string): Pixels => {
		const file = out.get(path);
		if (!file) throw new Error(`${path} is missing: ${[...out.keys()].join(', ')}`);
		return decode(file);
	};
	const text = (path: string) => new TextDecoder().decode(out.get(path));
	return { session, info, result, out, picture, text };
}

describe('Etterna to Quaver', () => {
	it('turns one arrow for all columns and keeps the colour of each note value', async () => {
		const { info, picture, text } = await convert(arrows, 'quaver');
		expect(info).toMatchObject({ game: 'etterna', name: 'Arrows', byRhythm: true });
		expect(text('skin.ini')).toContain('ColorObjectsBySnapDistance = True');
		// White is below for Down, on the left for Left, above for Up, on the right for Right.
		for (const [lane, x, y] of [
			[1, 4, 64],
			[2, 64, 124],
			[3, 64, 4],
			[4, 124, 64]
		] as const) {
			const note = picture(`4k/HitObjects/note-hitobject-${lane}.png`);
			expect(pixel(note, x, y)).toEqual(WHITE);
			expect(pixel(note, 64, 64)).toEqual(snapColour(0));
		}
		const snaps = ['2nd', '3rd', '4th', '6th', '8th', '12th', '16th', '48th'];
		expect(snaps).toHaveLength(RHYTHMS.length - 1);
		// The sheet has eight colours, and the last counts for everything finer.
		for (const [i, snap] of snaps.entries())
			for (const name of ['note-hitobject', 'note-holdhitobject'])
				expect(pixel(picture(`4k/HitObjects/${name}-2-${snap}.png`), 64, 64)).toEqual(
					snapColour(Math.min(7, i + 1))
				);
	});

	it('turns holds over, since notes fall down', async () => {
		const { picture } = await convert(arrows, 'quaver');
		const body = picture('4k/HitObjects/note-holdbody-1.png');
		expect(pixel(body, 32, 2)).toEqual(BLUE);
		expect(pixel(body, 32, 60)).toEqual(RED);
		// The end starts in the middle of its picture and goes up.
		const end = picture('4k/HitObjects/note-holdend-1.png');
		expect([end.width, end.height]).toEqual([64, 64]);
		expect([4, 28, 48].map((y) => pixel(end, 32, y))).toEqual([BLUE, RED, CLEAR]);
	});

	it('reads what the commands of a receptor show', async () => {
		const { picture } = await convert(arrows, 'quaver');
		const up = picture('4k/Receptors/receptor-up-2.png');
		const down = picture('4k/Receptors/receptor-down-2.png');
		const at = (image: Pixels, x: number, y: number) =>
			pixel(image, Math.floor(x * image.width), Math.floor(y * image.height));
		// Half as wide, and moved down by a quarter.
		expect(at(up, 0.5, 0.75)).toEqual(GREY);
		expect(at(up, 0.5, 0.25)[3]).toBe(0);
		expect(at(up, 0.1, 0.75)[3]).toBe(0);
		expect(at(down, 0.1, 0.25)).toEqual(GREEN);
	});

	it('gives osu! the colour of the chosen note value', async () => {
		const { picture, text } = await convert(arrows, 'osu', { rhythm: 3 });
		const name = /NoteImage1: (.+)/.exec(text('skin.ini'))?.[1]?.trim() ?? '';
		const note = picture(`${name.replaceAll('\\', '/')}.png`);
		expect(pixel(note, note.width / 2, note.height / 2)).toEqual(snapColour(3));
	});
});

describe('noteskins that build on others', () => {
	const rest = Object.fromEntries(
		Object.entries(arrows)
			.filter(([path]) => !/Receptor|Looks/.test(path))
			.map(([path, file]) => [path.replace('Arrows', 'dance/Base'), file])
	);

	it('finds them beside the skin', async () => {
		const session = new Session(new Converter(), new NodePainter());
		const variant = {
			'dance/Variant/metrics.ini': '[Global]\nFallbackNoteSkin=Base\n',
			'dance/Variant/Down Receptor.png': png(64, 64, GREEN)
		};
		const { skins } = await session.open([
			{ path: 'pack.zip', file: await zip({ ...rest, ...variant }) }
		]);
		expect(skins.map(({ name }) => name).sort()).toEqual(['Base', 'Variant']);
		expect(skins.every(({ byRhythm }) => byRhythm)).toBe(true);
	});

	it('follows .redir files and the rules of the default noteskin', async () => {
		const { picture } = await convert(
			{
				'Plain/metrics.ini': '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n',
				'Plain/Down Tap Note.redir': '_note\n',
				'Plain/_note.png': png(64, 64, (_, y) => (y >= 48 ? WHITE : RED))
			},
			'quaver'
		);
		expect(pixel(picture('4k/HitObjects/note-hitobject-3.png'), 32, 4)).toEqual(WHITE);
	});

	it('refuses other game modes and skins it cannot read', async () => {
		const session = new Session(new Converter(), new NodePainter());
		const { skins, skipped } = await session.open([
			{
				path: 'pack.zip',
				file: await zip({
					'pump/Five/NoteSkin.lua': script,
					'dance/Odd/NoteSkin.lua': 'this is not lua ('
				})
			}
		]);
		expect(skins).toEqual([]);
		expect(skipped).toHaveLength(2);
		expect(skipped.find(({ name }) => name === 'pump/Five')?.reason).toContain('for pump');
	});
});

describe('ways of writing a noteskin', () => {
	const open = async (files: Files) =>
		new Session(new Converter(), new NodePainter()).open([
			{ path: 'pack.zip', file: await zip(files) }
		]);
	const middle = (image: Pixels) =>
		pixel(image, Math.floor(image.width / 2), Math.floor(image.height / 2));

	const note = 'Def.Sprite { Texture = "_note.png" }';
	it.each([
		['loads itself', `return Def.ActorFrame { ${'LoadActor("Down Tap Note.lua"), '.repeat(10)} }`],
		[
			'plays itself',
			`return Def.Sprite { Texture = "_note.png", InitCommand = function(self) ${'self:playcommand("Init") '.repeat(10)} end }`
		],
		['doubles a text', `local a = "aa" ${'a = a .. a '.repeat(40)} return ${note}`],
		[
			'disables its limit with 0/0',
			`Sprite.LinearFrames(0/0, 1) return Def.ActorFrame { ${'LoadActor("Down Tap Note.lua"), '.repeat(10)} }`
		],
		[
			'expands a gsub replacement',
			`local a = "aa" ${'a = a .. a '.repeat(13)} a = string.gsub(a, "a", a) return ${note}`
		]
	])('refuses a noteskin that %s without end', async (_, script) => {
		const { skins, skipped } = await open({
			'dance/Loop/metrics.ini': metrics,
			'dance/Loop/_note.png': png(64, 64, RED),
			'dance/Loop/Down Tap Note.lua': script
		});
		expect(skins).toEqual([]);
		expect(skipped[0]?.reason).toBe('The scripts of this noteskin take too much work to read.');
	});

	it('returns the matched text from string.match and :match', async () => {
		const { picture } = await convert(
			{
				'Match/NoteSkin.lua': script,
				'Match/Down Tap Note.lua': `
local a = string.match("Down Tap Note", "Down")
if a == "Down" then
	return Def.Sprite { Texture = ("Down"):match("Down") .. ".png" }
end
return Def.Sprite { Texture = "wrong.png" }`,
				'Match/Down.png': png(64, 64, GREEN),
				'Match/wrong.png': png(64, 64, RED)
			},
			'quaver'
		);
		expect(middle(picture('4k/HitObjects/note-hitobject-1.png'))).toEqual(GREEN);
	});

	it('is not slowed down by a long name full of brackets', async () => {
		const start = performance.now();
		const { skins } = await open({
			'dance/Long/metrics.ini': metrics,
			[`dance/Long/Fallback Tap Note ${'('.repeat(60_000)}.png`]: png(64, 64, RED)
		});
		expect(skins).toHaveLength(1);
		// It took 15 s and more.
		expect(performance.now() - start).toBeLessThan(4000);
	});

	it('reads a variant of a noteskin of Etterna that has only a sheet', async () => {
		// Nine colours of 64 make 576, in a texture of 1024: a step is 64 / 1024.
		const { info, picture } = await convert(
			{
				'Variant/metrics.ini': '[Global]\nFallbackNoteSkin=DivideByInf\n',
				'Variant/_Down Tap Note 1x9.png': png(64, 576, (_, y) => snapColour(Math.floor(y / 64)))
			},
			'quaver'
		);
		expect(info.byRhythm).toBe(true);
		for (const [i, snap] of ['2nd', '3rd', '4th', '6th', '8th', '12th', '16th', '48th'].entries())
			expect(middle(picture(`4k/HitObjects/note-hitobject-2-${snap}.png`))).toEqual(
				snapColour(i + 1)
			);
	});

	it('takes a file for every note value', async () => {
		const files: Files = {
			'Many/NoteSkin.lua': script,
			'Many/Down Tap Note.lua': 'return Def.Sprite { Texture = "n" .. Var "Color" }',
			'Many/Down Hold Body Active.lua': 'return Def.Sprite { Texture = "n" .. Var "Color" }'
		};
		for (const [i, name] of RHYTHMS.entries())
			files[`Many/n${name}.png`] = png(64, 64, snapColour(i));
		const { picture } = await convert(files, 'quaver');
		expect(middle(picture('4k/HitObjects/note-hitobject-1.png'))).toEqual(snapColour(0));
		expect(middle(picture('4k/HitObjects/note-hitobject-1-2nd.png'))).toEqual(snapColour(1));
		expect(middle(picture('4k/HitObjects/note-hitobject-1-48th.png'))).toEqual(snapColour(8));
	});

	it('follows Redir, and actors given to other files', async () => {
		const { picture } = await convert(
			{
				'Own/metrics.ini': '[Global]\nFallbackNoteSkin=common\n',
				'Own/NoteSkin.lua': `
local ret = ... or {}
ret.RedirTable = { Up = "Down", Down = "Down", Left = "Down", Right = "Down" }
local OldRedir = ret.Redir
ret.Redir = function(sButton, sElement)
	sButton, sElement = OldRedir(sButton, sElement)
	if sElement == "Tap Note" then sButton = ret.RedirTable[sButton] end
	return sButton, sElement
end
local OldRedir = ret.Redir
ret.Redir = function(sButton, sElement)
	if string.find(sElement, "Body") then return "Up", "Hold Body Active" end
	return OldRedir(sButton, sElement)
end
return ret`,
				'Own/Down Tap Note.png': png(64, 64, RED),
				'Own/Left Hold Head Inactive.png': png(64, 64, GREEN),
				'Own/Up Hold Body Active.png': png(64, 64, BLUE),
				'Own/Ready.png': png(64, 64, (_, y) => (y >= 48 ? WHITE : GREY)),
				'Own/_frame.lua': 'local t = ... return t .. { NoneCommand = cmd(zoom,1) }',
				'Own/Fallback Receptor.lua': `return Def.ActorFrame {
	LoadActor("_frame", NOTESKIN:LoadActor("", "Ready")) .. {
		InitCommand = cmd(baserotationz,180;playcommand,"Set");
		SetCommand = cmd(visible,not GAMESTATE:GetGameplayLeadIn());
	};
}`
			},
			'quaver'
		);
		expect(middle(picture('4k/HitObjects/note-hitobject-1.png'))).toEqual(RED);
		expect(middle(picture('4k/HitObjects/note-holdhitobject-1.png'))).toEqual(GREEN);
		expect(middle(picture('4k/HitObjects/note-holdbody-1.png'))).toEqual(BLUE);
		const receptor = picture('4k/Receptors/receptor-up-1.png');
		expect(pixel(receptor, Math.floor(receptor.width / 2), 4)).toEqual(WHITE);
	});

	it('follows Load when it makes the notes itself, from pictures in folders', async () => {
		const files: Files = {
			// What Load makes goes before files with the usual names.
			'dance/Folders/Fallback Tap Note.png': png(64, 64, GREY),
			'dance/Folders/Fallback Receptor.png': png(64, 64, GREY),
			'dance/Folders/metrics.ini':
				'[Global]\nFallbackNoteSkin=common\n[NoteDisplay]\nFlipHoldBodyWhenReverse=0\n[Own]\nLighting=on\n',
			'dance/Folders/Noteskin.lua': `
local function receptor(direction)
	local lit = NOTESKIN:GetMetric("Own", "Lighting") == "on"
	local actor = Def.ActorFrame {
		Def.Sprite { Texture = NOTESKIN:GetPath("Receptors/_" .. direction, "Go") },
		Def.Sprite {
			Texture = "Receptors/_" .. direction .. " Press",
			InitCommand = function(self) self:visible(false) end,
			PressCommand = function(self) if lit then self:visible(true) end end
		}
	}
	if direction == "Left" then
		actor[#actor + 1] = LoadActor(NOTESKIN:GetPath("Side/_Side", direction)) .. {
			InitCommand = function(self) self:zoomy(2) self:x(self:GetX() - 33) end
		}
	end
	return actor
end
local function note(direction, kind)
	return Def.Sprite { Texture = NOTESKIN:GetPath("Notes/_" .. direction, kind) }
end
local skin = {}
skin.ButtonRedir = { Up = "Up", Down = "Up", Left = "Up", Right = "Up" }
skin.ElementRedir = { ["Hold Body Inactive"] = "Hold Body Active" }
skin.Rotate = { Up = 0, Down = 0, Left = 180, Right = 0 }
skin.PartsToRotate = { ["Tap Note"] = true }
skin.Blank = { ["Hold Tail Inactive"] = true }
function skin.Load()
	local sButton = Var "Button"
	local sElement = Var "Element"
	local Button = skin.ButtonRedir[sButton] or sButton
	local Element = skin.ElementRedir[sElement] or sElement
	if string.find(sElement, "Head") then Element = "Hold Head" end
	local t = nil
	if Element == "Receptor" then
		t = receptor(sButton)
	elseif Element == "Tap Note" or Element == "Hold Head" then
		t = note(sButton, Element)
	else
		if string.find(Element, "Hold") or string.find(Element, "Roll") then Button = "Holds/" .. Button end
		t = LoadActor(NOTESKIN:GetPath(Button, Element))
	end
	if skin.Blank[sElement] then t = Def.Actor {} end
	if skin.PartsToRotate[sElement] then t.BaseRotationZ = skin.Rotate[sButton] or nil end
	return t
end
return skin`,
			'dance/Folders/Side/_Side Left.png': png(4, 400, BLUE),
			'dance/Folders/Holds/Up Hold Body Active (doubleres).png': png(128, 128, BLUE)
		};
		for (const button of ['Left', 'Down', 'Up', 'Right']) {
			const own = `dance/Folders/Notes/_${button}`;
			files[`${own} Tap Note 1x1 (res 64x64).png`] = png(64, 64, (_, y) => (y >= 48 ? WHITE : RED));
			files[`${own} Hold Head 1x1 (res 64x64).png`] = png(64, 64, GREEN);
			files[`dance/Folders/Receptors/_${button} Go.png`] = png(64, 64, RED);
			files[`dance/Folders/Receptors/_${button} Press.png`] = png(64, 64, GREEN);
		}
		const { picture } = await convert(files, 'quaver');
		for (const [lane, y] of [
			[1, 4],
			[2, 60]
		] as const) {
			expect(pixel(picture(`4k/HitObjects/note-hitobject-${lane}.png`), 32, y)).toEqual(WHITE);
			expect(middle(picture(`4k/HitObjects/note-hitobject-${lane}.png`))).toEqual(RED);
			expect(middle(picture(`4k/HitObjects/note-holdhitobject-${lane}.png`))).toEqual(GREEN);
			expect(middle(picture(`4k/HitObjects/note-holdbody-${lane}.png`))).toEqual(BLUE);
			expect(middle(picture(`4k/Receptors/receptor-up-${lane}.png`))).toEqual(RED);
			expect(middle(picture(`4k/Receptors/receptor-down-${lane}.png`))).toEqual(GREEN);
		}
	});

	it('takes the actors of a frame from its children', async () => {
		const { picture } = await convert(
			{
				'Kids/metrics.ini': '[Global]\nFallbackNoteSkin=common\n',
				'Kids/Fallback Tap Note.png': png(64, 64, RED),
				'Kids/Look.png': png(64, 64, GREEN),
				'Kids/Wrong.png': png(64, 64, BLUE),
				'Kids/Fallback Receptor.lua': `
local t = ...;
t = Def.ActorFrame {
	children = { Def.Sprite { Texture="Look.png"; }; };
	Def.Sprite { Texture = "Wrong.png" };
}
return t;`
			},
			'quaver'
		);
		expect(middle(picture('4k/Receptors/receptor-up-2.png'))).toEqual(GREEN);
	});

	it('finds pictures of the noteskin beside it, and none further out', async () => {
		const files = {
			'dance/Pixel/metrics.ini': '[Global]\nFallbackNoteSkin=common\n',
			'dance/Pixel/_look.png': png(64, 64, GREEN),
			'dance/Pixel/Sub/deep.png': png(64, 64, BLUE),
			'dance/Pixel Note/metrics.ini': '[Global]\nFallbackNoteSkin=common\n',
			'dance/Pixel Note/Fallback Tap Note.lua':
				'return Def.Sprite { Texture = NOTESKIN:GetPath("", "../Pixel/_Look") }',
			'dance/Pixel Note/Fallback Hold Head Inactive.lua':
				'return Def.Sprite { Texture = "Sub/../../Pixel/Sub/deep" }',
			'dance/Pixel Note/Fallback Receptor.lua': 'return Def.Sprite { Texture = "../../out/_far" }',
			'out/_far.png': png(64, 64, RED)
		};
		const { picture } = await convert(files, 'quaver');
		expect(middle(picture('4k/HitObjects/note-hitobject-1.png'))).toEqual(GREEN);
		expect(middle(picture('4k/HitObjects/note-holdhitobject-1.png'))).toEqual(BLUE);
		expect(middle(picture('4k/Receptors/receptor-up-1.png'))).not.toEqual(RED);
	});

	it('says why it cannot take a noteskin', async () => {
		const { skins, skipped } = await open({
			'dance/Model/NoteSkin.lua': script,
			'dance/Model/Down Tap Note.lua': 'return Def.Model { Meshes = "note.txt" }',
			'dance/Layers/noteskin.lua': 'return { notes = "notes.lua", layers = { "receptors.lua" } }',
			'dance/Layers/Down Tap Note 2x8.png': png(64, 256, RED),
			'dance/Bare/metrics.ini': '[Global]\nFallbackNoteSkin=DivideByZero\n',
			'dance/Endless/NoteSkin.lua':
				'local r = {} r.Redir = function(a, b) a, b = f(a, b) return f(a, b) end f = r.Redir return r',
			'Themes/Some/metrics.ini': '[Global]\n',
			'Themes/Some/ThemeInfo.ini': '[ThemeInfo]\n'
		});
		expect(skins).toEqual([]);
		const why = Object.fromEntries(skipped.map(({ name, reason }) => [name, reason]));
		expect(Object.keys(why).sort()).toEqual(
			['Bare', 'Endless', 'Layers', 'Model'].map((name) => `dance/${name}`)
		);
		expect(why['dance/Model']).toContain('3D models');
		expect(why['dance/Layers']).toContain('StepMania 5.1');
		expect(why['dance/Bare']).toContain('DivideByZero');
	});
});

describe('the name of a noteskin', () => {
	it('is one that Etterna can choose', () => {
		for (const [name, folder] of [
			['Cinnamon', 'Cinnamon'],
			['4K arrows, blue', '4K_arrows_blue'],
			['Dark', 'Skin_Dark'],
			['default', 'Skin_default'],
			['C4 bars', 'Skin_C4_bars'],
			['m1', 'Skin_m1'],
			['2x', 'Skin_2x'],
			['Mint', 'Mint'],
			['渡り　スキン', '渡り_スキン']
		] as const) {
			expect(noteskinName(name)).toBe(folder);
			expect(noteskinName(folder)).toBe(folder);
		}
	});
});

describe('osu! to Etterna', () => {
	it('draws a missing hold body without gaps, as Etterna repeats it', async () => {
		const { picture } = await convert(osuSkin, 'etterna');
		const body = picture('NoteSkins/dance/Sample_skin/Down Hold Body (res 64x15, 32bpp).png');
		for (const y of [0, body.height - 1])
			expect(pixel(body, body.width / 2, y)).toEqual([120, 180, 235, 255]);
	});
});

describe('the pictures beside the stage of osu!', () => {
	it('hang on the outer columns and do not end up in receptors', async () => {
		const { out, text, picture, result } = await convert(osuSkin, 'etterna');
		const root = 'NoteSkins/dance/Sample_skin';
		for (const [name, colour] of [
			['Left', RED],
			['Right', BLUE]
		] as const) {
			const path = [...out.keys()].find((path) => path.startsWith(`${root}/_Stage ${name}`)) ?? '';
			const side = picture(path);
			expect(pixel(side, side.width / 2, side.height / 2)).toEqual([...colour]);
		}
		// Half a column of 80 and half a picture of 12, in columns of 83.2 that are 64 in Etterna.
		const x = ((46 * 64) / 83.2).toFixed(3);
		const lines = text(`${root}/Left Receptor.lua`);
		expect(lines).toContain(`Left = { "Left", -${x}, `);
		expect(lines).toContain(`Right = { "Right", ${x}, `);

		const without = { ...osuSkin };
		delete without['mania-stage-left.png'];
		delete without['mania-stage-right.png'];
		const heights = async (file: Blob) => {
			const again = new Session(new Converter(), new NodePainter());
			const { skins } = await again.open([{ path: 'a.zip', file }]);
			const { columns } = await again.look(skins[0]!.id, 4, 0);
			return columns.map(({ receptor }) => receptor.height);
		};
		const plain = await convert(without, 'etterna');
		expect(plain.text(`${root}/Left Receptor.lua`)).not.toContain('"Left", -');
		expect(await heights(result.file)).toEqual(await heights(plain.result.file));
	});
});

describe('a very long hold body of osu!', () => {
	const metrics = 'NoteSkins/dance/Sample_skin/metrics.ini';
	const offset = 'StopDrawingHoldBodyOffsetFromTail=-';
	// The top 100 of 4000 rows are empty.
	const long = png(16, 4000, (_, y) => (y < 100 ? [0, 0, 0, 0] : GREEN));

	it('repeats without its empty rows and ends as early as they make it', async () => {
		const { out, picture, text } = await convert(
			{ ...osuSkin, 'mania-note2L.png': long },
			'etterna'
		);
		const path = [...out.keys()].find((path) => path.includes('/Down Hold Body')) ?? '';
		const body = picture(path);
		for (const y of [0, body.height - 1])
			expect(pixel(body, body.width / 2, y)).toEqual([...GREEN]);
		const [, down = ''] = text(metrics).split('[Down]');
		const shorter = Number(down.split(offset)[1]?.split('\r\n')[0]);
		// osu! shows the picture 32,800 high, and a column of 83.2 with its gap is 64 in Etterna.
		expect(shorter).toBe(Math.round((820 * 64) / 83.2));
	});

	/** Below the empty rows is a red end of 5, which are 41 high. */
	const capped = {
		'mania-note2L.png': png(16, 4000, (_, y) => (y < 100 ? CLEAR : y < 105 ? RED : GREEN)),
		'mania-note2T.png': png(80, 40, CLEAR)
	};
	/** Units of the skin in Etterna, and what an end of 40 on a note of 20 does to the body. */
	const unit = 64 / 83.2;
	const early = (20 - 40) / 2;

	it('has the end that is drawn on it as a cap, where osu! has it', async () => {
		const { out, picture, text, result } = await convert({ ...osuSkin, ...capped }, 'etterna');
		const file = (part: string) =>
			picture([...out.keys()].find((path) => path.includes(`/Down Hold ${part}`)) ?? part);
		const cap = file('Bottomcap');
		for (const y of [0, cap.height - 1]) expect(pixel(cap, cap.width / 2, y)).toEqual([...RED]);
		expect([...out.keys()].join()).toMatch(/Down Hold Bottomcap \(res 64x32, 32bpp\)/);
		expect(file('Tail').data.every((value) => value === 0)).toBe(true);
		const [, down = ''] = text(metrics).split('[Down]');
		const stop = Math.round(-(early + 820 + 41) * unit);
		expect(down).toContain(`StopDrawingHoldBodyOffsetFromTail=${stop}`);
		const code = text('NoteSkins/dance/Sample_skin/NoteSkin.lua');
		expect(code).toContain('ret.Blank[kind .. " Bottomcap " .. state] = false');
		// The other columns have none, so they get an empty one.
		expect(file('Bottomcap').width).toBeGreaterThan(0);
		const left = [...out.keys()].find((path) => path.includes('/Left Hold Bottomcap')) ?? '';
		expect(picture(left).data.every((value) => value === 0)).toBe(true);
		// Falling notes get one that is empty where Etterna draws it over the body.
		const [reverse] = [...out.keys()].filter((path) => path.includes('/Down Reverse Bottomcap'));
		const falling = picture(reverse!);
		expect(pixel(falling, falling.width / 2, 0)[3]).toBe(0);
		for (const y of [Math.ceil(falling.height / 16), falling.height - 1])
			expect(pixel(falling, falling.width / 2, y)).toEqual([...RED]);
		// It begins less than two rows inside the body, and the rows are fine: a gap would be a dark line.
		const units = Number(/ \(res \d+x(\d+)/.exec(reverse!)![1]);
		const edge = falling.height / (units > 16 ? units : units + 1);
		const empty = Array.from({ length: falling.height }, (_, y) => y).findIndex(
			(y) => pixel(falling, falling.width / 2, y)[3] !== 0
		);
		expect(edge).toBeGreaterThan(8);
		expect(edge - empty).toBeGreaterThanOrEqual(0.5);
		expect(edge - empty).toBeLessThan(2);
		// Watari can read its own noteskin.
		const again = new Session(new Converter(), new NodePainter());
		const { skins } = await again.open([{ path: 'a.zip', file: result.file }]);
		const look = await again.look(skins[0]!.id, 4, 0);
		expect(look.columns[1]!.tail!.height).toBeGreaterThan(20);
	});

	it('ends holds as osu!stable does if that is chosen', async () => {
		const { text } = await convert({ ...osuSkin, ...capped }, 'etterna', { percy: 'stable' });
		const [, down = ''] = text(metrics).split('[Down]');
		const stop = Math.round(-(early + (20 - 10) + 100 + 5) * unit);
		expect(down).toContain(`StopDrawingHoldBodyOffsetFromTail=${stop}`);
	});

	it('stops holds where an end in the colour of the lane would hide them', async () => {
		// Etterna has no lanes, so there the end itself would be seen.
		const lane = (height: number) => png(80, height, [10, 20, 30, 255]);
		const cases: [Files, number][] = [
			// What it hides is empty anyway.
			[{ ...capped, 'mania-note2T.png': lane(40) }, 820 + 41],
			// All of the drawn end is behind it.
			[{ ...capped, 'mania-note2T.png': lane(2000) }, 2000 / 2],
			// A body of the usual height.
			[{ 'mania-note2T.png': lane(40) }, 40 / 2]
		];
		for (const [files, drop] of cases) {
			const { out, picture, text } = await convert({ ...osuSkin, ...files }, 'etterna');
			const tail = [...out.keys()].find((path) => path.includes('/Down Hold Tail')) ?? '';
			expect(picture(tail).data.every((value) => value === 0)).toBe(true);
			const [, down = ''] = text(metrics).split('[Down]');
			const height = drop === 1000 ? 2000 : 40;
			const stop = Math.round(-((20 - height) / 2 + drop) * unit);
			expect(down).toContain(`StopDrawingHoldBodyOffsetFromTail=${stop}`);
		}
	});

	it('gives holds their full length if that is chosen', async () => {
		const { out, picture, text } = await convert({ ...osuSkin, ...capped }, 'etterna', {
			percy: 'full'
		});
		const path = [...out.keys()].find((path) => path.includes('/Down Hold Tail')) ?? '';
		const end = picture(path);
		const at = (y: number) => pixel(end, end.width / 2, Math.floor(end.height * y));
		expect(at(0.45)).toEqual([...RED]);
		expect([at(0.1)[3], at(0.55)[3]]).toEqual([0, 0]);
		// An end of 30 on a note of 20, and nothing more.
		const [, down = ''] = text(metrics).split('[Down]');
		const stop = Math.round((-(20 - 30) / 2) * unit);
		expect(down).toContain(`StopDrawingHoldBodyOffsetFromTail=${stop}`);
		expect([...out.keys()].join()).not.toContain('Bottomcap');
	});

	it('gives holds their full length without an end of its own too', async () => {
		const files = { ...osuSkin, 'mania-note2L.png': long };
		const { text } = await convert(files, 'etterna', { percy: 'full' });
		expect(text(metrics)).not.toContain(offset);
	});

	it('puts the lower edge of an end on the beat, where Etterna has its middle', async () => {
		// The note is 20 high and its end 60, in a column of 83.2 that is 64 in Etterna.
		const { text } = await convert({ ...osuSkin, 'mania-note2T.png': png(80, 60, RED) }, 'etterna');
		const early = (((20 - 60) / 2) * 64) / 83.2;
		const [, down = ''] = text(metrics).split('[Down]');
		expect(down).toContain(`StopDrawingHoldBodyOffsetFromTail=${Math.round(-early)}`);
		expect(text('NoteSkins/dance/Sample_skin/NoteSkin.lua')).toContain(
			`Down = ${early.toFixed(3)}`
		);
	});

	it('ends at its place when the picture is full or short', async () => {
		const full = png(16, 4000, GREEN);
		const short = png(16, 64, (_, y) => (y < 10 ? [0, 0, 0, 0] : GREEN));
		for (const picture of [full, short]) {
			const { text } = await convert({ ...osuSkin, 'mania-note2L.png': picture }, 'etterna');
			expect(text(metrics)).not.toContain(offset);
		}
	});
});

describe('Quaver to Etterna', () => {
	const root = 'NoteSkins/dance/Sample';

	it('writes a noteskin with a sheet of eight colours', async () => {
		const { picture, text, result } = await convert(quaverSkin, 'etterna');
		expect(result.fileName).toBe('Sample.zip');
		expect(text(`${root}/metrics.ini`)).toContain('TapNoteNoteColorTextureCoordSpacingY=0.125');
		expect(text(`${root}/metrics.ini`)).toContain('UseStretchHolds=1');
		// 100 of 104 are the column, the rest is the space between them: 61.5 of 64.
		const sheet = picture(`${root}/_Down Note 1x8 (res 64x496, 32bpp).png`);
		expect(Math.log2(sheet.width) % 1).toBe(0);
		expect(Math.log2(sheet.height) % 1).toBe(0);
		for (let i = 0; i < 8; i++)
			expect(pixel(sheet, sheet.width / 2, Math.floor(((i + 0.5) * sheet.height) / 8))).toEqual(
				snapColour(i)
			);
	});

	it('gives every column files of its own, which go before those of the default noteskin', async () => {
		const { out } = await convert(quaverSkin, 'etterna');
		for (const button of ['Left', 'Down', 'Up', 'Right'])
			for (const element of ['Tap Note', 'Hold Head', 'Hold Body', 'Hold Tail', 'Receptor'])
				expect(
					[...out.keys()].filter((path) => path.startsWith(`${root}/${button} ${element}`))
				).toHaveLength(1);
	});

	it('fills the picture of a hold end to its edges, which Etterna would darken', async () => {
		const { out, picture } = await convert(quaverSkin, 'etterna');
		const path = [...out.keys()].find((path) => path.startsWith(`${root}/Left Hold Tail`)) ?? '';
		const end = picture(path);
		expect([Math.log2(end.width) % 1, Math.log2(end.height) % 1]).toEqual([0, 0]);
		for (const y of [0, end.height - 1]) expect(pixel(end, end.width / 2, y)[3]).toBe(255);
	});

	it('can read its own noteskin, with everything in its place', async () => {
		const { result, session, info } = await convert(quaverSkin, 'etterna');
		const again = new Session(new Converter(), new NodePainter());
		const { skins } = await again.open([{ path: 'a.zip', file: result.file }]);
		const [before, after] = [
			await session.look(info.id, 4, 0),
			await again.look(skins[0]!.id, 4, 0)
		];
		// Etterna has columns of 102.4 without space between them, where this skin has 104 with it.
		const scale = 102.4 / 104;
		const middle = (look: typeof before) => look.tuning.hitY - look.columns[0]!.note.height / 2;
		// The picture goes as far down from the middle of a note as before.
		const below = (look: typeof before) => look.columns[0]!.receptor.bottom - middle(look);
		expect(Math.abs(below(after) - below(before) * scale)).toBeLessThan(2);
		expect(skins[0]!.byRhythm).toBe(true);
	});

	it('keeps names out of the script', async () => {
		const { text, out } = await convert(quaverSkin, 'etterna', {
			name: '../x\nos.exit()',
			author: 'a\nos.exit()'
		});
		expect(
			[...out.keys()].every((path) => /^NoteSkins\/(dance|kb7)\/[^/]+\/[^/]+$/.test(path))
		).toBe(true);
		const file = [...out.keys()].find((path) => path.endsWith('NoteSkin.lua')) ?? '';
		expect(text(file)).not.toMatch(/^os\.exit/m);
	});

	it('refuses a skin without 4K and 7K', async () => {
		const five = Object.fromEntries(
			Object.entries(quaverSkin).filter(([path]) => !/^[47]k\//.test(path))
		);
		five['skin.ini'] = '[General]\nName = Five\n[5K]\nColumnSize = 60\n';
		await expect(convert(five, 'etterna')).rejects.toThrow('4K and 7K only');
	});
});

describe('7K', () => {
	const loader = `local skin = ... or {}
skin.ElementRedirs = { ["Hold Head Inactive"] = "Tap Note" }
skin.ButtonRedirs = {
	Left = "White", Down = "White", Up = "White", Right = "White",
	Key1 = "White", Key2 = "Blue", Key3 = "White", Key4 = "Yellow", Key5 = "White", Key6 = "Blue", Key7 = "White"
}
skin.Load = function()
	return LoadActor(NOTESKIN:GetPath(skin.ButtonRedirs[Var "Button"], skin.ElementRedirs[Var "Element"] or Var "Element"))
end
return skin`;
	const YELLOW: Colour = [255, 255, 0, 255];
	const bars = (root: string): Files => ({
		[`${root}/NoteSkin.lua`]: loader,
		[`${root}/metrics.ini`]: '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n',
		[`${root}/White Tap Note.png`]: png(64, 16, WHITE),
		[`${root}/Blue Tap Note.png`]: png(64, 16, BLUE),
		[`${root}/Yellow Tap Note.png`]: png(64, 16, YELLOW)
	});
	const seen = ({ picture }: Awaited<ReturnType<typeof convert>>, keys: number) =>
		Array.from({ length: keys }, (_, i) =>
			pixel(picture(`${keys}k/HitObjects/note-hitobject-${i + 1}.png`), 8, 4)
		);
	const SEVEN = [WHITE, BLUE, WHITE, YELLOW, WHITE, BLUE, WHITE];

	it('is read from the folder for kb7, with every column in its place', async () => {
		const made = await convert(bars('NoteSkins/kb7/Bars'), 'quaver');
		expect(made.info).toMatchObject({ name: 'Bars', layouts: [{ keys: 7 }] });
		expect(seen(made, 7)).toEqual(SEVEN);
	});

	it('is found without that folder, next to 4K if the skin has both', async () => {
		const made = await convert(bars('Bars'), 'quaver');
		expect(made.info.layouts.map(({ keys }) => keys)).toEqual([4, 7]);
		expect(seen(made, 4)).toEqual([WHITE, WHITE, WHITE, WHITE]);
		expect(seen(made, 7)).toEqual(SEVEN);
	});

	it('takes over the rules of the default noteskin for 7K, and of retrobar', async () => {
		const sheet = png(256, 512, (_, y) => snapColour(Math.floor(y / 64)));
		for (const files of [
			{ 'kb7/Mine/Key Tap Note 4x8.png': sheet, 'kb7/Mine/metrics.ini': '[Global]\n' },
			{
				'kb7/Mine/_bar tap note 4x8.png': sheet,
				'kb7/Mine/metrics.ini': '[Global]\nFallbackNoteSkin=retrobar\n'
			}
		] as Files[]) {
			const { info, picture } = await convert(files, 'quaver');
			expect(info).toMatchObject({ byRhythm: true, layouts: [{ keys: 7 }] });
			for (const [i, name] of ['', '-2nd', '-3rd', '-4th'].entries()) {
				const note = picture(`7k/HitObjects/note-hitobject-7${name}.png`);
				const middle = [Math.floor(note.width / 2), Math.floor(note.height / 2)] as const;
				expect(pixel(note, ...middle)).toEqual(snapColour(i));
			}
		}
	});

	it('keeps 4K and 7K images apart when both folders share a filename', async () => {
		const files: Files = {
			'NoteSkins/dance/Foo/metrics.ini': '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n',
			'NoteSkins/dance/Foo/Down Tap Note.png': png(64, 64, RED),
			'NoteSkins/dance/Foo/Fallback Hold Body Inactive.png': png(64, 64, RED),
			'NoteSkins/kb7/Foo/metrics.ini': '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n',
			'NoteSkins/kb7/Foo/Key Tap Note.png': png(64, 64, BLUE),
			'NoteSkins/kb7/Foo/Fallback Hold Body Inactive.png': png(64, 64, BLUE)
		};
		const quaver = await convert(files, 'quaver');
		expect(pixel(quaver.picture('4k/HitObjects/note-holdbody-1.png'), 10, 10)).toEqual(RED);
		expect(pixel(quaver.picture('7k/HitObjects/note-holdbody-1.png'), 10, 10)).toEqual(BLUE);
		const osu = await convert(files, 'osu');
		expect(pixel(osu.picture('4k-body-1.png'), 10, 10)).toEqual(RED);
		expect(pixel(osu.picture('7k-body-1.png'), 10, 10)).toEqual(BLUE);
	});

	it('is written into the folder for kb7, and both folders are one skin again', async () => {
		const { out, result, text } = await convert(quaverSkin, 'etterna');
		const root = 'NoteSkins/kb7/Sample';
		expect(text(`${root}/metrics.ini`)).toContain('FallbackNoteSkin=common');
		for (let key = 1; key <= 7; key++)
			for (const element of ['Tap Note', 'Hold Head', 'Hold Body', 'Receptor'])
				expect(
					[...out.keys()].filter((path) => path.startsWith(`${root}/Key${key} ${element}`))
				).toHaveLength(1);
		expect(text(`${root}/Key7 Receptor.lua`)).toContain('Key7 = {');
		const again = new Session(new Converter(), new NodePainter());
		const { skins } = await again.open([{ path: 'a.zip', file: result.file }]);
		expect(skins).toHaveLength(1);
		expect(skins[0]!.layouts.map(({ keys }) => keys)).toEqual([4, 7]);
		const look = await again.look(skins[0]!.id, 7, 0);
		expect(look.columns).toHaveLength(7);
	});
});

it('keeps the columns apart from Etterna to Etterna and back', async () => {
	const colours = [RED, GREEN, BLUE, WHITE, RED, GREEN, BLUE];
	const own: Files = {
		'skin.ini': '[General]\nName = Own\n[4K]\nColumnSize = 100\n[7K]\nColumnSize = 70\n'
	};
	for (const keys of [4, 7])
		for (let i = 0; i < keys; i++)
			for (const kind of ['note-hitobject', 'note-holdhitobject'])
				own[`${keys}k/HitObjects/${kind}-${i + 1}.png`] = png(64, 32, colours[i]!);
	const made = await convert(own, 'etterna');
	const back = await convert(Object.fromEntries(made.out) as Files, 'quaver');
	for (const keys of [4, 7])
		for (let i = 0; i < keys; i++)
			for (const kind of ['note-hitobject', 'note-holdhitobject'])
				expect(pixel(back.picture(`${keys}k/HitObjects/${kind}-${i + 1}.png`), 32, 16)).toEqual(
					colours[i]
				);
});

describe('reading scripts', () => {
	it('knows the patterns of Lua that redirects use', () => {
		const redirect = (body: string, text: string) => {
			const host = { vars: {}, metric: () => undefined, spend: () => {} };
			const { value } = readLua(`return function(a) return ${body} end`, host);
			return redirected(value as Script, [text], host)[0];
		};
		expect(redirect('a:gsub("^Roll ", "Hold ")', 'Roll Body Active')).toBe('Hold Body Active');
		expect(redirect('a:gsub(" %a+$", "")', 'Hold Body Active')).toBe('Hold Body');
		expect(redirect('string.gsub(a, "%d", "")', 'Key12')).toBe('Key');
		expect(redirect('a:find("^Hold %a+ %a+$")', 'Hold Head Active')).toBe(1);
		expect(redirect('a:find("(")', 'a(')).toBeTypeOf('symbol');
		expect(redirect('a:find("a++")', 'abc')).toBeTypeOf('symbol');
		expect(redirect('a:find("a+-")', 'abc')).toBeTypeOf('symbol');
		expect(redirect('a:gsub("(%a)", "%1")', 'x')).toBeTypeOf('symbol');
	});

	it('handles unparseable GetMetricA and consecutive Lua quantifiers without crashing', async () => {
		const session = new Session(new Converter(), new NodePainter());
		const { skins, skipped } = await session.open([
			{
				path: 'pack.zip',
				file: await zip({
					'dance/Quirky/metrics.ini':
						'[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n[ReceptorOverlay]\nInitCommand=%function(self) self:zoom(1) end\n',
					'dance/Quirky/Down Tap Note.png': png(64, 64, RED),
					'dance/Quirky/Down Receptor.lua': `
local _ = ("abc"):find("a++")
local _ = NOTESKIN:GetMetricA("ReceptorOverlay", "InitCommand")
return Def.Sprite {
	Texture = "Down Tap Note.png",
	InitCommand = function(self)
		NOTESKIN:GetMetricA("ReceptorOverlay", "InitCommand")
	end
}`
				})
			}
		]);
		expect(skipped).toEqual([]);
		expect(skins).toHaveLength(1);
		const made = await session.convertSkin({
			skin: skins[0]!.id,
			target: 'quaver',
			name: skins[0]!.name,
			author: skins[0]!.author,
			layouts: skins[0]!.layouts,
			rhythm: 0
		});
		expect(made.file.size).toBeGreaterThan(0);
	});

	const host: Host = {
		vars: { Button: 'Left' },
		metric: () => undefined,
		spend: () => {}
	};
	const value = (text: string) => readLua(text, host).value;

	it('works out constants', () => {
		expect(value('return "a" .. 1 + 2 * 3 .. [[b]]')).toBe('a7b');
		expect(value('if Var "Button" == "Up" then return 1 elseif 2 > 1 then return 2 end')).toBe(2);
		expect(value('local t = { a = { 5 }, "x"; "y" } return #t + t.a[1]')).toBe(7);
		expect(value('return nothing or -2 ^ 2')).toBe(-4);
	});

	it('never calls functions or runs loops', () => {
		const read = readLua(
			'x = 1; local function f() x = 2 end f(); while true do x = 3 end; for i = 1, 9 do x = i end',
			host
		);
		expect(read.scope.get('x')).toBe(1);
	});

	it('lists the calls of a command', () => {
		const table = value('return Def.Sprite { OnCommand = cmd(zoom,.5;diffusealpha,0) }') as Table;
		expect(callsOf(table.entries.get('OnCommand') as Script, host)).toEqual([
			{ method: 'zoom', args: [0.5] },
			{ method: 'diffusealpha', args: [0] }
		]);
	});

	it('leaves out patterns that take long on a long text', () => {
		const find = (n: number, part: string) => value(`return ("${'a'.repeat(n)}"):find("${part}")`);
		expect(find(20, '.+.+.+a')).toBe(1);
		expect(find(5000, '.+.+.+b')).toBeTypeOf('symbol');
		expect(find(5000, 'aab')).toBeNull();
	});

	it('reads long strings to the end of their own level', () => {
		expect(value('return [[a]b]]')).toBe('a]b');
		expect(value('return [==[a]]b]=]]==]')).toBe('a]]b]=]');
		expect(value('return ({5})[1]')).toBe(5);
	});

	it.each(['[', '[=[ ', '[[ [=[ '])('does not take long over %j without an end', (open) => {
		const began = performance.now();
		expect(() => value('return ' + open.repeat(1_000_000 / open.length))).toThrow();
		// Looking for the end at every bracket took minutes.
		expect(performance.now() - began).toBeLessThan(5000);
	});

	it('gives up on nonsense, and on nesting without end', () => {
		expect(() => value('return (')).toThrow(LuaError);
		expect(() => value('@')).toThrow(LuaError);
		expect(() => value('return ' + '('.repeat(200_000))).toThrow();
	});

	it('ignores non-finite frame, delay, and rotation values', async () => {
		const session = new Session(new Converter(), new NodePainter());
		const { skins, skipped } = await session.open([
			{
				path: 'pack.zip',
				file: await zip({
					'dance/NonFinite/metrics.ini': '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n',
					'dance/NonFinite/NoteSkin.lua': `
local t = {}
t.ButtonRedir = { Left = "Down", Down = "Down", Up = "Down", Right = "Down" }
t.Rotate = { Left = 1/0, Down = 0/0, Up = -1/0, Right = 90 }
t.PartsToRotate = { ["Tap Note"] = true }
return t`,
					'dance/NonFinite/Down Tap Note.png': png(64, 64, RED),
					'dance/NonFinite/Down Tap Note.lua': `
return Def.Sprite {
	Texture = "Down Tap Note.png",
	BaseRotationZ = 0/0,
	Frame0000 = 1/0,
	Delay0000 = 1/0,
	Frame0001 = 0,
	Delay0001 = 1/0
}`
				})
			}
		]);
		expect(skipped).toEqual([]);
		expect(skins).toHaveLength(1);
		const made = await session.convertSkin({
			skin: skins[0]!.id,
			target: 'quaver',
			name: skins[0]!.name,
			author: skins[0]!.author,
			layouts: skins[0]!.layouts,
			rhythm: 0
		});
		expect(made.file.size).toBeGreaterThan(0);
	});

	it('clamps nested poses and shrinks Art.parts dimensions to at most 4096', async () => {
		const session = new Session(new Converter(), new NodePainter());
		const { skins, skipped } = await session.open([
			{
				path: 'pack.zip',
				file: await zip({
					'dance/HugePose/metrics.ini': '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0\n',
					'dance/HugePose/Down Tap Note.png': png(64, 64, RED),
					'dance/HugePose/Down Tap Note.lua': `
return Def.ActorFrame {
	InitCommand = cmd(zoom,1000;addy,9999;addy,9999),
	Def.ActorFrame {
		InitCommand = cmd(zoom,1000;addy,9999),
		Def.Sprite {
			Texture = "Down Tap Note.png",
			InitCommand = cmd(addy,9999;addy,9999)
		}
	}
}`
				})
			}
		]);
		expect(skipped).toEqual([]);
		expect(skins).toHaveLength(1);
		const made = await session.convertSkin({
			skin: skins[0]!.id,
			target: 'quaver',
			name: skins[0]!.name,
			author: skins[0]!.author,
			layouts: skins[0]!.layouts,
			rhythm: 0
		});
		expect(made.file.size).toBeGreaterThan(0);
	});

	it.each([
		[0, 64],
		[-10, 80],
		// No more than two columns wide.
		[-45, 128],
		[-100, 128]
	])('keeps the overlap of columns with a spacing of %i', async (spacing, width) => {
		const { out } = await convert(
			{
				...osuSkin,
				'skin.ini': `[General]\nName: Gap\nAuthor: Test\n[Mania]\nKeys: 4\nColumnWidth: 50,50,50,50\nColumnSpacing: ${[spacing, spacing, spacing].join()}\n`
			},
			'etterna'
		);
		const note = [...out.keys()].find((path) => path.includes('dance/Gap/_Left Note'));
		expect(note).toContain(`(res ${width}x`);
	});

	it('reads per-column hold offsets from each button section', async () => {
		const perButton = async (ini: string) => {
			const session = new Session(new Converter(), new NodePainter());
			const { skins } = await session.open([
				{
					path: 'pack.zip',
					file: await zip({
						...arrows,
						'Arrows/metrics.ini': ini
					})
				}
			]);
			return session.look(skins[0]!.id, 4, 0);
		};
		const withButtonOffset = await perButton(
			metrics.replace(
				'StopDrawingHoldBodyOffsetFromTail=0',
				'StopDrawingHoldBodyOffsetFromTail=0\n[Down]\nStopDrawingHoldBodyOffsetFromTail=-24'
			)
		);
		const withGlobalOffset = await perButton(
			metrics.replace(
				'StopDrawingHoldBodyOffsetFromTail=0',
				'StopDrawingHoldBodyOffsetFromTail=-24'
			)
		);
		// Left inherits 0 from [NoteDisplay], Down overrides to -24.
		expect(withButtonOffset.columns[0]!.tail!.height).not.toBeCloseTo(
			withButtonOffset.columns[1]!.tail!.height
		);
		expect(withButtonOffset.columns[1]!.tail!.height).toBeCloseTo(
			withGlobalOffset.columns[1]!.tail!.height
		);
	});

	it('puts the end of a hold where Etterna has it, or as low as all of it shows', async () => {
		const end = async (offset: number) => {
			const ini = metrics.replace('OffsetFromTail=0', `OffsetFromTail=${offset}`);
			const { picture } = await convert({ ...arrows, 'Arrows/metrics.ini': ini }, 'quaver');
			return picture('4k/HitObjects/note-holdend-1.png');
		};
		// A note reaches 32 below and above its middle. The lower edge of both is on the beat.
		const late = await end(24);
		expect([late.width, late.height]).toEqual([64, 112]);
		expect([20, 28, 52, 60].map((y) => pixel(late, 32, y))).toEqual([CLEAR, BLUE, RED, CLEAR]);
		const early = await end(-24);
		expect([early.width, early.height]).toEqual([64, 40]);
		expect([2, 14, 20, 30, 36].map((y) => pixel(early, 32, y))).toEqual([
			BLUE,
			BLUE,
			RED,
			RED,
			CLEAR
		]);
		// A cap that reaches below the lower edge moves up until all of it shows.
		for (const offset of [-48, -200]) {
			const low = await end(offset);
			expect([low.width, low.height]).toEqual([64, 32]);
			expect([2, 14, 18, 30].map((y) => pixel(low, 32, y))).toEqual([BLUE, BLUE, RED, RED]);
		}
	});

	it('keeps an end as high as it is drawn, whatever the size of its picture', async () => {
		const rest = Object.entries(arrows).filter(([path]) => !path.includes('BottomCap'));
		const squeezed = {
			...Object.fromEntries(rest),
			'Arrows/metrics.ini': metrics.replace('OffsetFromTail=0', 'OffsetFromTail=-48'),
			'Arrows/Down Hold BottomCap Active (res 64x16).png': png(64, 32, BLUE)
		};
		const { picture } = await convert(squeezed, 'quaver');
		const end = picture('4k/HitObjects/note-holdend-1.png');
		// 16 high, with its tip at the middle of a note, where osu!stable stops the body.
		expect([end.width, end.height]).toEqual([64, 32]);
		expect([2, 14, 18, 30].map((y) => pixel(end, 32, y))).toEqual([BLUE, BLUE, CLEAR, CLEAR]);
	});

	it('leaves the empty rows at the tip of an end out, so that the body stops where it should', async () => {
		const files = {
			...arrows,
			'Arrows/metrics.ini': metrics.replace('OffsetFromTail=0', 'OffsetFromTail=-16'),
			// Turned over, the 12 rows are at the bottom and the empty ones at the tip.
			'Arrows/Down Hold BottomCap Active.png': png(64, 64, (_, y) => (y < 12 ? BLUE : CLEAR))
		};
		const { picture } = await convert(files, 'quaver');
		const end = picture('4k/HitObjects/note-holdend-1.png');
		// The body stops in the middle of the picture, and the end goes on from there to the middle of a note.
		expect([end.width, end.height]).toEqual([64, 40]);
		expect([6, 10, 18, 22].map((y) => pixel(end, 32, y))).toEqual([CLEAR, BLUE, BLUE, CLEAR]);
	});

	it('gives Quaver an empty end for a column without one, as high as a note', async () => {
		const ini = `${metrics}[Right]\nFlipHoldBodyWhenReverse=0\n`;
		const { picture, text } = await convert({ ...arrows, 'Arrows/metrics.ini': ini }, 'quaver');
		expect(text('skin.ini')).toContain('DrawLongNoteEnd = True');
		expect(pixel(picture('4k/HitObjects/note-holdend-1.png'), 32, 4)).toEqual(BLUE);
		const end = picture('4k/HitObjects/note-holdend-4.png');
		const head = picture('4k/HitObjects/note-holdhitobject-4.png');
		expect(end.width / end.height).toBeCloseTo(head.width / head.height);
		expect(pixel(end, Math.floor(end.width / 2), Math.floor(end.height / 2))[3]).toBe(0);
	});
});
