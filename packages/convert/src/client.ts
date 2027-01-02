import type { Holds } from './skin/holds.ts';
import {
	Cancelled,
	InputError,
	type AudioSource,
	type AudioTrack,
	type Batch,
	type BatchItem,
	type BatchSettings,
	type Converted,
	type ConvertRequest,
	type Game,
	type InputFile,
	type Look,
	type Opened,
	type PictureSource,
	type Progress,
	type SkinRequest
} from './types.ts';

export type Request =
	| { method: 'open'; inputs: InputFile[] }
	| { method: 'notes'; chart: number }
	| { method: 'picture'; source: PictureSource; large: boolean }
	| { method: 'audio'; source: AudioSource }
	| { method: 'convert'; request: ConvertRequest }
	| { method: 'look'; skin: number; keys: number; rhythm: number; holds: Holds }
	| { method: 'convertSkin'; request: SkinRequest }
	| { method: 'room' }
	| { method: 'startBatch'; target: Game; settings: BatchSettings }
	| { method: 'addToBatch'; item: BatchItem }
	| { method: 'finishBatch' }
	| { method: 'cancelBatch'; batch?: number | undefined };

export type Response =
	| { id: number; done: number; total: number }
	| { id: number; ok: true; value: unknown }
	/** `known` errors are about the input; others are faults of Watari. */
	| { id: number; ok: false; known: boolean; message: string };

/** Runs the conversion in a worker, which starts with the first file. */
export class Client {
	#worker: Worker | undefined;
	#next = 0;
	#waiting = new Map<number, PromiseWithResolvers<unknown> & { progress?: Progress | undefined }>();

	/** `close` cancels it. */
	open(inputs: InputFile[], progress?: Progress): Promise<Opened> {
		// A new worker frees the memory of what was open before.
		this.close();
		return this.#ask({ method: 'open', inputs }, progress) as Promise<Opened>;
	}

	/** Start (ms), end (ms), column and kind (0 tap, 1 hold, 2 roll, 3 mine) of every note. */
	notes(chart: number): Promise<Int32Array> {
		return this.#ask({ method: 'notes', chart }) as Promise<Int32Array>;
	}

	/** A copy to show, small or as large as the page. Null if the file is there and only cannot be shown. */
	picture(source: PictureSource, large = false): Promise<ImageBitmap | null> {
		return this.#ask({ method: 'picture', source, large }) as Promise<ImageBitmap | null>;
	}

	/** An audio file and its length in seconds to validate or preview. Null if missing. */
	audio(source: AudioSource): Promise<AudioTrack | null> {
		return this.#ask({ method: 'audio', source }) as Promise<AudioTrack | null>;
	}

	convert(request: ConvertRequest): Promise<Converted> {
		return this.#ask({ method: 'convert', request }) as Promise<Converted>;
	}

	/** What a key count of a skin looks like. `rhythm` picks one of RHYTHMS. */
	look(skin: number, keys: number, rhythm: number, holds: Holds): Promise<Look> {
		return this.#ask({ method: 'look', skin, keys, rhythm, holds }) as Promise<Look>;
	}

	convertSkin(request: SkinRequest): Promise<Converted> {
		return this.#ask({ method: 'convertSkin', request }) as Promise<Converted>;
	}

	/** About how many bytes the result of a batch can have here. */
	room(): Promise<number> {
		return this.#ask({ method: 'room' }) as Promise<number>;
	}

	/**
	 * Converts songs and skins into one archive. Null if `signal` stops it, which waits
	 * for the one being converted and keeps what is open.
	 */
	async convertAll(
		items: BatchItem[],
		target: Game,
		settings: BatchSettings,
		progress: Progress,
		signal: AbortSignal
	): Promise<Batch | null> {
		const batch = (await this.#ask({ method: 'startBatch', target, settings })) as number;
		try {
			for (const [i, item] of items.entries()) {
				if (signal.aborted) break;
				progress(i, items.length);
				await this.#ask({ method: 'addToBatch', item });
			}
			if (!signal.aborted) return (await this.#ask({ method: 'finishBatch' })) as Batch;
		} catch (error) {
			// A worker that ended has nothing left to clean up.
			if (this.#worker) await this.#ask({ method: 'cancelBatch', batch }).catch(() => {});
			throw error;
		}
		await this.#ask({ method: 'cancelBatch', batch });
		return null;
	}

	close(): void {
		this.#worker?.terminate();
		this.#worker = undefined;
		for (const { reject } of this.#waiting.values()) reject(new Cancelled('Cancelled.'));
		this.#waiting.clear();
	}

	#ask(request: Request, progress?: Progress): Promise<unknown> {
		this.#worker ??= this.#start();
		const id = this.#next++;
		const waiting = Promise.withResolvers<unknown>();
		this.#waiting.set(id, { ...waiting, progress });
		this.#worker.postMessage({ ...request, id });
		return waiting.promise;
	}

	#start(): Worker {
		const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = ({ data }: MessageEvent<Response>) => {
			const waiting = this.#waiting.get(data.id);
			if ('total' in data) return waiting?.progress?.(data.done, data.total);
			this.#waiting.delete(data.id);
			if (data.ok) waiting?.resolve(data.value);
			else waiting?.reject(data.known ? new InputError(data.message) : new Error(data.message));
		};
		worker.onerror = (event) => {
			// An error without a message means that the script itself did not load.
			const error = event.message
				? new Error(event.message)
				: new InputError('The converter could not load. Reload this page and try again.');
			for (const { reject } of this.#waiting.values()) reject(error);
			this.#waiting.clear();
			worker.terminate();
			this.#worker = undefined;
		};
		return worker;
	}
}
