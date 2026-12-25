import {
	BlobReader,
	BlobWriter,
	TextReader,
	ZipReader,
	ZipWriter,
	configure,
	type FileEntry
} from '@zip.js/zip.js/lib/zip-core-native.js';
import { extensionOf, safePath } from './paths.ts';
import { InputError, type InputFile, type Skipped } from './types.ts';

// The conversion already runs in a worker.
configure({ useWebWorkers: false });

const MB = 1024 * 1024;

export const LIMITS = {
	/** Entries of one archive. The largest packs have a few thousand. */
	entries: 20_000,
	/** One unpacked file. */
	fileBytes: 512 * MB,
	/** Everything unpacked from one input, or for one song. */
	totalBytes: 2048 * MB
};

/** A file of the input that has not been unpacked yet. */
export interface Source {
	path: string;
	/** What the archive says its size is, which nothing may rely on. */
	size: number;
	/** Unpacks the file. Throws an InputError if it is broken or larger than `limit`. */
	read(limit?: number): Promise<Blob>;
}

export interface Listing {
	sources: Source[];
	skipped: Skipped[];
}

const ARCHIVES = new Set(['osz', 'qp', 'mcz', 'msz', 'msp', 'osk', 'qs', 'zip', 'smzip']);

export async function isArchive(input: InputFile): Promise<boolean> {
	if (ARCHIVES.has(extensionOf(input.path))) return true;
	const start = await input.file
		.slice(0, 4)
		.arrayBuffer()
		.catch(() => {
			throw new InputError('The browser cannot read this file.');
		});
	const head = new Uint8Array(start);
	return head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4;
}

/** Nothing more can be unpacked, whichever file is tried next. */
export class TooLarge extends InputError {}

/** Counts what has been unpacked, whatever the archive says about its sizes. */
export class Budget {
	#bytes: number;
	#left: number;

	constructor(bytes = LIMITS.totalBytes) {
		this.#bytes = bytes;
		this.#left = bytes;
	}

	/** For the next input or song. */
	refill(): void {
		this.#left = this.#bytes;
	}

	spend(bytes: number): void {
		this.#left -= bytes;
		if (this.#left < 0) throw new TooLarge('The files are too large once unpacked.');
	}
}

export async function listArchive(
	name: string,
	file: Blob,
	budget = new Budget(),
	limits = LIMITS
): Promise<Listing> {
	const listing: Listing = { sources: [], skipped: [] };
	const seen = new Set<string>();
	try {
		// Unsafe names are refused one by one below, not with the whole archive.
		const reader = new ZipReader(new BlobReader(file), { filenameValidation: 'tolerant' });
		let count = 0;
		for await (const entry of reader.getEntriesGenerator()) {
			if (++count > limits.entries)
				throw new InputError(`${name} has more than ${limits.entries} files.`);
			if (entry.directory) continue;
			const filename = nameIn(name, entry);
			const path = safePath(filename);
			const skip = (reason: string) => listing.skipped.push({ name: printable(filename), reason });
			if (path === null) skip('Its path points outside of the archive.');
			else if (path.startsWith('__MACOSX/')) continue;
			else if (seen.has(path)) skip('Another file has the same path.');
			else if (entry.encrypted) skip('It is protected by a password.');
			else {
				seen.add(path);
				listing.sources.push({
					path,
					size: entry.uncompressedSize,
					read: (limit = limits.fileBytes) => unpack(entry, path, limit, budget)
				});
			}
		}
	} catch (error) {
		if (error instanceof InputError) throw error;
		throw new InputError(`${name} is not a readable archive. It may be damaged or incomplete.`);
	}
	return listing;
}

/** Archives for Malody often come from China, with names in GBK and no word about it. */
function nameIn(archive: string, { filename, filenameUTF8, rawFilename }: FileEntry): string {
	if (filenameUTF8 || !['msz', 'msp', 'mcz'].includes(extensionOf(archive))) return filename;
	return decodeChinese(rawFilename);
}

/** UTF-8, or GBK if it is not that. */
export function decodeChinese(data: Uint8Array | ArrayBuffer): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(data);
	} catch {
		return new TextDecoder('gbk').decode(data);
	}
}

function printable(name: string): string {
	// eslint-disable-next-line no-control-regex
	return name.replace(/[\0-\x1f\x7f]/g, '?').slice(0, 200);
}

async function unpack(
	entry: FileEntry,
	path: string,
	limit: number,
	budget: Budget
): Promise<Blob> {
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	let refused: InputError | undefined;
	const sink = new WritableStream<Uint8Array<ArrayBuffer>>({
		write(chunk) {
			size += chunk.length;
			try {
				if (size > limit) throw new InputError(`${path} is too large.`);
				budget.spend(chunk.length);
			} catch (error) {
				refused = error as InputError;
				throw error;
			}
			chunks.push(chunk.slice());
		}
	});
	try {
		await entry.getData(sink, { checkSignature: true });
	} catch {
		throw refused ?? new InputError(`${path} is damaged.`);
	}
	return new Blob(chunks);
}

/** Loose files, for the same treatment as those of an archive. */
export function looseFile(input: InputFile): Source {
	return {
		path: safePath(input.path) ?? 'file',
		size: input.file.size,
		async read(limit = LIMITS.fileBytes) {
			if (input.file.size > limit) throw new InputError(`${input.path} is too large.`);
			return input.file;
		}
	};
}

export interface OutputFile {
	path: string;
	data: Blob | string;
}

export async function writeArchive(files: OutputFile[]): Promise<Blob> {
	const writer = new ZipWriter(new BlobWriter('application/zip'));
	for (const file of files) await addFile(writer, file);
	return writer.close();
}

export async function addFile(
	writer: ZipWriter<unknown>,
	{ path, data }: OutputFile
): Promise<void> {
	// The size goes before the data. With it behind, SharpCompress (Quaver, osu!lazer) does not see
	// where an uncompressed file ends, and unpacks the rest of the archive into it.
	const dataDescriptor = false;
	if (typeof data === 'string') await writer.add(path, new TextReader(data), { dataDescriptor });
	// Audio and images are compressed already.
	else await writer.add(path, new BlobReader(data), { dataDescriptor, level: 0 });
}
