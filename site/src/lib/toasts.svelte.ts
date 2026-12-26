import { untrack } from 'svelte';

interface Toast {
	id: number;
	text: string;
	/** Goes away by itself. The others stay until they are closed or their cause is gone. */
	hint: boolean;
}

const MOST = 3;
let next = 0;
let list = $state.raw<Toast[]>([]);

/** What is shown, the newest last. */
export const shownToasts = () => list;

/** Shows a warning or an error over the page. Returns what takes it away again. */
export function toast(text: string, hint = false): () => void {
	const id = next++;
	// One that is there already is said again, not shown twice.
	const others = untrack(() => list).filter((other) => other.text !== text);
	list = [...others, { id, text, hint }].slice(-MOST);
	return () => dismiss(id);
}

export function dismiss(id: number): void {
	list = list.filter((other) => other.id !== id);
}

export function dismissAll(): void {
	list = [];
}
