import { looseFile } from './archive.ts';
import { nameOf } from './paths.ts';
import { InputError, type InputFile } from './types.ts';

export type AudioFormat = 'mp3' | 'ogg' | 'wav';

/** Detects an MP3, OGG or WAV file from its header bytes. */
export function audioExtension(bytes: Uint8Array): AudioFormat | null {
	if (
		bytes.length >= 12 &&
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x41 &&
		bytes[10] === 0x56 &&
		bytes[11] === 0x45
	)
		return 'wav';
	if (
		bytes.length >= 4 &&
		bytes[0] === 0x4f &&
		bytes[1] === 0x67 &&
		bytes[2] === 0x67 &&
		bytes[3] === 0x53
	)
		return 'ogg';
	if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
		return 'mp3';
	if (
		bytes.length >= 2 &&
		bytes[0] === 0xff &&
		((bytes[1] ?? 0) & 0xe0) === 0xe0 &&
		((bytes[1] ?? 0) & 0x18) !== 0x08 &&
		((bytes[1] ?? 0) & 0x06) !== 0x00
	)
		return 'mp3';
	return null;
}

/** Reads and validates an MP3, OGG or WAV file from its header bytes. */
export async function readAudioFile(input: InputFile): Promise<{
	data: Blob;
	extension: AudioFormat;
}> {
	const name = nameOf(input.path);
	const data = await looseFile(input).read();
	const head = new Uint8Array(await data.slice(0, 12).arrayBuffer());
	const extension = audioExtension(head);
	if (!extension) throw new InputError(`${name} is not an MP3, OGG or WAV audio file.`);
	return { data, extension };
}
