import { BlobWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { addFile, type OutputFile } from './archive.ts';
import { InputError } from './types.ts';

/** Names of the files in the private storage of the browser that hold a batch. */
const PREFIX = 'watari-batch-';
/**
 * A guess at what a browser can hold where it gives no storage. Not all of them tell how much memory
 * the device has.
 */
const MEMORY = 1024 * 1024 * 1024;

// Chromium claims the usual space in private windows, but has much less.
const FULL =
	'There is no space left for the result. Convert fewer at a time, or use a normal window if this one is private.';

/**
 * An archive that grows song by song. It is written to the private storage of the browser, so that a
 * large pack does not have to fit into the memory. Where there is none, as in some private windows,
 * it is kept in memory.
 */
export class BatchFile {
	#writer: ZipWriter<unknown>;
	#finish: () => Promise<Blob>;
	#discard: () => Promise<void>;
	#release: () => void;
	#broken: unknown;

	private constructor(
		writer: ZipWriter<unknown>,
		finish: () => Promise<Blob>,
		discard: () => Promise<void>,
		release: () => void
	) {
		this.#writer = writer;
		this.#finish = finish;
		this.#discard = discard;
		this.#release = release;
	}

	static async create(): Promise<BatchFile> {
		const stored = await storedFile().catch(() => null);
		if (stored) {
			const writer = new ZipWriter(stored.stream);
			const finish = async () => {
				await writer.close();
				return stored.file();
			};
			return new BatchFile(writer, finish, () => stored.remove(), stored.release);
		}
		const writer = new ZipWriter(new BlobWriter('application/zip'));
		return new BatchFile(
			writer,
			() => writer.close(),
			async () => {},
			() => {}
		);
	}

	async add(files: OutputFile[]): Promise<void> {
		// After a failed write the archive cannot be trusted any more.
		if (this.#broken) throw this.#broken;
		try {
			for (const file of files) await addFile(this.#writer, file);
		} catch (error) {
			this.#broken = error;
			throw error;
		}
	}

	async finish(): Promise<Blob> {
		if (this.#broken) throw this.#broken;
		try {
			return await this.#finish();
		} catch (error) {
			if (error instanceof InputError) throw error;
			if (error instanceof DOMException && error.name === 'QuotaExceededError')
				throw new InputError(FULL);
			throw error;
		}
	}

	discard(): Promise<void> {
		return this.#discard();
	}

	/** Leaves a finished file to `sweep`, since a download may still be reading it. */
	release(): void {
		this.#release();
	}
}

async function storedFile() {
	const root = await navigator.storage.getDirectory();
	const name = `${PREFIX}${crypto.randomUUID()}`;
	let release: (() => void) | undefined;
	// Held until this worker ends (or the file is removed or released). It tells other windows that the file is in use.
	await new Promise<void>((resolve, reject) => {
		navigator.locks
			.request(name, () => {
				const held = new Promise<void>((done) => {
					release = done;
				});
				resolve();
				return held;
			})
			.catch(reject);
	});
	let handle: FileSystemFileHandle;
	let access: FileSystemSyncAccessHandle;
	try {
		handle = await root.getFileHandle(name, { create: true });
		access = await handle.createSyncAccessHandle();
	} catch (error) {
		await root.removeEntry(name).catch(() => {});
		release?.();
		throw error;
	}
	let open = true;
	let removed = false;
	let size = 0;
	const close = () => {
		if (open) access.close();
		open = false;
	};
	return {
		stream: new WritableStream<Uint8Array<ArrayBuffer>>({
			write(chunk) {
				for (let at = 0; at < chunk.length;) {
					let written: number;
					try {
						written = access.write(chunk.subarray(at), { at: size });
					} catch (error) {
						if (error instanceof DOMException && error.name === 'QuotaExceededError')
							throw new InputError(FULL);
						throw error;
					}
					if (written === 0) throw new InputError(FULL);
					at += written;
					size += written;
				}
			}
		}),
		async file(): Promise<Blob> {
			try {
				access.flush();
			} finally {
				close();
			}
			// The type decides what a phone does with the download.
			const file = await handle.getFile();
			return file.slice(0, file.size, 'application/zip');
		},
		async remove() {
			if (removed) return;
			removed = true;
			close();
			await root.removeEntry(name).catch(() => {});
			release?.();
		},
		release: () => release?.()
	};
}

/** A download may still be reading a file this young, even if its window has moved on. */
const YOUNG_MS = 60 * 60 * 1000;

/** Removes the results of windows that are gone. */
export async function sweep(): Promise<void> {
	try {
		const root = await navigator.storage.getDirectory();
		const { held = [] } = await navigator.locks.query();
		const used = new Set(held.map(({ name }) => name));
		for await (const [name, handle] of root.entries()) {
			if (!name.startsWith(PREFIX) || used.has(name)) continue;
			try {
				const { lastModified } = await (handle as FileSystemFileHandle).getFile();
				if (Date.now() - lastModified > YOUNG_MS) await root.removeEntry(name);
			} catch {
				// Another tab may have opened or removed it; keep sweeping the rest.
			}
		}
	} catch {
		// Without the storage there is nothing to remove.
	}
}

/** About how large a batch can get. */
export async function room(): Promise<number> {
	try {
		await navigator.storage.getDirectory();
		const { quota = 0, usage = 0 } = await navigator.storage.estimate();
		return quota - usage;
	} catch {
		return MEMORY;
	}
}
