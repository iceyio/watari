import { InputError } from '../types.ts';
import type { Art, Colour, Shape } from './model.ts';

/** Larger pictures are refused before they are decoded. Some osu! hold bodies are 32,800 high. */
const LONGEST = 40_000;
const PIXELS = 64_000_000;
/** What every graphics card can show, and what is written at most. */
const TEXTURE = 4096;

/** The size in a PNG or JPEG header, null for anything else. */
export function imageSize(
	data: Uint8Array
): { width: number; height: number; png: boolean } | null {
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	if (data.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452)
		return { width: view.getUint32(16), height: view.getUint32(20), png: true };
	if (data.length < 4 || view.getUint16(0) !== 0xffd8) return null;
	for (let at = 2; at + 9 < data.length; at += 2 + view.getUint16(at + 2)) {
		const marker = view.getUint16(at);
		if (marker >> 8 !== 0xff) return null;
		// The start of a frame, without the markers for tables that share its range.
		if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker))
			return { width: view.getUint16(at + 7), height: view.getUint16(at + 5), png: false };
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
	#last: { file: Blob; image: Promise<ImageBitmap> } | undefined;

	#sheet(file: Blob): Promise<ImageBitmap> {
		if (this.#last?.file !== file)
			this.#last = { file, image: createImageBitmap(file, { colorSpaceConversion: 'none' }) };
		return this.#last.image;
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
				try {
					image = await createImageBitmap(
						art.parts
							? await this.#draw(art.parts.width, art.parts.height, art.parts.layers)
							: art.crop
								? await this.#sheet(art.file as Blob)
								: (art.file as Blob),
						art.crop?.x ?? 0,
						art.crop?.y ?? 0,
						art.width,
						art.height,
						{ colorSpaceConversion: 'none' }
					);
				} catch (error) {
					throw error instanceof InputError ? error : new InputError(`${art.name} is damaged.`);
				}
				context.drawImage(tint ? tinted(image, tint) : image, -w / 2, -h / 2, w, h);
				image.close();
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
