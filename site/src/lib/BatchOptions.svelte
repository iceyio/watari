<script lang="ts">
	import type { Game, MalodyVersion } from '@watari/convert';
	import { about, nameOf, problemOf, refuses, type Entry } from './text.ts';

	interface Props {
		entries: Entry[];
		/** Which of the entries are chosen. */
		picks: boolean[];
		target: Game | undefined;
		malody: MalodyVersion;
		disabled: boolean;
		onchange: () => void;
		onedit: (index: number) => void;
	}

	let {
		entries,
		picks = $bindable(),
		target,
		malody,
		disabled,
		onchange,
		onedit
	}: Props = $props();

	/** Why an entry cannot be converted now. */
	const against = $derived(
		entries.map((entry) => (target ? problemOf(entry, target, malody) : ''))
	);
	const count = $derived(picks.filter((pick, i) => pick && !against[i]).length);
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
				{#if !target || !refuses(entry, target, malody)}
					<button id="edit-{i}" type="button" class="btn" onclick={() => onedit(i)}>
						Edit<span class="sr-only"> {nameOf(entry)}</span>
					</button>
				{/if}
			</li>
		{/each}
	</ul>
</fieldset>
