import type { InputFile, Skipped } from '@watari/convert';

interface Dropped {
	files: InputFile[];
	/** What the browser could not read, such as a file that was just deleted. */
	lost: Skipped[];
}

/** Every file of a drop, those of dropped folders with their path. */
export async function filesOf(transfer: DataTransfer): Promise<Dropped> {
	// The list empties itself once this function waits for something.
	const items = [...transfer.items].map((item) => ({
		entry: item.webkitGetAsEntry(),
		file: item.getAsFile()
	}));
	const dropped: Dropped = { files: [], lost: [] };
	for (const { entry, file } of items) {
		if (entry?.isDirectory) await walk(entry as FileSystemDirectoryEntry, dropped);
		else if (file) dropped.files.push({ path: file.name, file });
	}
	return dropped;
}

const pathOf = ({ fullPath }: FileSystemEntry): string => fullPath.replace(/^\//, '');

async function walk(folder: FileSystemDirectoryEntry, dropped: Dropped): Promise<void> {
	const reader = folder.createReader();
	const lose = (entry: FileSystemEntry) => () => {
		dropped.lost.push({
			name: pathOf(entry),
			reason: 'The browser cannot read this file.',
			broken: true
		});
		return null;
	};
	for (;;) {
		// Gives at most 100 at a time.
		const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
			reader.readEntries(resolve, reject)
		).catch(lose(folder));
		if (!entries?.length) return;
		for (const entry of entries) {
			if (entry.isDirectory) await walk(entry as FileSystemDirectoryEntry, dropped);
			else {
				const file = await new Promise<File>((resolve, reject) =>
					(entry as FileSystemFileEntry).file(resolve, reject)
				).catch(lose(entry));
				if (file) dropped.files.push({ path: pathOf(entry), file });
			}
		}
	}
}
