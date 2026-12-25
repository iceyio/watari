import type { Game, SkinInfo, Song } from '@watari/convert';
import type { SkinEdit, SongEdit } from './edits.svelte.ts';
import { games } from './games.ts';

/** A song or a skin of what was opened, and what is chosen for it. */
export type Entry =
	| { song: Song; skin: undefined; game: Game; edit: SongEdit }
	| { song: undefined; skin: SkinInfo; game: Game; edit: SkinEdit };

/** Why it cannot be converted for a game, whatever is chosen. Empty if it can. */
export function refuses({ game, skin }: Entry, target: Game): string {
	if (game === target) return `Is for ${games[game].name} already`;
	return skin && target === 'malody' ? 'Watari does not make skins for Malody' : '';
}

export function bytes(count: number): string {
	if (count < 1e6) return `${Math.ceil(count / 1000)} kB`;
	return count < 1e9 ? `${(count / 1e6).toFixed(1)} MB` : `${(count / 1e9).toFixed(1)} GB`;
}

/** The name it will have, which can be edited. */
export function nameOf({ skin, edit }: Entry): string {
	return skin ? `Skin: ${edit.name}` : `${edit.details.artist} - ${edit.details.title}`;
}

/** The game, the key counts and the folder, which tells two of the same name apart. */
export function about({ song, skin, game }: Entry): string {
	const all = (song?.charts ?? skin?.layouts ?? []).map(({ keys }) => keys);
	const keys = [...new Set(all)].map((count) => `${count}K`).join(' ');
	const folder = song?.folder ?? skin?.folder;
	const charts = song && `${all.length} ${all.length === 1 ? 'difficulty' : 'difficulties'}`;
	return [games[game].name, charts, keys, folder].filter(Boolean).join(', ');
}
