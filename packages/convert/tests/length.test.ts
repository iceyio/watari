import { expect, test } from 'vitest';
import { audioLength } from '../src/length.ts';

const of = (type: string, ...parts: Uint8Array<ArrayBuffer>[]) =>
	audioLength(new Blob(parts, { type: `audio/${type}` }));

/** MPEG 1, 44.1 kHz: 128 kbit/s, or 32 kbit/s in the second kind. */
const frames = (count: number, quiet = false) => {
	const size = quiet ? 104 : 417;
	const bytes = new Uint8Array(count * size);
	for (let i = 0; i < count; i++) bytes.set([0xff, 0xfb, quiet ? 0x10 : 0x90, 0], i * size);
	return bytes;
};
const FRAME = 1152 / 44_100;

test('an MP3 is as long as its frames', async () => {
	expect(await of('mpeg', frames(100))).toBeCloseTo(100 * FRAME);
	// A browser takes the first rate for all of it, which gives a fifth of this.
	expect(await of('mpeg', frames(10), frames(1000, true))).toBeCloseTo(1010 * FRAME);
	// What looks like frames in the picture of the tag is none.
	const tag = new Uint8Array(10 + 834);
	tag.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 834 >> 7, 834 & 127]);
	tag.set(frames(2), 10);
	expect(await of('mpeg', tag, frames(100), new Uint8Array(128))).toBeCloseTo(100 * FRAME);
	// MPEG 2 at 22.05 kHz and 48 kbit/s.
	const low = new Uint8Array(156 * 50);
	for (let i = 0; i < 50; i++) low.set([0xff, 0xf3, 0x60, 0], i * 156);
	expect(await of('mpeg', low)).toBeCloseTo((50 * 576) / 22_050);
});

test('an OGG is as long as its last page says', async () => {
	const page = (samples: bigint, serial = 7) => {
		const bytes = new Uint8Array(60);
		const view = new DataView(bytes.buffer);
		bytes.set(new TextEncoder().encode('OggS'));
		view.setBigInt64(6, samples, true);
		view.setUint32(14, serial, true);
		view.setUint8(26, 1);
		bytes.set([1, ...new TextEncoder().encode('vorbis')], 28);
		view.setUint32(40, 48_000, true);
		return bytes;
	};
	const long = new Uint8Array(300_000);
	expect(await of('ogg', page(0n), long, page(480_000n), page(-1n))).toBe(10);
	expect(await of('ogg', page(0n), page(96_000n), page(0n, 8), page(48_000n, 8))).toBeNaN();
	expect(await of('ogg', page(0n), long)).toBeNaN();
});

test('a WAV is as long as its data', async () => {
	const wav = (size: number, bytes: number) => {
		const view = new DataView(new ArrayBuffer(56 + bytes));
		const text = (at: number, value: string) =>
			[...value].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
		text(0, 'RIFF');
		text(8, 'WAVELIST');
		// Of an odd size, so there is one more byte after it.
		view.setUint32(16, 3, true);
		text(24, 'fmt ');
		view.setUint32(28, 16, true);
		view.setUint32(40, 1000, true);
		text(48, 'data');
		view.setUint32(52, size, true);
		return new Uint8Array(view.buffer);
	};
	for (const size of [5000, 0, 0xffffffff]) expect(await of('wav', wav(size, 5000))).toBe(5);
	expect(await of('wav', wav(2000, 5000))).toBe(2);
});

test('nothing is said about other files', async () => {
	for (const type of ['mpeg', 'ogg', 'wav', 'mp4'])
		for (const size of [0, 3, 50, 5000]) expect(await of(type, new Uint8Array(size))).toBeNaN();
});
