import type { Colour } from './model.ts';

/** The keys of one section, whatever the case they are written in. */
export class Section {
	#values = new Map<string, string>();

	set(key: string, value: string): void {
		this.#values.set(key.toLowerCase(), value);
	}

	get(key: string): string | undefined {
		return this.#values.get(key.toLowerCase());
	}

	has(key: string): boolean {
		return this.#values.has(key.toLowerCase());
	}
}

/** Numbers beyond this are nonsense in a skin and would only break the arithmetic later. */
const HUGE = 100_000;

export function number(text: string | undefined): number | undefined {
	if (text === undefined || !/^\s*[+-]?(\d+(?:\.\d*)?|\.\d+)\s*$/.test(text)) return undefined;
	const value = Number(text);
	return Math.abs(value) <= HUGE ? value : undefined;
}

export function colour(text: string | undefined): Colour | undefined {
	const parts = text?.split(',').map(number);
	if (!parts || parts.length < 3) return undefined;
	const [r, g, b, a = 255] = parts;
	if (r === undefined || g === undefined || b === undefined) return undefined;
	const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value)));
	return [byte(r), byte(g), byte(b), byte(a)];
}

export interface OsuIni {
	general: Section;
	fonts: Section;
	/** By key count. */
	mania: Map<number, Section>;
}

/** osu!: `Key: value`, comments with `//`, and one [Mania] section per key count. */
export function parseOsuIni(text: string): OsuIni {
	const ini: OsuIni = { general: new Section(), fonts: new Section(), mania: new Map() };
	// Keys before the first header belong to [General].
	let section: Section | undefined = ini.general;
	let mania = false;
	for (const raw of text.split(/\r?\n/)) {
		const comment = raw.indexOf('//');
		const line = (comment < 0 ? raw : raw.slice(0, comment)).trim();
		const header = /^\[(.+)\]$/.exec(line)?.[1]?.toLowerCase();
		if (header !== undefined) {
			mania = header === 'mania';
			if (mania) section = new Section();
			else
				section = header === 'general' ? ini.general : header === 'fonts' ? ini.fonts : undefined;
			continue;
		}
		const colon = line.indexOf(':');
		if (colon < 0 || !section) continue;
		const [key, value] = [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
		section.set(key, value);
		if (mania && key.toLowerCase() === 'keys') {
			const keys = number(value);
			// osu! uses the first section it finds for a key count.
			if (keys !== undefined && !ini.mania.has(keys)) ini.mania.set(keys, section);
		}
	}
	return ini;
}

/** Quaver: `Key = value`, comments with `;`, and sections like [4K]. */
export function parseQuaverIni(text: string): Map<string, Section> {
	const sections = new Map<string, Section>();
	let section: Section | undefined;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (line.startsWith(';')) continue;
		const header = /^\[(.+)\]$/.exec(line)?.[1]?.trim().toUpperCase();
		if (header !== undefined) {
			section = sections.get(header) ?? new Section();
			sections.set(header, section);
			continue;
		}
		const equals = line.indexOf('=');
		if (equals < 0 || !section) continue;
		const [key, value] = [line.slice(0, equals).trim(), line.slice(equals + 1).trim()];
		// Quaver joins the values of a key that is there twice, so that numbers no longer count.
		section.set(key, section.has(key) ? `${section.get(key)};${value}` : value);
	}
	return sections;
}

/** One line for a value that comes from the input or a form. */
export function plain(text: string): string {
	// eslint-disable-next-line no-control-regex
	return text.replace(/[\0-\x1f\x7f]+/g, ' ').trim();
}
