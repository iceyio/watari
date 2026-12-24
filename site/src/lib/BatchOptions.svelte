<script lang="ts">
	import type { Game } from '@watari/convert';
	import { games } from './games.ts';
	import { about, bytes, nameOf, type Entry } from './text.ts';

	interface Props {
		entries: Entry[];
		/** Which of the entries are chosen. */
		picks: boolean[];
		target: Game | undefined;
		/** How many bytes the result can have, once that is known. */
		space: number | undefined;
		disabled: boolean;
		onchange: () => void;
		onedit: (index: number) => void;
	}

	let { entries, picks = $bindable(), target, space, disabled, onchange, onedit }: Props = $props();

	/** Why an entry cannot be converted now. */
	const against = $derived(
		entries.map(({ game, song, edit }) => {
			if (game === target) return `Is for ${games[game].name} already`;
			if (edit.picked.length > 0) return '';
			return song ? 'No difficulty is chosen' : 'No key count is chosen';
		})
	);
	const count = $derived(picks.filter((pick, i) => pick && !against[i]).length);
	const size = $derived(
		entries.reduce(
			(sum, { song }, i) => sum + (picks[i] && !against[i] ? (song?.bytes ?? 0) : 0),
			0
		)
	);
</script>

<fieldset {disabled}>
	<legend class="sr-only">What to convert</legend>
	<div class="mb-2 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
		<h2>{count} of {entries.length} chosen</h2>
		<button
			type="button"
			class="btn"
			onclick={() => {
				picks = entries.map(() => count === 0);
				onchange();
			}}
		>
			{count === 0 ? 'Choose all' : 'Choose none'}
		</button>
	</div>
	<div role="status">
		{#if space !== undefined && size > space}
			<p class="my-3 font-semibold text-bad">
				These need about {bytes(size)}, and this browser has room for about {bytes(space)}. The
				conversion will probably stop before the end. Choose fewer at a time.
			</p>
		{/if}
	</div>
	<ul class="-mb-2 divide-y divide-line">
		{#each entries as entry, i (i)}
			<li class="flex items-center gap-3 py-2">
				<label
					class="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 py-1 has-disabled:cursor-default"
				>
					<input
						type="checkbox"
						bind:checked={picks[i]}
						disabled={disabled || !!against[i]}
						{onchange}
					/>
					<span class="min-w-0">
						<strong class="font-bold">{nameOf(entry)}</strong>
						<small class="block text-base text-soft">
							{against[i] || about(entry)}{#if entry.edit.changed}<span class="text-accent-light">
									, edited
								</span>{/if}
						</small>
					</span>
				</label>
				{#if entry.game !== target}
					<button id="edit-{i}" type="button" class="btn" onclick={() => onedit(i)}>
						Edit<span class="sr-only"> {nameOf(entry)}</span>
					</button>
				{/if}
			</li>
		{/each}
	</ul>
</fieldset>
