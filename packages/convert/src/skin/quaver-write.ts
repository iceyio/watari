import { playable } from '../silence.ts';
import { drawn, isLong, shrink, type Layer } from './image.ts';
import {
	columnEdges,
	mapSome,
	QUAVER_JUDGEMENT,
	meanWidth,
	stageWidth,
	top,
	type Colour,
	type Digits,
	type Layout,
	type Skin,
	type Some,
	type Strip
} from './model.ts';
import { centred, first, Output } from './output.ts';
import {
	QUAVER_EXTRAS,
	QUAVER_JUDGEMENTS,
	QUAVER_PIXEL,
	QUAVER_SOUNDS,
	SNAPS
} from './quaver-read.ts';

const text = ([r, g, b, a]: Colour): string =>
	(a >= 254.5 ? [r, g, b] : [r, g, b, a]).map(Math.round).join(',');
const mean = (values: number[]): number =>
	values.length === 0 ? 0 : values.reduce((a, b) => a + b) / values.length;
/** The common scale of digits, as far as Quaver can say it. */
const percent = (value: number): number => Math.min(1000, Math.max(1, Math.round(value * 100)));

export async function writeQuaver(
	skin: Skin,
	name: string,
	author: string,
	out: Output
): Promise<void> {
	const common: string[] = [];

	// Quaver gives every frame the size of the first, osu! shows each at its own.
	const bursts = [...skin.judgements]
		.filter(([, { height }]) => Number.isFinite(height) && height > 0)
		.map(([rank, { strip, height }]) => {
			const scale = height / first(strip).height;
			const box = centred(strip.frames);
			return { rank, strip, box, scale, height: box.height * scale };
		})
		.filter(
			({ scale, height }) =>
				scale > 0 && Number.isFinite(1 / scale) && height > 0 && Number.isFinite(height)
		);
	if (bursts.length > 0) {
		// Quaver gives all of them one height, so the smaller ones get space around them.
		const largest = Math.max(...bursts.map(({ height }) => height));
		const height = Math.min(QUAVER_JUDGEMENT, Math.max(1, Math.round(largest)));
		// Quaver has no larger ones.
		const fit = Math.min(1, QUAVER_JUDGEMENT / largest);
		common.push(`JudgementHitBurstScale = ${height}`);
		const fps = Math.max(
			...bursts.map(({ strip }) => 1000 / Math.max(1, Number.isFinite(strip.ms) ? strip.ms : 1))
		);
		common.push(`JudgementHitBurstFps = ${Math.max(1, Math.round(fps))}`);
		for (const { rank, box, ...burst } of bursts) {
			const [scale, own] = [burst.scale * fit, burst.height * fit];
			const factor = Math.max(1, 1 / scale);
			if (!Number.isFinite(factor)) continue;
			const frames = mapSome(box.frames, (layers) =>
				resize(layers, scale * factor, scale * factor).map((layer) => ({
					...layer,
					y: layer.y + ((height - own) / 2) * factor
				}))
			);
			await sheet(
				out,
				`Judgements/${QUAVER_JUDGEMENTS[rank]}`,
				box.width * scale * factor,
				height * factor,
				frames
			);
		}
	}

	if (skin.combo) {
		const scale = await digits(out, 'combo', skin.combo);
		if (scale !== null) common.push(`ComboDisplayScale = ${percent(scale)}`);
	}
	if (skin.score) {
		const raw = await digits(out, 'score', skin.score);
		if (raw !== null) {
			const scale = percent(raw);
			// osu! shows the accuracy at 0.6 of the score.
			common.push(
				`ScoreDisplayScale = ${scale}`,
				`AccuracyDisplayScale = ${Math.round(scale * 0.6)}`
			);
		}
	}
	if (await extras(out, skin))
		common.push('HealthBarType = Vertical', 'HealthBarKeysAlignment = RightStage');

	const sections: string[] = [];
	for (const layout of skin.layouts)
		sections.push([...(await writeLayout(layout, out)), ...common].join('\r\n'));
	const general = [
		'[General]',
		`Name = ${name}`,
		`Author = ${author}`,
		`CenterCursor = ${skin.cursorCentred ? 'True' : 'False'}`
	].join('\r\n');
	out.files.set('skin.ini', [general, ...sections].join('\r\n\r\n') + '\r\n');
}

/** Frames of the same size in rows, named the way Quaver reads them. */
async function sheet(
	out: Output,
	path: string,
	width: number,
	height: number,
	frames: Some<Layer[]>
): Promise<number> {
	const factor = shrink(width, height);
	let [w, h] = [Math.max(1, Math.round(width * factor)), Math.max(1, Math.round(height * factor))];
	if (frames.length === 1) {
		await out.paint(`${path}.png`, w, h, resize(frames[0], w / width, h / height));
		return Math.min(w / width, h / height);
	}
	// One row if it fits, else about as many rows as columns.
	let columns = frames.length;
	if (w * columns > 4096)
		columns = Math.min(columns, Math.max(1, Math.round(Math.sqrt((frames.length * h) / w))));
	const rows = Math.ceil(frames.length / columns);
	const fit = shrink(w * columns, h * rows);
	[w, h] = [Math.max(1, Math.floor(w * fit)), Math.max(1, Math.floor(h * fit))];
	const layers = Array.from({ length: rows * columns }, (_, i) =>
		// An empty place would flicker, so the last frame fills the rest.
		resize(frames[i] ?? frames.at(-1) ?? [], w / width, h / height).map((layer) => ({
			...layer,
			x: layer.x + (i % columns) * w,
			y: layer.y + Math.floor(i / columns) * h
		}))
	).flat();
	await out.paint(`${path}@${rows}x${columns}.png`, w * columns, h * rows, layers);
	return Math.min(w / width, h / height);
}

function resize(layers: Layer[], x: number, y: number): Layer[] {
	return layers.map((layer) => ({
		...layer,
		x: layer.x * x,
		y: layer.y * y,
		width: layer.width * x,
		height: layer.height * y
	}));
}

async function strip(out: Output, path: string, { frames }: Strip): Promise<void> {
	const art = frames[0];
	if (frames.length === 1) await out.copy(`${path}.png`, art);
	else
		await sheet(
			out,
			path,
			art.width,
			art.height,
			mapSome(frames, (frame) => [{ art: frame, x: 0, y: 0, width: art.width, height: art.height }])
		);
}

/** Writes the digits and returns the scale at which they have their size. */
async function digits(out: Output, name: string, font: Digits): Promise<number | null> {
	const all = [...font.glyphs].filter(([, { height }]) => Number.isFinite(height) && height > 0);
	if (all.length === 0) return null;
	const scale = Math.min(...all.map(([, { art, height }]) => height / art.height));
	if (!(scale > 0 && Number.isFinite(scale))) return null;
	for (const [glyph, { art, height }] of all) {
		const path = `Numbers/${name}-${glyph === 'dot' ? 'decimal' : glyph}.png`;
		const factor = height / art.height / scale;
		if (!Number.isFinite(factor)) continue;
		// Quaver puts them side by side, so the overlap is taken off the picture.
		const rawCut = glyph.length === 1 ? font.overlap / scale : 0;
		const cut = Number.isFinite(rawCut) ? rawCut : 0;
		const [width, tall] = [art.width * factor, art.height * factor];
		if (factor === 1 && cut === 0) await out.copy(path, art);
		else
			await out.paint(path, Math.max(1, width - cut), tall, [
				{ art, x: -cut / 2, y: 0, width, height: tall }
			]);
	}
	return scale;
}

/** Cursor, pause screen, grades, health bar and sounds. True if there is a health bar. */
async function extras(out: Output, skin: Skin): Promise<boolean> {
	let health = false;
	for (const [extra, art] of skin.extras) {
		const path = `${QUAVER_EXTRAS[extra]}.png`;
		const [w, h] = [art.width / art.density, art.height / art.density];
		if (extra.startsWith('health')) {
			const turned = { ...art, turn: 270 };
			await out.paint(path, h, w, [
				{ art: turned, x: (h - w) / 2, y: (w - h) / 2, width: w, height: h }
			]);
			health = true;
			continue;
		}
		if (extra === 'cursor') {
			// Quaver makes it square.
			const side = Math.max(art.width, art.height);
			const x = skin.cursorCentred ? (side - art.width) / 2 : 0;
			const y = skin.cursorCentred ? (side - art.height) / 2 : 0;
			await out.paint(path, side, side, [{ art, x, y, width: art.width, height: art.height }]);
		} else await out.copy(path, art, 1 / art.density);
	}
	// Quaver only looks for this extension, but goes by what is in the file.
	for (const [sound, { file }] of skin.sounds)
		out.files.set(`${QUAVER_SOUNDS[sound]}.wav`, playable(file));
	return health;
}

async function writeLayout(layout: Layout, out: Output): Promise<string[]> {
	const { keys, columns, light, backdrop, hint, hitLine, glow } = layout;
	const folder = `${keys}k`;
	const size = Math.max(1, Math.round(meanWidth(layout)));
	const gaps = columns.slice(0, -1).map(({ gap }) => gap);
	const gap = Math.round(mean(gaps));

	// Quaver derives the hit position of a column from the height of its receptor, and draws the
	// pressed picture in the size of the other one. So all of them get the same box.
	const places = columns.flatMap(({ receptor, pressed }) => [receptor, pressed]);
	const lower = Math.max(...places.map(({ bottom }) => bottom));
	const upper = Math.max(lower - 1024, Math.min(...places.map(top)));
	const box = Math.max(1, lower - upper);
	const factor =
		Math.min(
			4,
			Math.max(
				1,
				...places.map(({ art, height }) => Math.max(art.width / size, art.height / height))
			)
		) * shrink(size * 4, box * 4);
	const [boxWidth, boxHeight] = [
		Math.max(1, Math.round(size * factor)),
		Math.max(1, Math.round(box * factor))
	];
	/** What Quaver makes of it. */
	const drawnHeight = (boxHeight / boxWidth) * size;
	const offset = Math.round(768 - lower);
	/** From the middle of the screen. osu! turns these places over with the notes, Quaver does not. */
	const fixed = (y: number) => Math.round(layout.scroll === 'up' ? 384 - y : y - 384);
	const receptorTop = 768 - offset - drawnHeight;

	const coloured = columns.some(({ note, head }) => note.length > 1 || head.length > 1);
	const ends = columns.filter(({ tail }) => tail).length;
	for (const [i, column] of columns.entries()) {
		const n = i + 1;
		const objects = `${folder}/HitObjects`;
		const [note, head] = [column.note[0], column.head[0]];
		await out.copy(`${objects}/note-hitobject-${n}.png`, first(note));
		await out.copy(`${objects}/note-holdhitobject-${n}.png`, first(head));
		for (const [snap, suffix] of coloured ? SNAPS.entries() : [])
			for (const [name, strips] of [
				['note-hitobject', column.note],
				['note-holdhitobject', column.head]
			] as const)
				await out.copy(
					`${objects}/${name}-${n}-${suffix}.png`,
					first(strips[snap + 1] ?? strips.at(-1) ?? strips[0])
				);
		await strip(out, `${objects}/note-holdbody-${n}`, stretchedBody(column.body, layout));
		const end = `${objects}/note-holdend-${n}.png`;
		if (column.tail) await out.copy(end, column.tail);
		// Quaver shows its own picture for a missing one. As high as a note, it ends the body at the same place.
		else if (ends > 0) await out.paint(end, first(head).width, first(head).height, []);
		for (const [state, { art, height, bottom }] of [
			['up', column.receptor],
			['down', column.pressed]
		] as const)
			await out.paint(`${folder}/Receptors/receptor-${state}-${n}.png`, boxWidth, boxHeight, [
				{
					art,
					x: 0,
					y: ((bottom - height - upper) * boxHeight) / box,
					width: boxWidth,
					height: (height * boxHeight) / box
				}
			]);
	}

	const stage = Math.max(1, size * keys + gap * (keys - 1));
	const ini = [
		`[${keys}K]`,
		'DefaultSkin = Bar',
		`ColumnSize = ${size}`,
		`NotePadding = ${gap}`,
		`StageReceptorPadding = ${Math.round(layout.padding)}`,
		`ColumnAlignment = ${Math.round(layout.centre)}`,
		`ReceptorPosOffsetY = ${offset}`,
		`HitPosOffsetY = ${Math.round(layout.hitY - receptorTop)}`,
		`WidthForNoteHeightScale = ${Math.abs(layout.noteBase - size) < 0.5 ? 0 : Math.round(layout.noteBase / QUAVER_PIXEL)}`,
		`ComboPosY = ${fixed(layout.comboY)}`,
		`JudgementBurstPosY = ${fixed(layout.judgementY)}`,
		`ReceptorsOverHitObjects = ${layout.receptorsOnTop ? 'True' : 'False'}`,
		`FlipNoteImagesOnUpscroll = ${layout.flipNotes ? 'True' : 'False'}`,
		`FlipNoteEndImagesOnUpscroll = ${layout.flipTails ? 'True' : 'False'}`,
		`DrawLongNoteEnd = ${ends > 0 ? 'True' : 'False'}`,
		`ColorObjectsBySnapDistance = ${coloured ? 'True' : 'False'}`,
		'UseHitObjectSheet = False',
		'RotateHitObjectsByColumn = False',
		'BgMaskAlpha = 1'
	];
	if (layout.barLine) ini.push(`TimingLineColor = ${text(layout.barLine)}`);

	// Light in the columns. Without a colour Quaver does not show it.
	if (light && light.height >= 1) {
		await out.copy(`${folder}/Lighting/column-lighting.png`, light.art);
		const scale = (light.height * light.art.width) / (size * light.art.height);
		ini.push(`ColumnLightingScale = ${scale.toFixed(4)}`);
		ini.push(`ColumnLightingOffsetY = ${Math.round(receptorTop - light.bottom)}`);
		for (const [i, { light: tint }] of columns.entries())
			if (tint) ini.push(`ColumnColor${i + 1} = ${text(tint)}`);
	} else await out.blank(`${folder}/Lighting/column-lighting.png`);

	const middle = receptorTop + drawnHeight / 2;
	ini.push(`HitLightingX = ${Math.round(glow.x)}`);
	ini.push(`HitLightingY = ${Math.round(layout.hitY + glow.y - middle)}`);
	for (const [kind, name, key] of [
		['tap', 'hitlighting', 'HitLighting'],
		['hold', 'holdlighting', 'HoldLighting']
	] as const) {
		const frames = layout[kind];
		const path = `${folder}/Lighting/${name}`;
		if (!frames) {
			await out.blank(`${path}.png`);
			continue;
		}
		const scales = columns.map((column) => column[`${kind}Scale`]);
		let smaller: number;
		if (frames.frames.length === 1) {
			const { width, height } = first(frames);
			await out.copy(`${path}.png`, first(frames));
			smaller = shrink(width, height);
		} else {
			const box = centred(frames.frames);
			smaller = await sheet(out, path, box.width, box.height, box.frames);
		}
		// A sheet that had to be made smaller is drawn larger again.
		ini.push(`${key}Scale = ${Math.round((mean(scales) / QUAVER_PIXEL / smaller) * 100)}`);
		ini.push(`${key}Fps = ${Math.max(1, Math.round(1000 / Math.max(1, frames.ms)))}`);
	}

	// Colours and lines of the columns become one picture across the stage.
	if (backdrop && !backdrop.art.shape)
		await out.copy(`${folder}/Stage/stage-bgmask.png`, backdrop.art);
	else {
		// The game gives every column the same width, so the lines have to follow.
		const even = columns.map((column) => ({ ...column, width: size, gap }));
		const picture = mask({ ...layout, columns: even });
		await out.paint(`${folder}/Stage/stage-bgmask.png`, stage * 2, 8, picture);
	}
	for (const [side, border] of [
		['left', layout.left],
		['right', layout.right]
	] as const) {
		const path = `${folder}/Stage/stage-${side}-border.png`;
		if (!border) await out.blank(path);
		else {
			const scale = Math.min(2, Math.max(1, border.art.width / border.width));
			const [width, height] = [border.width * scale, 768 * scale];
			await out.paint(path, width, height, [{ art: border.art, x: 0, y: 0, width, height }]);
		}
	}

	const above = hint ? hint.height / 2 - hint.y : 0;
	const overlay = `${folder}/Stage/stage-hitposition-overlay.png`;
	if (above >= 1 || hitLine) {
		// Quaver puts the lower edge on the hit line, so what is below it is cut off.
		const height = Math.max(2, above);
		const layers: Layer[] = [];
		if (hint)
			layers.push({
				art: hint.art,
				x: 0,
				y: (height - above) * 2,
				width: stage * 2,
				height: hint.height * 2
			});
		if (hitLine)
			layers.push({
				art: drawn('line', 'fill', hitLine, 1, 1),
				x: 0,
				y: height * 2 - 2,
				width: stage * 2,
				height: 2,
				alpha: 0.9
			});
		await out.paint(overlay, stage * 2, height * 2, layers);
	} else await out.blank(overlay);

	return ini;
}

/**
 * osu! shows only the top of a long body. Quaver and Malody V stretch the whole picture over the hold
 * and Etterna repeats it, so they get a piece from the middle, which shows what it looks like.
 */
export function stretchedBody(strip: Strip, layout: Layout): Strip {
	if (!layout.bodyRepeats) return strip;
	const art = first(strip);
	if (!isLong(art)) return strip;
	const { width, height } = art;
	const y = Math.round((height - width) / 2);
	return {
		...strip,
		frames: mapSome(strip.frames, (art) => ({
			...art,
			height: Math.min(width, art.height),
			crop: {
				x: art.crop?.x ?? 0,
				y: (art.crop?.y ?? 0) + Math.min(y, Math.max(0, art.height - width))
			}
		}))
	};
}

function mask(layout: Layout): Layer[] {
	const edges = columnEdges(layout);
	const fill = (colour: Colour, x: number, width: number): Layer => ({
		art: drawn('stage', 'fill', colour, 1, 1),
		x: x * 2,
		y: 0,
		width: width * 2,
		height: 8
	});
	const layers = layout.columns.flatMap(({ background, width }, i) =>
		background ? [fill(background, edges[i] ?? 0, width)] : []
	);
	if (layout.lines) {
		const { widths, colour } = layout.lines;
		const end = stageWidth(layout);
		for (const [i, width] of widths.entries())
			// The last line is inside the right edge.
			if (width > 0) layers.push(fill(colour, edges[i] ?? end - width, width));
	}
	return layers;
}
