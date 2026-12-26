/** What the header of a .wav file takes. */
const HEADER = 44;

/** 10 ms of nothing. Quaver takes its own sound, or fails, if a file has no sound in it at all. */
function silent(): Blob {
	const [rate, bytes] = [44_100, 882];
	const view = new DataView(new ArrayBuffer(HEADER + bytes));
	const text = (at: number, value: string) =>
		[...value].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, HEADER - 8 + bytes, true);
	text(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, bytes, true);
	return new Blob([view]);
}

export const SILENCE = silent();

/** Maps and skins for osu! often mute a sound with an empty file. */
export const playable = (file: Blob): Blob => (file.size <= HEADER ? SILENCE : file);
