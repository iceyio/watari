/** Every picture in a value, however deep. */
export function pictures(value: unknown, found = new Set<ImageBitmap>()): Set<ImageBitmap> {
	if (value instanceof ImageBitmap) found.add(value);
	else if (value && typeof value === 'object' && !(value instanceof Blob))
		for (const part of Object.values(value)) pictures(part, found);
	return found;
}
