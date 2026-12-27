/** Pictures for the tests without a browser: plain PNG files and a painter that takes the nearest pixel. */
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { InputError } from '../src/types.ts';
import { emptyRows, mean, topOf, type Layer, type Painter } from '../src/skin/image.ts';
import type { Art, Colour } from '../src/skin/model.ts';

export interface Pixels {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}

type Paint = Colour | ((x: number, y: number) => Colour);

export function png(width: number, height: number, paint: Paint): Uint8Array<ArrayBuffer> {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++)
			data.set(typeof paint === 'function' ? paint(x, y) : paint, (y * width + x) * 4);
	return encode({ width, height, data });
}

function encode({ width, height, data }: Pixels): Uint8Array<ArrayBuffer> {
	const raw = Buffer.alloc((width * 4 + 1) * height);
	for (let y = 0; y < height; y++)
		raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
	const chunk = (type: string, body: Buffer) => {
		const named = Buffer.concat([Buffer.from(type), body]);
		const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
		size.writeUInt32BE(body.length);
		sum.writeUInt32BE(crc32(named));
		return Buffer.concat([size, named, sum]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 6, 0, 0, 0], 8);
	const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
	return new Uint8Array(
		Buffer.concat([
			signature,
			chunk('IHDR', header),
			chunk('IDAT', deflateSync(raw)),
			chunk('IEND', Buffer.alloc(0))
		])
	);
}

/** Reads what `encode` writes. */
export function decode(file: Uint8Array): Pixels {
	const bytes = Buffer.from(file);
	const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
	const parts: Buffer[] = [];
	for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
		const size = bytes.readUInt32BE(at);
		if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT')
			parts.push(bytes.subarray(at + 8, at + 8 + size));
	}
	const raw = inflateSync(Buffer.concat(parts));
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++)
		data.set(raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)), y * width * 4);
	return { width, height, data };
}

export function pixel({ width, data }: Pixels, x: number, y: number): number[] {
	return [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
}

export class NodePainter implements Painter {
	async #draw(width: number, height: number, layers: Layer[]): Promise<Pixels> {
		const data = new Uint8ClampedArray(width * height * 4);
		for (const { art, x, y, width: w, height: h, alpha = 1, tint } of layers) {
			let source: Pixels | undefined;
			try {
				if (art.parts)
					source = await this.#draw(art.parts.width, art.parts.height, art.parts.layers);
				else if (art.file) source = decode(new Uint8Array(await art.file.arrayBuffer()));
			} catch {
				throw new InputError(`${art.name} is damaged.`);
			}
			const angle = (-(art.turn ?? 0) * Math.PI) / 180;
			const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
			for (let py = 0; py < height; py++)
				for (let px = 0; px < width; px++) {
					const dx = px + 0.5 - (x + w / 2);
					const dy = (py + 0.5 - (y + h / 2)) * (art.flip ? -1 : 1);
					const u = (dx * cos - dy * sin) / w + 0.5;
					const v = (dx * sin + dy * cos) / h + 0.5;
					if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
					// Of the shapes only the border of a bar is drawn here.
					if (art.shape === 'bar' && (u < 0.03 || u >= 0.97 || v < 0.06 || v >= 0.94)) continue;
					const [from, start] = source
						? [
								source.data,
								(((art.crop?.y ?? 0) + Math.floor(v * art.height)) * source.width +
									(art.crop?.x ?? 0) +
									Math.floor(u * art.width)) *
									4
							]
						: [art.colour ?? [255, 255, 255, 255], 0];
					const at = (py * width + px) * 4;
					const over = ((from[start + 3] ?? 0) / 255) * alpha;
					const under = (data[at + 3]! / 255) * (1 - over);
					const sum = over + under;
					if (sum === 0) continue;
					for (let c = 0; c < 3; c++)
						data[at + c] =
							(from[start + c]! * ((tint?.[c] ?? 255) / 255) * over + data[at + c]! * under) / sum;
					data[at + 3] = sum * 255;
				}
		}
		return { width, height, data };
	}

	async paint(width: number, height: number, layers: Layer[]): Promise<Blob> {
		return new Blob([encode(await this.#draw(width, height, layers))]);
	}

	async bitmap(width: number, height: number, layers: Layer[]): Promise<ImageBitmap> {
		return { ...(await this.#draw(width, height, layers)) } as unknown as ImageBitmap;
	}

	async average(art: Art): Promise<Colour> {
		const [width, height] = [Math.min(16, art.width), Math.min(16, art.height)];
		return mean((await this.#draw(width, height, [{ art, x: 0, y: 0, width, height }])).data);
	}

	async emptyTop(whole: Art): Promise<number> {
		const art = topOf(whole);
		const { width, height } = art;
		return emptyRows(
			(await this.#draw(width, height, [{ art, x: 0, y: 0, width, height }])).data,
			width
		);
	}
}
