import { expect, test, vi } from 'vitest';
import type { Request, Response } from '../src/client.ts';

test('a reply that cannot be sent is an error and does not hold up the next request', async () => {
	const sent: Response[] = [];
	const postMessage = vi.fn((response: Response) => void sent.push(response));
	postMessage.mockImplementationOnce(() => {
		throw new DOMException('out of memory', 'DataCloneError');
	});
	const scope: { postMessage: unknown; onmessage?: (event: unknown) => void } = { postMessage };
	vi.stubGlobal('self', scope);
	try {
		await import('../src/worker.ts');
		const ask = (id: number, request: Request) => scope.onmessage?.({ data: { ...request, id } });
		ask(1, { method: 'room' });
		ask(2, { method: 'room' });
		await vi.waitFor(() => expect(sent.map(({ id }) => id)).toEqual([1, 2]));
		expect(sent[0]).toMatchObject({
			ok: false,
			known: false,
			message: 'DataCloneError: out of memory'
		});
	} finally {
		vi.unstubAllGlobals();
	}
});
