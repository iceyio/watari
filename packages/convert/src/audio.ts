import { looseFile } from './archive.ts';
import { nameOf } from './paths.ts';
import { InputError, type InputFile } from './types.ts';

export type AudioFormat = 'mp3' | 'ogg' | 'wav';

/** Detects an MP3, OGG or WAV file from its header bytes. */
function audioExtension(bytes: Uint8Array): AudioFormat | null {
	const text = String.fromCharCode(...bytes);
	if (/^RIFF[^]{4}WAVE/.test(text)) return 'wav';
	if (text.startsWith('OggS')) return 'ogg';
	if (text.startsWith('ID3')) return 'mp3';
	const [first = 0, second = 0] = bytes;
	// A frame of MPEG audio, with a version and a layer that exist.
	const frame = first === 0xff && (second & 0xe0) === 0xe0;
	return frame && (second & 0x18) !== 0x08 && (second & 0x06) !== 0 ? 'mp3' : null;
}

const TYPES: Record<AudioFormat, string> = {
	mp3: 'audio/mpeg',
	ogg: 'audio/ogg',
	wav: 'audio/wav'
};

/** The same file with the type of what is in it, which Safari needs to play it. */
export async function typed(data: Blob): Promise<Blob> {
	const format = audioExtension(new Uint8Array(await data.slice(0, 36).arrayBuffer()));
	return format ? data.slice(0, data.size, TYPES[format]) : data;
}

/** Reads and validates an MP3, OGG or WAV file from its header bytes. */
export async function readAudioFile(input: InputFile): Promise<{
	data: Blob;
	extension: AudioFormat;
}> {
	const name = nameOf(input.path);
	const data = await looseFile(input).read();
	const head = new Uint8Array(await data.slice(0, 36).arrayBuffer());
	const extension = audioExtension(head);
	if (!extension) throw new InputError(`${name} is not an MP3, OGG or WAV audio file.`);
	// The first page of an OGG file has a header of 28 bytes, then the name of the codec.
	if (extension === 'ogg' && String.fromCharCode(...head.subarray(28)) === 'OpusHead')
		throw new InputError(
			`${name} is Opus audio, which not all games play. Use MP3, OGG Vorbis or WAV.`
		);
	return { data, extension };
}
