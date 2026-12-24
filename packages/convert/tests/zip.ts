import { BlobReader, BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';

export type Files = Record<string, string | Uint8Array<ArrayBuffer>>;

export async function zip(files: Files): Promise<Blob> {
	const writer = new ZipWriter(new BlobWriter());
	for (const [path, data] of Object.entries(files))
		await writer.add(
			path,
			typeof data === 'string' ? new TextReader(data) : new BlobReader(new Blob([data]))
		);
	return writer.close();
}
