import { InputError } from '../types.ts';
import { shrink, untouched, type Layer, type Painter } from './image.ts';
import { mapSome, type Art, type Some, type Strip } from './model.ts';

/** The files of the new skin. Equal pictures are painted once. */
export class Output {
	readonly files = new Map<string, Blob | string>();
	readonly painter: Painter;
	#painted = new Map<string, Promise<Blob>>();

	constructor(painter: Painter) {
		this.painter = painter;
	}

	/** A picture of that many pixels. A damaged source is left out. */
	async paint(path: string, width: number, height: number, layers: Layer[]): Promise<boolean> {
		const [sw, sh] = [
			Number.isFinite(width) ? Math.max(1, width) : 1,
			Number.isFinite(height) ? Math.max(1, height) : 1
		];
		// A picture that is too large for a graphics card keeps its proportions.
		const factor = shrink(sw, sh);
		const [w, h] = [Math.max(1, Math.round(sw * factor)), Math.max(1, Math.round(sh * factor))];
		const [sx, sy] = [w / sw, h / sh];
		const scaled = layers
			.map((layer) => ({
				...layer,
				x: layer.x * sx,
				y: layer.y * sy,
				width: layer.width * sx,
				height: layer.height * sy
			}))
			.filter(
				(layer) =>
					Number.isFinite(layer.x) &&
					Number.isFinite(layer.y) &&
					Number.isFinite(layer.width) &&
					Number.isFinite(layer.height)
			);
		const key = JSON.stringify([w, h, scaled.map((layer) => ({ ...layer, art: look(layer.art) }))]);
		const painted = this.#painted.get(key) ?? this.painter.paint(w, h, scaled);
		this.#painted.set(key, painted);
		try {
			this.files.set(path, await painted);
			return true;
		} catch (error) {
			if (!(error instanceof InputError)) throw error;
			return false;
		}
	}

	blank(path: string): Promise<boolean> {
		return this.paint(path, 1, 1, []);
	}

	/** The picture at its own size, as the same file if nothing changes. */
	async copy(path: string, art: Art, scale = 1): Promise<boolean> {
		if (scale === 1 && art.file && untouched(art)) {
			this.files.set(path, art.file);
			return true;
		}
		const [width, height] = [art.width * scale, art.height * scale];
		return this.paint(path, width, height, [{ art, x: 0, y: 0, width, height }]);
	}
}

/** What makes two pictures equal. */
export function look(art: Art): unknown {
	const { name, width, height, crop, shape, colour, turn, flip } = art;
	const parts = art.parts && {
		...art.parts,
		layers: art.parts.layers.map((layer) => ({ ...layer, art: look(layer.art) }))
	};
	return { name, width, height, crop, shape, colour, turn, flip, parts };
}

export function first({ frames }: Strip): Art {
	return frames[0];
}

/** Frames that keep their own sizes, in the middle of one box. In pixels of the first frame. */
export function centred(frames: Some<Art>): {
	width: number;
	height: number;
	frames: Some<Layer[]>;
} {
	const [{ density }] = frames;
	const sized = mapSome(frames, (art) => ({
		art,
		width: (art.width * density) / art.density,
		height: (art.height * density) / art.density
	}));
	const width = Math.max(...sized.map((frame) => frame.width));
	const height = Math.max(...sized.map((frame) => frame.height));
	return {
		width,
		height,
		frames: mapSome(sized, (frame) => [
			{ ...frame, x: (width - frame.width) / 2, y: (height - frame.height) / 2 }
		])
	};
}
