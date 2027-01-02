import { InputError } from '../types.ts';
import type { Art, Colour, Shape } from './model.ts';

/** Larger pictures are refused before they are decoded. Some osu! hold bodies are 32,800 high. */
const LONGEST = 40_000;
const PIXELS = 64_000_000;
/** What every graphics card can show, and what is written at most. */
const TEXTURE = 4096;
const HEADER_BYTES = 64 * 1024;

/** The size of a PNG or JPEG file, reading only the header first. */
export async function pictureSize(
	file: Blob
): Promise<{ width: number; height: number; png: boolean } | null> {
	const head = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
	return (
		imageSize(head) ??
		(file.size > head.length && head[0] === 0xff && head[1] === 0xd8
			? imageSize(new Uint8Array(await file.arrayBuffer()))
			: null)
	);
}

/** The size in a PNG or JPEG header, null for anything else. */
export function imageSize(
	data: Uint8Array
): { width: number; height: number; png: boolean } | null {
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	if (data.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452)
		return { width: view.getUint32(16), height: view.getUint32(20), png: true };
	if (data.length < 4 || view.getUint16(0) !== 0xffd8) return null;
	for (let at = 2; at < data.length;) {
		if (data[at] !== 0xff) return null;
		while (at < data.length && data[at] === 0xff) at++;
		if (at >= data.length) return null;
		const code = data[at++];
		if (code === undefined || code === 0x00 || code === 0xd9 || code === 0xda) return null;
		// Standalone markers have no length field.
		if (code === 0x01 || (code >= 0xd0 && code <= 0xd8)) continue;
		if (at + 2 > data.length) return null;
		const length = view.getUint16(at);
		if (length < 2) return null;
		// The start of a frame, without the markers for tables that share its range.
		if (code >= 0xc0 && code <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(code)) {
			if (length < 7 || at + 7 > data.length) return null;
			return { width: view.getUint16(at + 5), height: view.getUint16(at + 3), png: false };
		}
		at += length;
	}
	return null;
}

export function checkSize(name: string, width: number, height: number): void {
	if (width < 1 || height < 1) throw new InputError(`${name} is empty.`);
	if (width > LONGEST || height > LONGEST || width * height > PIXELS)
		throw new InputError(`${name} is too large (${width} x ${height} pixels).`);
}

export function drawn(
	name: string,
	shape: Shape,
	colour: Colour,
	width: number,
	height: number
): Art {
	return { name, shape, colour, width, height, density: 1 };
}

/** Whether the picture of a body is far more than fits on a hold. */
export const isLong = ({ width, height }: Art): boolean =>
	height > 4 && width > 1 && height > width * 8;

/** The same picture with another height for its width. */
export function stretched(art: Art, ratio: number): Art {
	const height = Math.max(1, Math.round(art.width * ratio));
	if (Math.abs(height - art.height) <= Math.max(1, art.height * 0.02)) return art;
	const { name, width, density } = art;
	const layers = [{ art, x: 0, y: 0, width, height }];
	return { name, width, height, density, parts: { width, height, layers } };
}

/** Whether the file can be used as it is. */
export function untouched(art: Art): boolean {
	return (
		art.file !== undefined &&
		!art.crop &&
		!art.turn &&
		!art.flip &&
		art.width <= TEXTURE &&
		art.height <= TEXTURE
	);
}

/** The factor that brings a size under what is written at most. */
export function shrink(width: number, height: number): number {
	return Math.min(1, TEXTURE / Math.max(1, width), TEXTURE / Math.max(1, height));
}

export interface Layer {
	art: Art;
	x: number;
	y: number;
	width: number;
	height: number;
	alpha?: number;
	/** The picture is multiplied with it. */
	tint?: Colour;
}

export interface Painter {
	/** A PNG of that size with the layers on it. */
	paint(width: number, height: number, layers: Layer[]): Promise<Blob>;
	/** The same, to show on the page. */
	bitmap(width: number, height: number, layers: Layer[]): Promise<ImageBitmap>;
	/** The mean colour. */
	average(art: Art): Promise<Colour>;
	/** The colours of all pixels, as a canvas gives them. */
	pixels(art: Art): Promise<Uint8ClampedArray>;
}

/** The first rows of a picture that may be too high to look at as a whole. */
export function topOf(art: Art): Art {
	const { x = 0, y = 0 } = art.crop ?? {};
	return { ...art, height: Math.min(TEXTURE, art.height), crop: { x, y } };
}

/** How many rows at the top are transparent, 0 if nothing is found. */
export function emptyRows(data: Uint8ClampedArray, width: number): number {
	const seen = data.findIndex((value, i) => i % 4 === 3 && value > 0);
	return Math.max(0, Math.floor(seen / 4 / width));
}

/** Corners in a box of 1 by 1. The arrow points down, as the default one of Quaver. */
const SHAPES: Record<Shape, [number, number][]> = {
	fill: [
		[0, 0],
		[1, 0],
		[1, 1],
		[0, 1]
	],
	bar: [
		[0.03, 0.06],
		[0.97, 0.06],
		[0.97, 0.94],
		[0.03, 0.94]
	],
	circle: Array.from({ length: 48 }, (_, i): [number, number] => {
		const angle = (i / 48) * 2 * Math.PI;
		return [0.5 + 0.47 * Math.cos(angle), 0.5 + 0.47 * Math.sin(angle)];
	}),
	arrow: [
		[0.5, 0.95],
		[0.05, 0.5],
		[0.32, 0.5],
		[0.32, 0.05],
		[0.68, 0.05],
		[0.68, 0.5],
		[0.95, 0.5]
	]
};

type Canvas = OffscreenCanvas | HTMLCanvasElement;
type Context = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function canvasOf(width: number, height: number): [Canvas, Context] {
	const canvas =
		typeof OffscreenCanvas === 'undefined'
			? Object.assign(document.createElement('canvas'), { width, height })
			: new OffscreenCanvas(width, height);
	const context = canvas.getContext('2d') as Context | null;
	if (!context) throw new InputError('Your browser did not give Watari a canvas to draw on.');
	context.imageSmoothingQuality = 'high';
	return [canvas, context];
}

function tinted(image: ImageBitmap, [r, g, b]: Colour): Canvas {
	const [canvas, context] = canvasOf(image.width, image.height);
	context.drawImage(image, 0, 0);
	context.globalCompositeOperation = 'multiply';
	context.fillStyle = `rgb(${r} ${g} ${b})`;
	context.fillRect(0, 0, image.width, image.height);
	// That coloured the transparent parts too.
	context.globalCompositeOperation = 'destination-in';
	context.drawImage(image, 0, 0);
	return canvas;
}

/** Paints with the browser, in a worker or on the page. */
export class CanvasPainter implements Painter {
	async paint(width: number, height: number, layers: Layer[]): Promise<Blob> {
		const canvas = await this.#draw(width, height, layers);
		if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' });
		return new Promise((resolve, reject) =>
			canvas.toBlob((blob) =>
				blob ? resolve(blob) : reject(new Error('The canvas gave no picture.'))
			)
		);
	}

	async bitmap(width: number, height: number, layers: Layer[]): Promise<ImageBitmap> {
		return createImageBitmap(await this.#draw(width, height, layers));
	}

	async average(art: Art): Promise<Colour> {
		const [width, height] = [Math.min(64, art.width), Math.min(64, art.height)];
		const canvas = await this.#draw(width, height, [{ art, x: 0, y: 0, width, height }]);
		const { data } = (canvas.getContext('2d') as Context).getImageData(0, 0, width, height);
		return mean(data);
	}

	async pixels(art: Art): Promise<Uint8ClampedArray> {
		const { width, height } = art;
		const canvas = await this.#draw(width, height, [{ art, x: 0, y: 0, width, height }]);
		return (canvas.getContext('2d') as Context).getImageData(0, 0, width, height).data;
	}

	/** Browsers that hide the canvas from trackers give back noise, which would end up in the skin. */
	async check(): Promise<void> {
		const colour: Colour = [200, 100, 50, 255];
		const seen = await this.average(drawn('test', 'fill', colour, 16, 16));
		if (seen.some((value, i) => Math.abs(value - (colour[i] ?? 0)) > 8))
			throw new InputError(
				'Your browser protects its canvas against tracking, so Watari cannot write images with it. Allow canvas access for this page, or use another browser.'
			);
	}

	/** The last sheet stays decoded, since its frames follow each other. */
	#last: { file: Blob; image: Promise<ImageBitmap>; users: number; stale: boolean } | undefined;

	#release(entry: { image: Promise<ImageBitmap>; users: number; stale: boolean }): void {
		if (entry.users === 0 && entry.stale)
			void entry.image.then(
				(image) => image.close(),
				() => {}
			);
	}

	clear(): void {
		const old = this.#last;
		this.#last = undefined;
		if (!old) return;
		old.stale = true;
		this.#release(old);
	}

	async #withSheet<T>(file: Blob, use: (sheet: ImageBitmap) => Promise<T>): Promise<T> {
		if (this.#last?.file !== file) {
			this.clear();
			const entry = {
				file,
				image: createImageBitmap(file, { colorSpaceConversion: 'none' }),
				users: 0,
				stale: false
			};
			entry.image.catch(() => {
				if (this.#last === entry) this.#last = undefined;
			});
			this.#last = entry;
		}
		const entry = this.#last;
		entry.users++;
		try {
			return await use(await entry.image);
		} finally {
			entry.users--;
			this.#release(entry);
		}
	}

	async #draw(width: number, height: number, layers: Layer[]): Promise<Canvas> {
		const [canvas, context] = canvasOf(width, height);
		for (const { art, x, y, width: w, height: h, alpha = 1, tint } of layers) {
			context.save();
			context.globalAlpha = alpha;
			context.translate(x + w / 2, y + h / 2);
			if (art.flip) context.scale(1, -1);
			if (art.turn) context.rotate((art.turn * Math.PI) / 180);
			if (art.shape) {
				const [r, g, b, a] = art.colour ?? [255, 255, 255, 255];
				context.fillStyle = `rgb(${r} ${g} ${b} / ${a / 255})`;
				context.beginPath();
				for (const [px, py] of SHAPES[art.shape]) context.lineTo((px - 0.5) * w, (py - 0.5) * h);
				context.fill();
			} else if (art.file || art.parts) {
				let image: ImageBitmap;
				const crop = art.crop;
				try {
					image =
						crop && !art.parts
							? await this.#withSheet(art.file as Blob, (sheet) =>
									createImageBitmap(sheet, crop.x, crop.y, art.width, art.height, {
										colorSpaceConversion: 'none'
									})
								)
							: await createImageBitmap(
									art.parts
										? await this.#draw(art.parts.width, art.parts.height, art.parts.layers)
										: (art.file as Blob),
									crop?.x ?? 0,
									crop?.y ?? 0,
									art.width,
									art.height,
									{ colorSpaceConversion: 'none' }
								);
				} catch (error) {
					throw error instanceof InputError ? error : new InputError(`${art.name} is damaged.`);
				}
				try {
					context.drawImage(tint ? tinted(image, tint) : image, -w / 2, -h / 2, w, h);
				} finally {
					image.close();
				}
			}
			context.restore();
		}
		return canvas;
	}
}

/** Colours count as much as they cover. */
export function mean(data: Uint8ClampedArray): Colour {
	let [r, g, b, a] = [0, 0, 0, 0];
	for (let i = 0; i < data.length; i += 4) {
		const [red = 0, green = 0, blue = 0, alpha = 0] = data.subarray(i, i + 4);
		r += red * alpha;
		g += green * alpha;
		b += blue * alpha;
		a += alpha;
	}
	if (a === 0) return [0, 0, 0, 0];
	return [
		Math.round(r / a),
		Math.round(g / a),
		Math.round(b / a),
		Math.round(a / (data.length / 4))
	];
}
