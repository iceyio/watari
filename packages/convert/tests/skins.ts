/** Skins made for the tests, with a colour for everything so that it can be found again. */
import { png } from './raster.ts';
import type { Files } from './zip.ts';
import type { Colour } from '../src/skin/model.ts';

export const RED: Colour = [255, 0, 0, 255];
export const GREEN: Colour = [0, 255, 0, 255];
export const BLUE: Colour = [0, 0, 255, 255];
export const GREY: Colour = [128, 128, 128, 255];
export const CLEAR: Colour = [0, 0, 0, 0];

/** Red above blue, to see which way up it is. */
export const upright = (width: number, height: number) =>
	png(width, height, (_, y) => (y < height / 2 ? RED : BLUE));

export const osuIni = (mania: string, version = '2.5') =>
	`[General]\nName: Sample skin // a comment\nAuthor: Watari\nVersion: ${version}\n\n[Fonts]\nScorePrefix: num\nComboPrefix: num\nComboOverlap: 2\n\n${mania}`;

export const osuSkin: Files = {
	'skin.ini': osuIni(`[Mania]
Keys: 4
ColumnStart: 250
ColumnWidth: 50,50,50,50
ColumnSpacing: 2,2,2
HitPosition: 420
LightPosition: 430
ScorePosition: 200
ComboPosition: 150
KeysUnderNotes: 1
Colour1: 10,20,30,255
Colour2: 10,20,30,255
Colour3: 10,20,30,255
Colour4: 10,20,30,255
ColourLight1: 255,0,0,200
NoteImage0: notes\\left
NoteImage0H: notes/left-head
KeyImage0: keys/up
KeyImage1: keys/up
KeyImage2: keys/up
KeyImage3: keys/up
KeyImage0D: keys/down
KeyImage1D: keys/down
KeyImage2D: keys/down
KeyImage3D: keys/down
LightingNWidth: 60,60,60,60

[Mania]
Keys: 7
ColumnWidth: 40,30,40,30,40,30,40
UpsideDown: 1

[Mania]
Keys: 9
`),
	'Notes/Left.png': upright(80, 40),
	'notes/left-head.png': png(80, 40, GREEN),
	'mania-note1.png': png(80, 40, GREY),
	'mania-note2.png': png(80, 20, GREY),
	'mania-noteS.png': png(80, 40, GREY),
	'mania-note1L-0.png': png(80, 20, RED),
	'mania-note1L-1.png': png(80, 20, GREEN),
	'mania-note1T.png': upright(80, 40),
	'keys/up@2x.png': png(100, 240, GREY),
	'keys/up.png': png(50, 120, GREY),
	'keys/down.png': png(50, 100, GREEN),
	'mania-key1.png': png(50, 120, GREY),
	'mania-key2.png': png(50, 120, GREY),
	'mania-keyS.png': png(50, 120, GREY),
	'lightingN-0.png': png(20, 20, RED),
	'lightingN-1.png': png(20, 20, GREEN),
	'lightingN-2.png': png(20, 20, BLUE),
	'mania-stage-left.png': png(12, 300, RED),
	'mania-stage-right.png': png(12, 300, BLUE),
	'mania-stage-hint.png': png(200, 20, GREEN),
	'mania-stage-light.png': png(20, 100, [255, 255, 255, 255]),
	'mania-hit300g.png': png(100, 60, RED),
	'mania-hit300.png': png(100, 40, RED),
	'mania-hit200.png': png(100, 40, RED),
	'mania-hit100.png': png(100, 40, RED),
	'mania-hit50.png': png(100, 40, RED),
	'mania-hit0.png': png(100, 40, RED),
	...Object.fromEntries(
		Array.from({ length: 10 }, (_, i) => [`num-${i}.png`, png(20, 30, [i * 20, 0, 0, 255])])
	),
	'cursor.png': png(30, 30, RED),
	'pause-back.png': png(60, 20, RED),
	'normal-hitnormal.wav': new Uint8Array([82, 73, 70, 70]),
	'menu-back.png': png(8, 8, RED),
	'hitcircle.png': png(8, 8, RED)
};

const lanes = (count: number, file: (lane: number) => Files): Files =>
	Object.assign({}, ...Array.from({ length: count }, (_, i) => file(i + 1)));

export const quaverIni = `[General]
Name = Sample
Author = Watari
; a comment
[4K]
DefaultSkin = Arrow
ColumnSize = 100
NotePadding = 4
StageReceptorPadding = 6
ColumnAlignment = -80
ReceptorPosOffsetY = 30
HitPosOffsetY = 40
ColumnLightingOffsetY = 10
ColumnColor1 = 255,0,0
ColumnColor2 = 0,255,0
ComboPosY = -100
JudgementBurstPosY = 60
JudgementHitBurstScale = 50
HitLightingScale = 150
HitLightingY = -5
UseHitObjectSheet = True
RotateHitObjectsByColumn = True
ColorObjectsBySnapDistance = True
BgMaskAlpha = 0.5
[7K]
ColumnSize = 60.5
ColumnSize7 = 1
HitPosOffsetY = 20
UseHitObjectSheet = False
DrawLongNoteEnd = False
`;

/** The nine colours of the sheet, from the top. */
export const snapColour = (snap: number): Colour => [snap * 25, 255 - snap * 25, 40, 255];

export const quaverSkin: Files = {
	'skin.ini': quaverIni,
	'4k/HitObjects/note-hitobject-sheet@9x1.png': png(32, 288, (_, y) =>
		// The lower quarter of every picture is white, which shows the turn.
		y % 32 >= 24 ? [255, 255, 255, 255] : snapColour(Math.floor(y / 32))
	),
	...lanes(4, (n) => ({
		[`4k/HitObjects/note-holdbody-${n}.png`]: png(32, 8, GREY),
		[`4k/HitObjects/note-holdend-${n}.png`]: upright(32, 16),
		[`4k/Receptors/receptor-up-${n}.png`]: png(50, 60, GREY),
		[`4k/Receptors/receptor-down-${n}.png`]: png(50, 60, GREEN)
	})),
	...lanes(7, (n) => ({
		[`7k/HitObjects/note-hitobject-${n}.png`]: png(32, 16, GREY),
		[`7k/HitObjects/note-holdhitobject-${n}.png`]: png(32, 16, GREEN),
		[`7k/HitObjects/note-holdbody-${n}.png`]: png(32, 8, GREY),
		[`7k/HitObjects/note-holdend-${n}.png`]: png(32, 16, GREY),
		[`7k/Receptors/receptor-up-${n}.png`]: png(50, 60, GREY),
		[`7k/Receptors/receptor-down-${n}.png`]: png(50, 60, GREEN)
	})),
	'4k/HitObjects/note-mine-1.png': png(8, 8, RED),
	'4k/Lighting/hitlighting@2x2.png': png(40, 40, (x, y) =>
		y < 20 ? (x < 20 ? RED : GREEN) : x < 20 ? BLUE : GREY
	),
	'4k/Lighting/column-lighting.png': png(20, 40, [255, 255, 255, 255]),
	'4k/Stage/stage-bgmask.png': png(40, 40, [40, 60, 80, 255]),
	'4k/Stage/stage-left-border.png': png(10, 384, RED),
	'4k/Stage/stage-hitposition-overlay.png': png(100, 2, GREEN),
	'5k/HitObjects/note-hitobject-1.png': png(8, 8, RED),
	'Judgements/judge-marv.png': png(100, 50, RED),
	'Judgements/judge-perf.png': png(100, 50, RED),
	'Judgements/judge-great.png': png(100, 50, RED),
	'Judgements/judge-good.png': png(100, 50, RED),
	'Judgements/judge-okay.png': png(100, 50, RED),
	'Judgements/judge-miss.png': png(100, 50, RED),
	...Object.fromEntries(
		Array.from({ length: 10 }, (_, i) => [`Numbers/combo-${i}.png`, png(40, 60, RED)])
	),
	'Cursor/main-cursor.png': png(80, 80, RED),
	'SFX/sound-hit.wav': new Uint8Array([82, 73, 70, 70]),
	'Scoreboard/scoreboard.png': png(8, 8, RED)
};
