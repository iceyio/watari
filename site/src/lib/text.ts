import {
	MAP_KEYS,
	skinKeys,
	type Game,
	type MalodyVersion,
	type SkinInfo,
	type Song
} from '@watari/convert';
import type { SkinEdit, SongEdit } from './edits.svelte.ts';
import { games } from './games.ts';

/** A song or a skin of what was opened, and what is chosen for it. */
export type Entry =
	| { song: Song; skin: undefined; game: Game; edit: SongEdit }
	| { song: undefined; skin: SkinInfo; game: Game; edit: SkinEdit };

/** Why it cannot be converted for a game, whatever is chosen. Empty if it can. */
export function refuses({ song, skin, game }: Entry, target: Game, malody: MalodyVersion): string {
	if (game === target) return `Is for ${games[game].name} already`;
	const possible = song ? MAP_KEYS[target] : skinKeys(target, malody);
	if ((song?.charts ?? skin?.layouts ?? []).some(({ keys }) => possible.includes(keys))) return '';
	return song
		? `${games[target].name} only has ${possible[0]}K to ${possible.at(-1)}K maps.`
		: skinKeysOf(target, malody);
}

/** Why it cannot be converted with what is chosen now. Empty if it can. */
export function problemOf(entry: Entry, target: Game, malody: MalodyVersion): string {
	const refusal = refuses(entry, target, malody);
	if (refusal) return refusal;
	if (entry.song)
		return entry.edit.picked.some(({ chart }) => MAP_KEYS[target].includes(chart.keys))
			? ''
			: 'No difficulty is chosen';
	return entry.edit.picked.some(({ keys }) => skinKeys(target, malody).includes(keys))
		? ''
		: 'No key count is chosen';
}

/** Which key counts skins have in a game that does not take all of them. */
export function skinKeysOf(target: Game, malody: MalodyVersion): string {
	return target === 'malody'
		? `Watari makes 4K to 10K skins for Malody ${malody}.`
		: `Watari makes 4K and 7K skins for ${games[target].name}.`;
}

export function bytes(count: number): string {
	if (count < 1e6) return `${Math.ceil(count / 1000)} kB`;
	return count < 1e9 ? `${(count / 1e6).toFixed(1)} MB` : `${(count / 1e9).toFixed(1)} GB`;
}

/** Names that differ from each other. As `unique` in `write.rs`, so that the page shows what is written. */
export function unique(names: string[]): string[] {
	const used = new Set<string>();
	return names.map((name) => {
		const wanted = name || 'Normal';
		let own = wanted;
		for (let n = 2; used.has(own.toLowerCase()); n++) own = `${wanted} (${n})`;
		used.add(own.toLowerCase());
		return own;
	});
}

/** The name it will have, which can be edited. */
export function nameOf({ song, skin, edit }: Entry): string {
	if (skin) return `Skin: ${edit.name.trim() || skin.name}`;
	const { artist, title } = edit.details;
	return [artist.trim(), title.trim() || song.charts[0]?.title].filter(Boolean).join(' - ');
}

/** The game, the key counts and the folder, which tells two of the same name apart. */
export function about({ song, skin, game }: Entry): string {
	const all = (song?.charts ?? skin?.layouts ?? []).map(({ keys }) => keys);
	const keys = [...new Set(all)].map((count) => `${count}K`).join(' ');
	const folder = song?.folder ?? skin?.folder;
	const charts = song && `${all.length} ${all.length === 1 ? 'difficulty' : 'difficulties'}`;
	return [games[game].name, charts, keys, folder].filter(Boolean).join(', ');
}
