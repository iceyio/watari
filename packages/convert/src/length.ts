/** Kilobits per second of an MP3 frame, for MPEG 1 and for the versions after it. */
const RATES = [
	[32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
	[8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
] as const;
const MP3_HERTZ = [44_100, 48_000, 32_000];

/** Adds up the frames, as the header of a file can be missing or wrong. */
function mp3(bytes: Uint8Array): number {
	let seconds = 0;
	for (let i = 0; i + 4 <= bytes.length;) {
		const [a = 0, b = 0, c = 0] = bytes.subarray(i, i + 3);
		if (a === 0x49 && b === 0x44 && c === 0x33) {
			// The tag before the audio can hold a picture, in which there is something like a frame.
			const size = bytes.subarray(i + 6, i + 10).reduce((sum, byte) => sum * 128 + (byte & 127), 0);
			i += 10 + size;
			continue;
		}
		const version = (b >> 3) & 3;
		const rate = RATES[version === 3 ? 0 : 1][(c >> 4) - 1];
		const hertz = MP3_HERTZ[(c >> 2) & 3];
		if (a !== 0xff || (b & 0xe6) !== 0xe2 || version === 1 || !rate || !hertz) {
			i++;
			continue;
		}
		const real = hertz >> (version === 3 ? 0 : version === 2 ? 1 : 2);
		const samples = version === 3 ? 1152 : 576;
		seconds += samples / real;
		i += Math.floor((samples * rate * 125) / real) + ((c >> 1) & 1);
	}
	return seconds;
}

/** The last page says how many samples there were. */
async function ogg(blob: Blob): Promise<number> {
	const head = new DataView(await blob.slice(0, 44).arrayBuffer());
	// "vorbis", after the header of the page and the kind of the packet.
	if (head.byteLength < 44 || head.getUint32(29) !== 0x766f7262) return NaN;
	const end = new DataView(await blob.slice(-0x20000).arrayBuffer());
	for (let i = end.byteLength - 27; i >= 0; i--) {
		if (end.getUint32(i) !== 0x4f676753) continue;
		const samples = end.getBigInt64(i + 6, true);
		// No sound ends on this page.
		if (samples < 0n) continue;
		// Several songs in a row each count from zero.
		if (end.getUint32(i + 14) !== head.getUint32(14)) return NaN;
		return Number(samples) / head.getUint32(40, true);
	}
	return NaN;
}

async function wav(blob: Blob): Promise<number> {
	const head = new DataView(await blob.slice(0, 0x10000).arrayBuffer());
	let perSecond = NaN;
	for (let i = 12; i + 8 <= head.byteLength;) {
		const name = head.getUint32(i);
		const size = head.getUint32(i + 4, true);
		if (name === 0x64617461) {
			// One that was written as it was recorded does not know its size.
			const rest = blob.size - i - 8;
			return (size === 0 ? rest : Math.min(size, rest)) / perSecond;
		}
		if (name === 0x666d7420 && i + 20 <= head.byteLength) perSecond = head.getUint32(i + 16, true);
		i += 8 + size + (size % 2);
	}
	return NaN;
}

/**
 * Seconds of an MP3, OGG or WAV file that came from the `Client`, without decoding it. The browser only guesses
 * those of an MP3. NaN if they are not known; rather a little too long than too short.
 */
export async function audioLength(blob: Blob): Promise<number> {
	const seconds =
		blob.type === 'audio/mpeg'
			? mp3(new Uint8Array(await blob.arrayBuffer()))
			: blob.type === 'audio/ogg'
				? await ogg(blob)
				: blob.type === 'audio/wav'
					? await wav(blob)
					: NaN;
	return seconds > 0 && seconds < Infinity ? seconds : NaN;
}
