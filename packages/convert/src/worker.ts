/// <reference lib="webworker" />
import init, { Converter } from '../wasm/watari_maps.js';
import { room, sweep } from './batch.ts';
import { audioLength } from './length.ts';
import { pictures } from './pictures.ts';
import { Session } from './session.ts';
import { InputError, type Progress } from './types.ts';
import type { Request, Response } from './client.ts';

let session: Session | undefined;

async function handle(request: Request, progress: Progress): Promise<unknown> {
	if (request.method === 'open') {
		// The first map loads the WASM, not the page.
		try {
			await init();
		} catch (error) {
			console.error(error);
			throw new InputError(
				'The converter could not load. Check your connection, then choose the file again.'
			);
		}
		void sweep();
		await session?.close();
		session = undefined;
		session = new Session(new Converter());
		return session.open(request.inputs, progress);
	}
	if (!session) throw new InputError('Nothing is open.');
	switch (request.method) {
		case 'notes':
			return session.notes(request.chart);
		case 'picture': {
			const file = await session.picture(request.source);
			const image =
				file && (await (request.large ? shrunk(file, 1920, 1920) : shrunk(file, 640, 256)));
			if (!image && 'file' in request.source)
				throw new InputError(`${request.source.path} is damaged.`);
			return image;
		}
		case 'audio': {
			const file = await session.audio(request.source);
			return file && { file, length: await audioLength(file) };
		}
		case 'convert':
			return session.convert(request.request);
		case 'look':
			return session.look(request.skin, request.keys, request.rhythm, request.holds);
		case 'convertSkin':
			return session.convertSkin(request.request);
		case 'room':
			return room();
		case 'startBatch':
			return session.startBatch(request.target, request.settings);
		case 'addToBatch':
			return session.addToBatch(request.item);
		case 'finishBatch':
			return session.finishBatch();
		case 'cancelBatch':
			return session.cancelBatch(request.batch);
	}
}

/** The picture, made to fit if it is larger. Null if the file is damaged. */
async function shrunk(file: Blob, width: number, height: number): Promise<ImageBitmap | null> {
	const whole = await createImageBitmap(file).catch(() => null);
	if (!whole) return null;
	const scale = Math.min(1, width / whole.width, height / whole.height);
	if (scale === 1) return whole;
	try {
		return await createImageBitmap(whole, {
			resizeWidth: Math.max(1, Math.round(whole.width * scale)),
			resizeHeight: Math.max(1, Math.round(whole.height * scale)),
			resizeQuality: 'medium'
		});
	} finally {
		whole.close();
	}
}

let queue = Promise.resolve();

async function respond(data: Request & { id: number }): Promise<void> {
	let response: Response;
	let last = Date.now();
	const progress: Progress = (done, total) => {
		if (Date.now() - last < 100) return;
		last = Date.now();
		self.postMessage({ id: data.id, done, total } satisfies Response);
	};
	try {
		response = { id: data.id, ok: true, value: await handle(data, progress) };
	} catch (error) {
		const known = error instanceof InputError;
		response = { id: data.id, ok: false, known, message: String(known ? error.message : error) };
	}
	// The pictures of a look are moved to the page. Copies would stay here until memory runs short.
	const moved =
		['look', 'picture'].includes(data.method) && response.ok ? [...pictures(response.value)] : [];
	try {
		self.postMessage(response, moved);
	} catch (error) {
		// Without an answer the page would wait forever, and so would every request after this one.
		const message = String(error);
		self.postMessage({ id: data.id, ok: false, known: false, message } satisfies Response);
	}
}

self.onmessage = ({ data }: MessageEvent<Request & { id: number }>) => {
	queue = queue.then(() => respond(data));
};
