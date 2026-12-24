/// <reference lib="webworker" />
import init, { Converter } from '../wasm/watari_maps.js';
import { room, sweep } from './batch.ts';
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
		case 'convert':
			return session.convert(request.request);
		case 'look':
			return session.look(request.skin, request.keys, request.rhythm);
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
			return session.cancelBatch();
	}
}

/** The picture, made to fit if it is larger. Null if the file is damaged. */
async function shrunk(file: Blob, width: number, height: number): Promise<ImageBitmap | null> {
	const whole = await createImageBitmap(file).catch(() => null);
	if (!whole) return null;
	const scale = Math.min(1, width / whole.width, height / whole.height);
	const small = await createImageBitmap(whole, {
		resizeWidth: Math.max(1, Math.round(whole.width * scale)),
		resizeHeight: Math.max(1, Math.round(whole.height * scale)),
		resizeQuality: 'medium'
	});
	whole.close();
	return small;
}

/** The pictures of a look are moved to the page. Copies would stay here until memory runs short. */
function pictures(value: unknown, found = new Set<ImageBitmap>()): Set<ImageBitmap> {
	if (value instanceof ImageBitmap) found.add(value);
	else if (value && typeof value === 'object' && !(value instanceof Blob))
		for (const part of Object.values(value)) pictures(part, found);
	return found;
}

self.onmessage = async ({ data }: MessageEvent<Request & { id: number }>) => {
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
	const moved =
		['look', 'picture'].includes(data.method) && response.ok ? [...pictures(response.value)] : [];
	self.postMessage(response, moved);
};
