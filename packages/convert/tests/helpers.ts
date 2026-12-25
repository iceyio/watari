import { readFileSync } from 'node:fs';
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { Converter, initSync } from '../wasm/watari_maps.js';
import { Session } from '../src/session.ts';
import { zip, type Files } from './zip.ts';
import {
	MAP_DEFAULTS,
	OWN_PICTURES,
	type ConvertRequest,
	type Game,
	type Opened,
	type Song
} from '../src/types.ts';

const root = new URL('../../../', import.meta.url);
initSync({ module: readFileSync(new URL('packages/convert/wasm/watari_maps_bg.wasm', root)) });

export const sample = (path: string): string =>
	readFileSync(new URL(`vendor/rhythm-open-exchange/assets/${path}`, root), 'utf8');

export const session = (): Session => new Session(new Converter());

export { zip, type Files };

export const audio = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 1, 2, 3]);
/** A PNG as far as its header, which is all that Watari reads before it copies one. */
export const png = (width: number, height: number): Uint8Array<ArrayBuffer> => {
	const data = new Uint8Array(24);
	const view = new DataView(data.buffer);
	view.setUint32(0, 0x89504e47);
	view.setUint32(12, 0x49484452);
	view.setUint32(16, width);
	view.setUint32(20, height);
	return data;
};
export const image = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);

export async function unzip(file: Blob): Promise<Map<string, string>> {
	const files = new Map<string, string>();
	for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
		if (!entry.directory) files.set(entry.filename, await entry.getData(new TextWriter('latin1')));
	return files;
}

export async function open(files: Files, name = 'input.zip'): Promise<[Session, Opened]> {
	const one = session();
	return [one, await one.open([{ path: name, file: await zip(files) }])];
}

export function request(
	song: Song,
	target: Game,
	edits: Partial<ConvertRequest> = {}
): ConvertRequest {
	const first = song.charts[0]!;
	return {
		song: song.id,
		target,
		charts: song.charts.map(({ id, name }) => ({ id, name })),
		title: first.title,
		titleOriginal: first.titleOriginal,
		artist: first.artist,
		artistOriginal: first.artistOriginal,
		creator: null,
		offsetMs: 0,
		...MAP_DEFAULTS,
		...OWN_PICTURES,
		...edits
	};
}

export const media: Files = { 'audio.mp3': audio, 'bg.jpg': image };

/** A Malody map of 150 BPM. */
export const mc = (keys: number, mode = 0): string =>
	JSON.stringify({
		meta: {
			...{ mode, mode_ext: { column: keys }, creator: 'Watari', version: `${keys}K` },
			...{ background: 'bg.jpg', preview: 1000, song: { title: 'Sample', artist: 'Watari' } }
		},
		time: [{ beat: [0, 0, 1], bpm: 150 }],
		note: [
			...Array.from({ length: keys }, (_, column) => ({ beat: [column, 1, 4], column })),
			{ beat: [12, 0, 1], endbeat: [13, 1, 2], column: 0 },
			{ beat: [0, 0, 1], type: 1, sound: 'audio.mp3', vol: 100, offset: -500 }
		]
	});

/** A map set of each game, with a 4K and a 7K difficulty, made from the samples or by hand. */
export const sets: Record<Game, Files> = {
	osu: { '4.osu': sample('osu/mania_4k.osu'), '7.osu': sample('osu/mania_7k.osu'), ...media },
	quaver: { '4.qua': sample('quaver/4K.qua'), '7.qua': sample('quaver/7K.qua'), ...media },
	malody: { '0/4.mc': mc(4), '0/7.mc': mc(7), '0/audio.mp3': audio, '0/bg.jpg': image },
	etterna: {
		'Pack/Song/a.ssc': `#VERSION:0.83;#TITLE:Sample;#ARTIST:Watari;#CREDIT:Watari;#MUSIC:audio.mp3;#BACKGROUND:bg.jpg;#OFFSET:-0.5;#BPMS:0=150,8=175;
#NOTEDATA:;#CHARTNAME:Four;#STEPSTYPE:dance-single;#DIFFICULTY:Hard;#METER:8;#NOTES:
1000\n0200\n0300\n000M\n,\n1001\n4000\n3000\n0110;
#NOTEDATA:;#CHARTNAME:Seven;#STEPSTYPE:kb7-single;#DIFFICULTY:Hard;#METER:8;#NOTES:
1000001\n0200000\n0300000\n000M000;`,
		'Pack/Song/audio.mp3': audio,
		'Pack/Song/bg.jpg': image
	}
};
